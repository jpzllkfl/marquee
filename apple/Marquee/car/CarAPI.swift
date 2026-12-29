#if os(iOS)
import UIKit
import WebKit

// The native side of the iPhone app's video.
//
// The phone app is the web app in a web view. A car's screen (CarPlay) takes a picture only from
// Apple's own player, not from a video inside a web page, so the app also has a native player
// (CarPlayer). This file is what it needs from the server: it borrows the server address and
// the sign-in the web view already has.

// ─── One title in a list ─────────────────────────────────────────────────────
struct CarItem {
    let id: String
    let title: String
    let detail: String
    let kind: String              // "movie", "show" or "episode"
    let poster: String?
    let art: String?              // the wide picture (backdrop, or an episode's still)
    let progress: Double          // percent, 0–100
    let seconds: Double           // running time; 0 when the server did not say
    let watched: Bool

    var isShow: Bool { kind == "show" }
    var inProgress: Bool { progress > 1 && progress < 95 }
}

struct CarRow {
    let id: String
    let title: String
    let items: [CarItem]
}

private func carStr(_ v: Any?) -> String? {
    if let s = v as? String { return s.isEmpty ? nil : s }
    if let n = v as? NSNumber { return n.stringValue }
    return nil
}

/// A number from the server. Anything that is not an ordinary number counts as 0, so a bad
/// value can never reach arithmetic that would stop the app.
private func carNum(_ v: Any?) -> Double {
    var x = 0.0
    if let n = v as? NSNumber { x = n.doubleValue } else if let s = v as? String { x = Double(s) ?? 0 }
    return x.isFinite && abs(x) < 1e12 ? x : 0
}

private func carMinutes(_ seconds: Double) -> String {
    let m = Int((min(max(seconds, 0), 6_000_000) / 60).rounded())
    if m >= 60 { return "\(m / 60) hr \(m % 60) min" }
    return "\(max(m, 1)) min"
}

extension CarItem {
    /// A film or a series, as Home and the libraries send it. `resuming` is for Continue
    /// Watching, where a series is listed under its own name but the id is the episode it is
    /// up to, so it plays as an episode.
    init?(title d: [String: Any], resuming: Bool = false) {
        guard var id = carStr(d["id"]) else { return nil }
        if (d["isCollection"] as? Bool) == true || (d["isUniverse"] as? Bool) == true { return nil }
        if (d["missing"] as? Bool) == true { return nil }          // not in the library: nothing to play
        var kind = carStr(d["kind"]) ?? "movie"
        guard kind == "movie" || kind == "show" || kind == "episode" else { return nil }
        if kind == "show" {
            if resuming { kind = "episode" }
            else if let series = carStr(d["showRk"]) { id = series }   // New Episodes: open the series
        }
        self.id = id
        self.kind = kind
        title = carStr(d["title"]) ?? carStr(d["show"]) ?? "Untitled"
        poster = carStr(d["poster"])
        if let a = carStr(d["art"]) { art = a }
        else if id.allSatisfy({ $0.isNumber }) { art = "/img?rk=\(id)&t=art" }
        else { art = nil }
        progress = carNum(d["progress"])
        seconds = carNum(d["duration"]) / 1000          // the server sends milliseconds here
        watched = (d["watched"] as? Bool) == true
        var bits: [String] = []
        if let s = carStr(d["sub"]) { bits.append(s) } else if let y = carStr(d["year"]) { bits.append(y) }
        if progress > 1, progress < 95, seconds > 0 {
            bits.append(carMinutes(seconds * (1 - progress / 100)) + " left")
        } else if kind == "show" {
            bits.append("Series")
        } else if seconds > 0 {
            bits.append(carMinutes(seconds))
        }
        detail = bits.joined(separator: " · ")
    }

    /// One episode from a series' season list.
    init?(episode d: [String: Any]) {
        guard let id = carStr(d["id"]) else { return nil }
        self.id = id
        kind = "episode"
        let n = Int(carNum(d["episode"]))
        let name = carStr(d["title"]) ?? "Episode \(n)"
        title = "\(n). \(name)"
        poster = carStr(d["still"])
        art = carStr(d["still"])
        progress = carNum(d["progress"])
        seconds = carNum(d["duration"]) / 1000
        watched = (d["watched"] as? Bool) == true
        var bits: [String] = []
        if progress > 1, progress < 95, seconds > 0 {
            bits.append(carMinutes(seconds * (1 - progress / 100)) + " left")
        } else {
            if seconds > 0 { bits.append(carMinutes(seconds)) }
            if watched || progress >= 95 { bits.append("Watched") }
        }
        detail = bits.joined(separator: " · ")
    }
}

// ─── Talking to the server ───────────────────────────────────────────────────
/// Stops a request that carries the sign-in from being redirected to any other host.
private final class CarSameHost: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        let from = task.originalRequest?.url?.host
        completionHandler(from != nil && from == request.url?.host ? request : nil)
    }
}

@MainActor
final class CarAPI {
    static let shared = CarAPI()

    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.timeoutIntervalForRequest = 20
        return URLSession(configuration: c, delegate: CarSameHost(), delegateQueue: nil)
    }()
    private var origin = ""
    private var cookie = ""
    /// Only there to wake the web side of the app when the car starts it (see connect).
    private var waker: WKWebView?
    private let pictures: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 400
        c.totalCostLimit = 80 * 1024 * 1024         // about 80 MB of drawn pictures
        return c
    }()

    /// Lets go of every picture (the car was unplugged).
    func forgetPictures() {
        pictures.removeAllObjects()
    }

    /// A copy of a picture drawn at exactly this many pixels, one pixel per point, so what it
    /// costs in memory is known: width × height × 4 bytes.
    private nonisolated static func drawn(_ full: UIImage, pixels: CGSize) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: pixels, format: format).image { _ in
            full.draw(in: CGRect(origin: .zero, size: pixels))
        }
    }

    /// Picks up the server address and the sign-in the phone app already has. False when the
    /// phone app has not been set up or is signed out.
    func connect() async -> Bool {
        guard let base = ServerStore().webURL, let host = base.host else { return false }
        origin = base.absoluteString
        cookie = await signIn(for: host)
        if cookie.isEmpty {
            // Started by the car with the phone app closed: the web side of the app may not be
            // awake yet, and then it hands back no sign-in. Wake it and ask once more.
            if waker == nil {
                let w = WKWebView(frame: .zero)
                w.loadHTMLString("", baseURL: nil)
                waker = w
            }
            try? await Task.sleep(nanoseconds: 700_000_000)
            cookie = await signIn(for: host)
        }
        guard !cookie.isEmpty, let s = await json("/api/session") as? [String: Any] else { return false }
        return (s["authed"] as? Bool) == true
    }

    private final class Once: @unchecked Sendable {
        var done = false
    }

    /// The sign-in the phone app's web view holds for this server, or "" (also when the web
    /// side does not answer within a few seconds).
    private func signIn(for host: String) async -> String {
        let all: [HTTPCookie] = await withCheckedContinuation { reply in
            let once = Once()
            let finish: ([HTTPCookie]) -> Void = { found in
                guard !once.done else { return }
                once.done = true
                reply.resume(returning: found)
            }
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { found in
                DispatchQueue.main.async { finish(found) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { finish([]) }
        }
        let mine = all.filter { c in
            let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
            return host == d || host.hasSuffix("." + d)
        }
        return mine.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }

    /// A request to the server itself. The sign-in goes nowhere else.
    private func request(_ path: String, post: [String: Any]? = nil) -> URLRequest? {
        guard !origin.isEmpty, path.hasPrefix("/"), let u = URL(string: origin + path) else { return nil }
        var r = URLRequest(url: u)
        r.setValue(cookie, forHTTPHeaderField: "Cookie")
        if let post {
            r.httpMethod = "POST"
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: post)
        }
        return r
    }

    private func json(_ path: String) async -> Any? {
        guard let r = request(path), let (data, resp) = try? await session.data(for: r),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }

    private static let plain = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
    private func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: CarAPI.plain) ?? s }

    func home() async -> [CarRow] { await rows("/api/home") }

    /// A library's own home rows ("movies", "shows", "kids").
    func libraryHome(_ kind: String) async -> [CarRow] { await rows("/api/library/home?kind=\(enc(kind))") }

    private func rows(_ path: String) async -> [CarRow] {
        guard let d = await json(path) as? [String: Any], let rows = d["rows"] as? [[String: Any]] else { return [] }
        return rows.compactMap { r in
            guard let id = carStr(r["id"]), let title = carStr(r["title"]) else { return nil }
            let items = ((r["items"] as? [[String: Any]]) ?? []).compactMap { CarItem(title: $0, resuming: id == "continue") }
            guard !items.isEmpty else { return nil }
            return CarRow(id: id, title: CarAPI.plainTitle(title), items: items)
        }
    }

    /// A row's name without the emoji some seasonal rows start with: the car's list type draws
    /// them poorly, and the pictures already say it.
    static func plainTitle(_ t: String) -> String {
        let kept = t.unicodeScalars.filter { !($0.properties.isEmojiPresentation || $0.value == 0xFE0F || $0.value == 0x200D) }
        let out = String(String.UnicodeScalarView(kept)).trimmingCharacters(in: .whitespaces)
        return out.isEmpty ? t : out
    }

    /// What the title page shows about one film or series.
    struct Details {
        var title = "", year = "", rated = "", summary = "", tagline = ""
        var genres: [String] = []
        var rating = 0.0, seconds = 0.0, progress = 0.0
        var poster: String?, art: String?
    }

    func details(_ id: String) async -> Details? {
        guard let d = await json("/api/item?id=\(enc(id))") as? [String: Any] else { return nil }
        var o = Details()
        o.title = carStr(d["title"]) ?? ""
        o.year = carStr(d["year"]) ?? ""
        o.rated = carStr(d["contentRating"]) ?? ""
        o.summary = carStr(d["summary"]) ?? ""
        o.tagline = carStr(d["tagline"]) ?? ""
        o.genres = (d["genres"] as? [String]) ?? []
        o.rating = carNum(d["rating"])
        o.seconds = carNum(d["duration"]) / 1000
        o.progress = carNum(d["progress"])
        o.poster = carStr(d["poster"])
        o.art = carStr(d["art"])
        return o
    }

    /// The newest titles in a library ("movies", "shows", "kids").
    func library(_ kind: String, size: Int) async -> [CarItem] {
        let path = "/api/library?kind=\(enc(kind))&sort=added&genre=&unwatched=0&start=0&size=\(size)"
        guard let d = await json(path) as? [String: Any] else { return [] }
        return ((d["items"] as? [[String: Any]]) ?? []).compactMap { CarItem(title: $0) }
    }

    func seasons(_ show: String) async -> [(season: Int, items: [CarItem])] {
        guard let d = await json("/api/seasons?id=\(enc(show))") as? [String: Any] else { return [] }
        return ((d["seasons"] as? [[String: Any]]) ?? []).compactMap { s in
            let eps = ((s["episodes"] as? [[String: Any]]) ?? []).compactMap { CarItem(episode: $0) }
            return eps.isEmpty ? nil : (Int(carNum(s["season"])), eps)
        }
    }

    struct PlayFacts {
        var duration = 0.0, resume = 0.0
        var show: String?, epTitle: String?
        var season = 0, episode = 0
    }

    /// nil when the server could not be asked: "left at 0" and "do not know" are different.
    func playFacts(_ id: String) async -> PlayFacts? {
        var f = PlayFacts()
        guard let d = await json("/api/playinfo?id=\(enc(id))") as? [String: Any] else { return nil }
        f.duration = carNum(d["duration"])
        f.resume = carNum(d["resume"])
        f.show = carStr(d["show"])
        f.epTitle = carStr(d["epTitle"])
        f.season = Int(carNum(d["season"]))
        f.episode = Int(carNum(d["episode"]))
        return f
    }

    /// The stream for a title. The link carries a short-lived pass of its own, so the player
    /// (and the car) can fetch it without the sign-in.
    func streamURL(_ id: String, audio: Int = 0) async -> URL? {
        guard let d = await json("/api/casttoken?id=\(enc(id))") as? [String: Any], let tok = carStr(d["token"]) else { return nil }
        return URL(string: "\(origin)/hls/\(enc(id))/master_a\(max(audio, 0)).m3u8?st=\(enc(tok))")
    }

    func nextEpisode(_ id: String) async -> String? {
        guard let d = await json("/api/next?id=\(enc(id))") as? [String: Any] else { return nil }
        return carStr(d["id"])
    }

    func report(_ id: String, time: Double, duration: Double, state: String) async {
        guard let r = request("/api/progress", post: ["id": id, "time": time, "duration": duration, "state": state]) else { return }
        _ = try? await session.data(for: r)
    }

    /// A poster, backdrop or still, made the size the car draws it. `fit` is in pixels. Pictures
    /// on the server are fetched with the sign-in; a public artwork link is fetched without it.
    func picture(_ path: String?, fit: CGSize) async -> UIImage? {
        guard let path, !path.isEmpty, fit.width > 0, fit.height > 0 else { return nil }
        let key = "\(path)|\(Int(fit.width))x\(Int(fit.height))" as NSString
        if let hit = pictures.object(forKey: key) { return hit }
        // The phone is usually on mobile data in a car, so ask for a copy about as wide as it
        // will be drawn, never the full-size original.
        let side = max(fit.width, fit.height)
        let wide = side <= 320 ? 320 : side <= 520 ? 480 : side <= 760 ? 720 : 1080
        var r: URLRequest?
        if path.hasPrefix("/") {
            let sized = path.hasPrefix("/img?") && !path.contains("&w=") ? path + "&w=\(wide)" : path
            r = request(sized)
        } else if let u = URL(string: path), u.scheme == "https" {
            // TMDB keeps every picture in several widths; "original" can be many megabytes.
            let lean = path.replacingOccurrences(of: "/t/p/original/", with: "/t/p/w780/")
            r = URLRequest(url: URL(string: lean) ?? u)
        }
        guard let r, let (data, _) = try? await session.data(for: r), let full = UIImage(data: data),
              full.size.width > 0, full.size.height > 0 else { return nil }
        let w = full.size.width * full.scale, h = full.size.height * full.scale
        let k = min(fit.width / w, fit.height / h, 1)
        let size = CGSize(width: max((w * k).rounded(), 1), height: max((h * k).rounded(), 1))
        let small = await Task.detached(priority: .userInitiated) { CarAPI.drawn(full, pixels: size) }.value
        pictures.setObject(small, forKey: key, cost: Int(size.width * size.height * 4))
        return small
    }
}
#endif
