#if os(iOS)
import AVKit
import SwiftUI
import WebKit

// ─── Offline downloads (iPhone/iPad) ─────────────────────────────────────────
// The server makes a phone-sized MP4 of one film or episode (POST /api/offline/prepare, then
// GET /api/offline/status until it is ready), and hands back a link that works for that one
// title for a week with no sign-in. Apple's background downloader fetches it, so it carries on
// with the app closed and picks up where it stopped. The film then plays from the phone with
// Apple's own player, with no connection at all. Where you stopped is kept on the phone and sent
// to the server the next time it can be reached, so Continue Watching stays right everywhere.

struct OfflineItem: Codable, Identifiable, Hashable {
    var id: String                 // the title's id on the server
    var q: String                  // "720" or "1080"
    var title: String
    var sub: String                // "Show · S1 · E2", or the year
    var poster: String?            // where the server keeps the picture (a local copy is kept too)
    var state: String              // preparing · downloading · paused · done · failed
    var pct: Double = 0            // 0…1 of whichever step it is on
    var bytes: Int64 = 0
    var error: String?
    var position: Double = 0       // seconds watched, on this phone
    var duration: Double = 0
    var added = Date()
    var url: String?               // the download link (path on the server)

    var key: String { OfflineFiles.key(id, q) }
}

/// Where the files live: Application Support/Offline, kept out of iCloud backups.
enum OfflineFiles {
    static func key(_ id: String, _ q: String) -> String {
        String((id + "_" + q).filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" })
    }
    static var dir: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var d = base.appendingPathComponent("Offline", isDirectory: true)
        if !FileManager.default.fileExists(atPath: d.path) {
            try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
            var v = URLResourceValues()
            v.isExcludedFromBackup = true
            try? d.setResourceValues(v)
        }
        return d
    }
    static func video(_ key: String) -> URL { dir.appendingPathComponent(key + ".mp4") }
    static func picture(_ key: String) -> URL { dir.appendingPathComponent(key + ".jpg") }
    static func resume(_ key: String) -> URL { dir.appendingPathComponent(key + ".resume") }
    static var list: URL { dir.appendingPathComponent("items.json") }
    static var pending: URL { dir.appendingPathComponent("progress.json") }
}

// ─── The download manager ────────────────────────────────────────────────────
@MainActor
final class DownloadCenter: ObservableObject {
    static let shared = DownloadCenter()
    nonisolated static let sessionId = "com.example.marquee.offline"

    @Published private(set) var items: [OfflineItem] = []
    /// Tells the web app what changed, so a title page can show "Downloading 40%".
    var onChange: (@MainActor () -> Void)?
    /// iOS woke the app for finished downloads; call this once they are handled.
    var backgroundDone: (() -> Void)?

    private var origin = ""
    private var cookie = ""
    private var polling = false
    private var pending: [String: [String: Double]] = [:]     // id → time, duration not yet sent

    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.background(withIdentifier: DownloadCenter.sessionId)
        c.sessionSendsLaunchEvents = true
        c.isDiscretionary = false
        c.allowsConstrainedNetworkAccess = false             // respects Low Data Mode
        c.httpShouldSetCookies = false                       // the link carries its own permission
        return URLSession(configuration: c, delegate: DownloadDelegate.shared, delegateQueue: nil)
    }()

    private init() {
        if let d = try? Data(contentsOf: OfflineFiles.list),
           let saved = try? JSONDecoder().decode([OfflineItem].self, from: d) {
            items = saved
        }
        if let d = try? Data(contentsOf: OfflineFiles.pending),
           let p = try? JSONDecoder().decode([String: [String: Double]].self, from: d) {
            pending = p
        }
    }

    var hasDownloads: Bool { items.contains { $0.state == "done" } }
    var usedBytes: Int64 { items.filter { $0.state == "done" }.reduce(0) { $0 + $1.bytes } }

    func item(_ id: String) -> OfflineItem? { items.first { $0.id == id } }

    private func save() {
        if let d = try? JSONEncoder().encode(items) { try? d.write(to: OfflineFiles.list, options: .atomic) }
        onChange?()
    }

    private func update(_ key: String, _ change: (inout OfflineItem) -> Void) {
        guard let i = items.firstIndex(where: { $0.key == key }) else { return }
        change(&items[i])
        save()
    }

    /// Reconnects to Apple's downloader (at launch, and when iOS wakes the app for it) and
    /// carries on with anything left half-way.
    func wake() {
        session.getAllTasks { tasks in
            let running = Set(tasks.compactMap { $0.taskDescription })
            Task { @MainActor in
                let c = DownloadCenter.shared
                for it in c.items where it.state == "downloading" && !running.contains(it.key) {
                    c.update(it.key) { $0.state = "paused" }
                }
                await c.resumeAll()
            }
        }
    }

    /// The app came to the front: finish anything unfinished and send where you stopped watching.
    func resumeAll() async {
        guard await connect() else { return }
        await flushProgress()
        for it in items where it.state == "paused" { begin(it.key) }
        if items.contains(where: { $0.state == "preparing" }) { poll() }
    }

    // ---- the server ----

    /// The server address and the sign-in the app's web view holds. Sent only to that server.
    private func connect() async -> Bool {
        guard let base = ServerStore().webURL, let host = base.host else { return false }
        origin = base.absoluteString
        let all: [HTTPCookie] = await withCheckedContinuation { reply in
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { reply.resume(returning: $0) }
        }
        cookie = all.filter { c in
            let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
            return host == d || host.hasSuffix("." + d)
        }.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
        return !cookie.isEmpty
    }

    private func call(_ path: String, post: [String: Any]? = nil) async -> [String: Any]? {
        guard !origin.isEmpty, path.hasPrefix("/"), let u = URL(string: origin + path) else { return nil }
        var r = URLRequest(url: u)
        r.timeoutInterval = 20
        r.setValue(cookie, forHTTPHeaderField: "Cookie")
        if let post {
            r.httpMethod = "POST"
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: post)
        }
        guard let (d, resp) = try? await URLSession.shared.data(for: r),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }

    private static func enc(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s
    }

    // ---- downloading ----

    /// Starts a download (the web app's Download button).
    func start(id: String, q: String, title: String, sub: String, poster: String?) {
        guard !id.isEmpty else { return }
        if let old = item(id), old.state != "failed" { return }
        let q = q == "720" ? "720" : "1080"
        items.removeAll { $0.id == id }
        items.insert(OfflineItem(id: id, q: q, title: title, sub: sub, poster: poster, state: "preparing"), at: 0)
        save()
        let key = OfflineFiles.key(id, q)
        Task {
            guard await connect() else {
                update(key) { $0.state = "failed"; $0.error = "Couldn't reach your server." }
                return
            }
            await fetchPicture(key, poster)
            await prepare(key)
            poll()
        }
    }

    private func prepare(_ key: String) async {
        guard let it = items.first(where: { $0.key == key }) else { return }
        guard let r = await call("/api/offline/prepare", post: ["id": it.id, "q": it.q]) else {
            update(key) { $0.state = "paused" }               // tried again when the app is next opened
            return
        }
        apply(key, r)
    }

    /// What the server says about a copy it is making.
    private func apply(_ key: String, _ r: [String: Any]) {
        let state = r["state"] as? String ?? ""
        switch state {
        case "ready":
            let url = r["url"] as? String
            update(key) { $0.url = url; $0.pct = 0 }
            begin(key)
        case "failed":
            let e = r["error"] as? String ?? "The copy could not be made."
            update(key) { $0.state = "failed"; $0.error = e }
        case "none":
            Task { await prepare(key) }                       // the server restarted: ask again
        default:
            let p = (r["pct"] as? NSNumber)?.doubleValue ?? 0
            update(key) { $0.state = "preparing"; $0.pct = p / 100 }
        }
    }

    /// Asks the server every few seconds until each copy being made is ready.
    private func poll() {
        guard !polling else { return }
        polling = true
        Task {
            defer { polling = false }
            while items.contains(where: { $0.state == "preparing" }) {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                for it in items where it.state == "preparing" {
                    if let r = await call("/api/offline/status?id=\(Self.enc(it.id))&q=\(it.q)") { apply(it.key, r) }
                }
            }
        }
    }

    private func begin(_ key: String) {
        guard let it = items.first(where: { $0.key == key }) else { return }
        let task: URLSessionDownloadTask
        if let data = try? Data(contentsOf: OfflineFiles.resume(key)) {
            try? FileManager.default.removeItem(at: OfflineFiles.resume(key))
            task = session.downloadTask(withResumeData: data)
        } else if let path = it.url, !origin.isEmpty, let u = URL(string: origin + path) {
            task = session.downloadTask(with: u)
        } else {
            Task { await prepare(key); poll() }               // no link yet (or it was lost): get one
            return
        }
        task.taskDescription = key
        task.resume()
        update(key) { $0.state = "downloading"; $0.error = nil }
    }

    private func fetchPicture(_ key: String, _ poster: String?) async {
        guard let p = poster, !p.isEmpty else { return }
        let u: URL? = p.hasPrefix("/") ? URL(string: origin + p) : URL(string: p)
        guard let u, u.scheme == "https" || u.scheme == "http" else { return }
        var r = URLRequest(url: u)
        if p.hasPrefix("/") { r.setValue(cookie, forHTTPHeaderField: "Cookie") }
        if let (d, resp) = try? await URLSession.shared.data(for: r),
           (resp as? HTTPURLResponse)?.statusCode == 200, UIImage(data: d) != nil {
            try? d.write(to: OfflineFiles.picture(key), options: .atomic)
        }
    }

    // ---- from Apple's downloader (see DownloadDelegate) ----

    private var lastShown: [String: Double] = [:]

    func progressed(_ key: String, _ written: Int64, _ total: Int64) {
        guard total > 0 else { return }
        let p = Double(written) / Double(total)
        if p - (lastShown[key] ?? -1) < 0.01 { return }       // a step of 1% is enough to show
        lastShown[key] = p
        update(key) { $0.pct = p; $0.state = "downloading" }
    }

    func finished(_ key: String, ok: Bool, bytes: Int64) {
        if ok {
            update(key) { $0.state = "done"; $0.pct = 1; $0.bytes = bytes; $0.error = nil }
        } else {
            // the link had run out or the server's copy was cleared: get a fresh one
            update(key) { $0.state = "preparing"; $0.url = nil; $0.pct = 0 }
            Task { if await connect() { await prepare(key); poll() } }
        }
    }

    func stopped(_ key: String, resumeData: Data?, message: String) {
        if let resumeData { try? resumeData.write(to: OfflineFiles.resume(key), options: .atomic) }
        guard items.contains(where: { $0.key == key && $0.state == "downloading" }) else { return }
        update(key) { $0.state = "paused"; $0.error = message }
        // a dropped connection: try again shortly; otherwise it carries on next time the app opens
        Task {
            try? await Task.sleep(nanoseconds: 20_000_000_000)
            if items.contains(where: { $0.key == key && $0.state == "paused" }) { begin(key) }
        }
    }

    // ---- removing ----

    func remove(_ id: String) {
        guard let it = item(id) else { return }
        let key = it.key
        session.getAllTasks { tasks in tasks.filter { $0.taskDescription == key }.forEach { $0.cancel() } }
        for u in [OfflineFiles.video(key), OfflineFiles.picture(key), OfflineFiles.resume(key)] {
            try? FileManager.default.removeItem(at: u)
        }
        items.removeAll { $0.id == id }
        save()
    }

    // ---- where you stopped watching ----

    func remember(_ id: String, time: Double, duration: Double) {
        guard time.isFinite, duration.isFinite, duration > 0 else { return }
        if let i = items.firstIndex(where: { $0.id == id }) {
            items[i].position = time
            items[i].duration = duration
            save()
        }
        pending[id] = ["time": time, "duration": duration]
        if let d = try? JSONEncoder().encode(pending) { try? d.write(to: OfflineFiles.pending, options: .atomic) }
        Task { if await connect() { await flushProgress() } }
    }

    private func flushProgress() async {
        for (id, p) in pending {
            let r = await call("/api/progress", post: ["id": id, "time": p["time"] ?? 0,
                                                       "duration": p["duration"] ?? 0, "state": "stopped"])
            if r != nil { pending[id] = nil } else { break }  // still offline: keep the rest for later
        }
        if let d = try? JSONEncoder().encode(pending) { try? d.write(to: OfflineFiles.pending, options: .atomic) }
    }

    /// What the web app needs to draw each title's download button.
    func stateForWeb() -> [[String: Any]] {
        items.map { ["id": $0.id, "q": $0.q, "state": $0.state, "pct": Int(($0.pct * 100).rounded()),
                     "error": $0.error ?? ""] }
    }

    // ---- playing ----

    private var playerOpen = false

    /// Plays a downloaded title from the phone, with no connection needed.
    func play(_ id: String) {
        guard !playerOpen, let it = item(id), it.state == "done",
              FileManager.default.fileExists(atPath: OfflineFiles.video(it.key).path),
              var top = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first?.rootViewController
        else { return }
        while let next = top.presentedViewController { top = next }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        let player = AVPlayer(url: OfflineFiles.video(it.key))
        let vc = AVPlayerViewController()
        vc.player = player
        vc.modalPresentationStyle = .fullScreen
        playerOpen = true
        // start where you stopped, unless that was the very start or the credits
        if it.position > 30, it.duration == 0 || it.position < it.duration - 120 {
            player.seek(to: CMTime(seconds: it.position, preferredTimescale: 600))
        }
        let watch = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 15, preferredTimescale: 1), queue: .main) { [weak player] t in
            let s = t.seconds
            guard s.isFinite, s > 1 else { return }
            let len = player?.currentItem?.duration.seconds ?? 0
            Task { @MainActor in
                if let i = DownloadCenter.shared.items.firstIndex(where: { $0.id == id }) {
                    DownloadCenter.shared.items[i].position = s
                    if len.isFinite { DownloadCenter.shared.items[i].duration = len }
                }
            }
        }
        top.present(vc, animated: true) { player.play() }
        // however the player goes away, keep the place and stop the sound
        Task { @MainActor [weak vc] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            while let vc, vc.presentingViewController != nil || vc.isBeingPresented {
                try? await Task.sleep(nanoseconds: 500_000_000)
            }
            let s = player.currentTime().seconds
            let len = player.currentItem?.duration.seconds ?? 0
            player.pause()
            player.removeTimeObserver(watch)
            self.playerOpen = false
            if s.isFinite, s > 1 { self.remember(id, time: s, duration: len.isFinite ? len : 0) }
        }
    }
}

// ─── Apple's downloader calls in here (on its own queue) ─────────────────────
final class DownloadDelegate: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    static let shared = DownloadDelegate()

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let key = downloadTask.taskDescription else { return }
        Task { @MainActor in DownloadCenter.shared.progressed(key, totalBytesWritten, totalBytesExpectedToWrite) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let key = downloadTask.taskDescription else { return }
        let code = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0
        // The file must be moved before this returns, or iOS deletes it.
        var ok = false
        var bytes: Int64 = 0
        if code == 200 || code == 206 {
            let dest = OfflineFiles.video(key)
            try? FileManager.default.removeItem(at: dest)
            if (try? FileManager.default.moveItem(at: location, to: dest)) != nil {
                ok = true
                let attrs = try? FileManager.default.attributesOfItem(atPath: dest.path)
                bytes = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
            }
        }
        Task { @MainActor in DownloadCenter.shared.finished(key, ok: ok, bytes: bytes) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error, let key = task.taskDescription else { return }
        let ns = error as NSError
        if ns.code == NSURLErrorCancelled && ns.userInfo[NSURLSessionDownloadTaskResumeData] == nil { return }  // removed on purpose
        let data = ns.userInfo[NSURLSessionDownloadTaskResumeData] as? Data
        let msg = ns.code == NSURLErrorNotConnectedToInternet ? "Waiting for a connection" : "Paused — it will carry on"
        Task { @MainActor in DownloadCenter.shared.stopped(key, resumeData: data, message: msg) }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        Task { @MainActor in
            DownloadCenter.shared.backgroundDone?()
            DownloadCenter.shared.backgroundDone = nil
        }
    }
}

// ─── The Downloads screen ────────────────────────────────────────────────────
@MainActor
struct DownloadsView: View {
    @ObservedObject private var center = DownloadCenter.shared
    var onClose: () -> Void = {}

    var body: some View {
        NavigationStack {
            Group {
                if center.items.isEmpty {
                    VStack(spacing: 12) {
                        Image(systemName: "arrow.down.circle").font(.system(size: 44, weight: .light))
                            .foregroundStyle(.white.opacity(0.5))
                        Text("Nothing downloaded yet").font(.headline).foregroundStyle(.white)
                        Text("Tap Download on a film or episode to watch it without a connection.")
                            .font(.subheadline).foregroundStyle(.white.opacity(0.6))
                            .multilineTextAlignment(.center).frame(maxWidth: 300)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    List {
                        Section {
                            ForEach(center.items) { it in
                                row(it)
                                    .contentShape(Rectangle())
                                    .onTapGesture { if it.state == "done" { center.play(it.id) } }
                                    .swipeActions {
                                        Button(role: .destructive) { center.remove(it.id) } label: { Label("Remove", systemImage: "trash") }
                                    }
                                    .contextMenu {
                                        Button(role: .destructive) { center.remove(it.id) } label: { Label("Remove download", systemImage: "trash") }
                                    }
                                    .listRowBackground(Color.white.opacity(0.06))
                            }
                        } footer: {
                            if center.usedBytes > 0 {
                                Text("Uses \(ByteCountFormatter.string(fromByteCount: center.usedBytes, countStyle: .file)) on this device")
                            }
                        }
                    }
                    .scrollContentBackground(.hidden)
                }
            }
            .background(Color(red: 0.06, green: 0.05, blue: 0.10).ignoresSafeArea())
            .navigationTitle("Downloads")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: onClose) }
            }
        }
        .preferredColorScheme(.dark)
    }

    private func row(_ it: OfflineItem) -> some View {
        HStack(spacing: 14) {
            Group {
                if let img = UIImage(contentsOfFile: OfflineFiles.picture(it.key).path) {
                    Image(uiImage: img).resizable().scaledToFill()
                } else {
                    Color.white.opacity(0.08)
                }
            }
            .frame(width: 60, height: 90)
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

            VStack(alignment: .leading, spacing: 5) {
                Text(it.title).font(.headline).foregroundStyle(.white).lineLimit(2)
                if !it.sub.isEmpty {
                    Text(it.sub).font(.subheadline).foregroundStyle(.white.opacity(0.6)).lineLimit(1)
                }
                status(it)
            }
            Spacer(minLength: 0)
            if it.state == "done" {
                Image(systemName: "play.circle.fill").font(.system(size: 30)).foregroundStyle(.white)
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func status(_ it: OfflineItem) -> some View {
        switch it.state {
        case "done":
            let watched = it.duration > 0 && it.position > 30 ? " · \(Int(it.position / max(it.duration, 1) * 100))% watched" : ""
            Text(ByteCountFormatter.string(fromByteCount: it.bytes, countStyle: .file) + watched)
                .font(.caption).foregroundStyle(.white.opacity(0.5))
        case "downloading", "preparing":
            VStack(alignment: .leading, spacing: 4) {
                ProgressView(value: min(max(it.pct, 0), 1)).tint(.white)
                Text(it.state == "preparing" ? "Getting it ready · \(Int(it.pct * 100))%" : "Downloading · \(Int(it.pct * 100))%")
                    .font(.caption).foregroundStyle(.white.opacity(0.6))
            }
        case "paused":
            Text(it.error ?? "Paused — it will carry on").font(.caption).foregroundStyle(.white.opacity(0.6))
        default:
            Text(it.error ?? "Couldn't download. Swipe to remove, then try again.")
                .font(.caption).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.5)).lineLimit(2)
        }
    }
}
#endif
