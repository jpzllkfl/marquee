#if os(tvOS)
import SwiftUI
import AVFoundation

// A trailer, played inside Marquee. The server fetches the trailer once and plays it from its own
// disk, so this is an ordinary video: Select pauses, Left and Right move ten seconds, Back closes.
// It closes by itself when the trailer ends.

struct TrailerTarget: Identifiable, Hashable {
    let key: String                 // the trailer's id on YouTube, as the title's details give it
    let title: String
    var art: String? = nil
    var tmdb: Int? = nil            // lets the server pick another trailer when this one is gone
    var isShow = false
    var id: String { key }
}

struct TvTrailerScreen: View {
    let target: TrailerTarget
    @EnvironmentObject var store: TvStore
    @Environment(\.dismiss) private var dismiss
    @StateObject private var model = TrailerModel()

    @State private var chrome = true
    @State private var activity = 0                // bumps on every press; restarts the hide timer
    @FocusState private var onTimeline: Bool

    private let barW = MX.fullW - 2 * MX.inset

    var body: some View {
        ZStack {
            Color.black
            if let p = model.player { PlayerSurface(player: p) }
            if !model.ready { waiting }
            shade.opacity(showChrome ? 1 : 0)
            header.opacity(showChrome ? 1 : 0)
            bottom
            if TvDebug.demo {
                // what the remote-control test reads to know what the trailer is doing
                Text(debugState).font(.system(size: 6)).foregroundStyle(.clear)
                    .accessibilityIdentifier("trailer-state").allowsHitTesting(false)
            }
        }
        .frame(width: MX.fullW, height: MX.fullH)
        .ignoresSafeArea()
        .animation(.easeOut(duration: 0.22), value: showChrome)
        .defaultFocus($onTimeline, true)
        .onPlayPauseCommand { touch(); model.toggle() }
        .onExitCommand { dismiss() }
        .task {
            await model.start(target, store: store)
            onTimeline = true
        }
        .task(id: "\(activity)|\(model.paused)|\(model.ready)") {
            // the title and timeline leave by themselves while the trailer is playing
            guard chrome, model.ready, !model.paused, !TvDebug.frozen else { return }
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if !Task.isCancelled { chrome = false }
        }
        .onChange(of: model.ended) { _, e in if e { dismiss() } }
        .onDisappear { model.teardown() }
    }

    private var showChrome: Bool { chrome || model.paused || !model.ready }

    private func touch() {
        activity += 1
        chrome = true
    }

    private func move(_ d: MoveCommandDirection) {
        touch()
        guard model.ready, d == .left || d == .right else { return }
        model.skip(d == .right ? 10 : -10)
    }

    private var debugState: String {
        "phase=\(model.phase) ready=\(model.ready ? 1 : 0) state=\(model.paused ? "paused" : "playing") time=\(Int(model.time)) dur=\(Int(model.duration)) chrome=\(showChrome ? 1 : 0)"
    }

    // ── Layers ──────────────────────────────────────────────────────────────
    private var waiting: some View {
        ZStack {
            if let a = store.imageURL(target.art) {
                RemoteImage(url: a, maxPixel: 3840) { Color.black }
                    .frame(width: MX.fullW, height: MX.fullH).clipped()
                    .opacity(0.45)
            } else {
                MXStage(tint: Color(hex: 0x1c1638), anchor: UnitPoint(x: 0.5, y: 0.3))   // never a bare black screen
            }
            VStack(spacing: 22) {
                switch model.phase {
                case .unavailable:
                    Text("Trailers aren't set up on this server yet").font(MX.display(40, .bold)).foregroundStyle(MX.fog)
                    Text("Press Back to return to \(target.title).").font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                case .failed:
                    Text("This trailer couldn't be loaded").font(MX.display(40, .bold)).foregroundStyle(MX.fog)
                    Text("Press Back, then try again in a moment.").font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                default:
                    ProgressView().tint(.white).scaleEffect(1.6)
                    Text("Getting the trailer").font(MX.display(34, .bold)).foregroundStyle(MX.fog).padding(.top, 8)
                }
            }
        }
    }

    private var shade: some View {
        LinearGradient(stops: [.init(color: .black.opacity(0.9), location: 0),
                               .init(color: .black.opacity(0.25), location: 0.3),
                               .init(color: .black.opacity(0), location: 0.58),
                               .init(color: .black.opacity(0.55), location: 1)],
                       startPoint: .bottom, endPoint: .top)
            .allowsHitTesting(false)
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Trailer").font(MX.body(22, .bold)).foregroundStyle(MX.brandSoft).lineLimit(1)
                Text(target.title).font(MX.display(44, .heavy)).foregroundStyle(MX.fog).lineLimit(1)
            }
            Spacer(minLength: 40)
        }
        .padding(.horizontal, MX.inset)
        .padding(.top, 60)
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var bottom: some View {
        VStack(spacing: 22) {
            FocusButton(select: { touch(); model.toggle() }) { f in timeline(focused: f) }
                .focused($onTimeline)
                .onMoveCommand(perform: move)

            HStack(spacing: 16) {
                Image(systemName: model.paused ? "pause.fill" : "play.fill")
                    .font(.system(size: 22, weight: .bold)).foregroundStyle(MX.fog).frame(width: 26)
                Text(clock(model.time)).font(MX.body(26, .bold)).monospacedDigit().foregroundStyle(MX.fog)
                Text(clock(max(model.duration - model.time, 0)) + " left")
                    .font(MX.body(24, .semibold)).monospacedDigit().foregroundStyle(MX.fog500)
                Spacer(minLength: 20)
            }
            .frame(width: barW, height: 40)
            .opacity(showChrome && model.ready ? 1 : 0)
        }
        .padding(.bottom, 64)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    }

    private func timeline(focused: Bool) -> some View {
        let d = max(model.duration, 1)
        let played = CGFloat(min(max(model.time / d, 0), 1))
        return ZStack(alignment: .leading) {
            Capsule().fill(Color.white.opacity(0.26)).frame(width: barW, height: 10)
            Capsule().fill(MX.brand).frame(width: max(10, barW * played), height: 10)
            Circle().fill(Color.white)
                .frame(width: focused ? 30 : 20, height: focused ? 30 : 20)
                .shadow(color: .black.opacity(0.6), radius: 7, y: 3)
                .offset(x: barW * played - (focused ? 15 : 10))
        }
        .frame(width: barW, height: 34, alignment: .leading)
        .opacity(showChrome && model.ready ? 1 : 0.002)
        .animation(.easeOut(duration: 0.15), value: focused)
    }

    private func clock(_ t: Double) -> String {
        let s = Int(max(t, 0).rounded(.down))
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}

// ─── Engine ──────────────────────────────────────────────────────────────────
@MainActor
final class TrailerModel: ObservableObject {
    enum Phase: String { case fetching, playing, unavailable, failed }

    @Published var player: AVPlayer?
    @Published var phase: Phase = .fetching
    @Published var ready = false
    @Published var paused = false
    @Published var ended = false
    @Published var time: Double = 0
    @Published var duration: Double = 0

    private var held = false                   // simulator build check: time is pinned
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var statusObserver: NSKeyValueObservation?

    /// Asks the server for the trailer and waits while it is being fetched (a first play of a
    /// trailer takes a few seconds; after that it starts at once).
    func start(_ target: TrailerTarget, store: TvStore) async {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        if let tmdb = target.tmdb, let t = await store.titleTrailer(tmdb, show: target.isShow) {
            if !Task.isCancelled { open(t.url, from: t.start) }
            return
        }
        let deadline = Date().addingTimeInterval(120)
        while !Task.isCancelled {
            switch await store.trailer(target.key) {
            case .ready(let url):
                open(url)
                return
            case .unavailable:
                phase = .unavailable
                return
            case .failed:
                phase = .failed
                return
            case .working:
                if Date() > deadline { phase = .failed; return }
                try? await Task.sleep(nanoseconds: 1_500_000_000)
            }
        }
    }

    private func open(_ url: URL, from start: Double = 0) {
        let item = AVPlayerItem(url: url)
        let p = AVPlayer(playerItem: item)
        player = p
        phase = .playing
        timeObserver = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.2, preferredTimescale: 600), queue: .main) { [weak self] t in
            let s = t.seconds
            MainActor.assumeIsolated { self?.tick(s) }
        }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.ended = true }
        }
        statusObserver = item.observe(\.status, options: [.initial, .new]) { [weak self] it, _ in
            let st = it.status
            let d = it.duration.seconds
            Task { @MainActor in
                guard let self, !self.held else { return }
                if st == .readyToPlay {
                    self.ready = true
                    if d.isFinite, d > 0 { self.duration = d }
                }
                if st == .failed { self.phase = .failed; self.player = nil }
            }
        }
        if start > 0.3 { p.seek(to: CMTime(seconds: start, preferredTimescale: 600)) }
        p.play()
        paused = false
        UIApplication.shared.isIdleTimerDisabled = true
        if TvDebug.frozen {
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                self?.debugHold()
            }
        }
    }

    private func tick(_ now: Double) {
        guard now.isFinite, !held else { return }
        time = now
        if !ready, now > 0 { ready = true }
        if duration <= 0, let d = player?.currentItem?.duration.seconds, d.isFinite, d > 0 { duration = d }
    }

    func toggle() {
        guard let p = player, ready else { return }
        if paused { p.play() } else { p.pause() }
        paused.toggle()
        UIApplication.shared.isIdleTimerDisabled = !paused
    }

    func skip(_ by: Double) {
        guard let p = player, ready else { return }
        let to = min(max(time + by, 0), max(duration - 1, 0))
        time = to
        p.seek(to: CMTime(seconds: to, preferredTimescale: 600))
    }

    /// Simulator build check: stop on a chosen moment so a screenshot shows it.
    private func debugHold() {
        guard TvDebug.demo else { return }
        held = true
        ready = true
        player?.pause()
        paused = true
        time = 47
        duration = 148
    }

    func teardown() {
        statusObserver?.invalidate()
        if let p = player {
            p.pause()
            if let o = timeObserver { p.removeTimeObserver(o) }
            p.replaceCurrentItem(with: nil)
        }
        if let o = endObserver { NotificationCenter.default.removeObserver(o) }
        timeObserver = nil; endObserver = nil; statusObserver = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }
}
#endif
