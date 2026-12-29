#if os(tvOS)
import SwiftUI
import AVFoundation

// ─── Theme music ─────────────────────────────────────────────────────────────
// Open a film, a series, a collection or a universe and its own tune is there at once, from its
// best part (the server cuts it so). Resting on a card has already brought it here. Leave,
// press Play, or turn a trailer's sound on, and it fades away. It plays once and then stays quiet.
// The files are Marquee's own (the server keeps them), and it mixes with music already playing.

enum TvThemes {
    static let key = "tvThemeMusic"
    static let options: [MXOption] = [
        MXOption(id: "soft", title: "Soft"),
        MXOption(id: "normal", title: "Normal"),
    ]
    // Soft or normal: there is no off and no mute button (the TV's own volume does that). An
    // Apple TV that had chosen off gets the soft level back.
    static var current: String { UserDefaults.standard.string(forKey: key) == "normal" ? "normal" : "soft" }
    static func gain(_ level: String) -> Float { level == "normal" ? 0.8 : 0.38 }
}

struct ThemeTune: Equatable { let key: String; let url: URL }
/// What a second look at a page's music found: another tune, or none at all.
enum ThemeChange { case tune(ThemeTune), silent }

@MainActor
final class TvThemePlayer {
    static let shared = TvThemePlayer()
    private var player: AVPlayer?
    private var key = ""                    // the tune in the player
    private var played = ""                 // a tune that has played out while its page is still open
    private var fade: Task<Void, Never>?
    private var leaving: Task<Void, Never>?
    private var ended: NSObjectProtocol?

    var sounding: Bool { (player?.rate ?? 0) > 0 }

    /// A page wants its tune heard. The same tune carries on without a break from page to page.
    func play(_ t: ThemeTune, level: String) {
        leaving?.cancel()
        let to = TvThemes.gain(level)
        if key == t.key, player != nil { ramp(to, 0.8); return }
        guard played != t.key else { return }
        close()
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback, options: [.mixWithOthers])
        let item = AVPlayerItem(url: t.url)
        let p = AVPlayer(playerItem: item)
        p.volume = 0
        p.automaticallyWaitsToMinimizeStalling = false       // the first second is enough to begin
        key = t.key; played = ""; player = p
        ended = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.key == t.key else { return }
                self.close()
                self.played = t.key
            }
        }
        p.playImmediately(atRate: 1)
        ramp(to, 0.16)                   // it comes in on its beat: no slow climb
    }

    /// The page has gone, or something else has the sound. The next page gets a moment to ask for
    /// the same tune before it fades. `now` = a film or trailer is starting.
    func rest(now: Bool) {
        leaving?.cancel()
        leaving = Task { [weak self] in
            if !now { try? await Task.sleep(nanoseconds: 450_000_000) }
            guard !Task.isCancelled, let self else { return }
            self.played = ""
            guard self.player != nil else { return }
            self.ramp(0, now ? 0.25 : 0.6)
            try? await Task.sleep(nanoseconds: now ? 300_000_000 : 900_000_000)
            guard !Task.isCancelled else { return }
            self.close()
        }
    }

    private func ramp(_ to: Float, _ seconds: Double) {
        fade?.cancel()
        guard let p = player else { return }
        let from = p.volume
        fade = Task {
            for i in 1...16 {
                try? await Task.sleep(nanoseconds: UInt64(seconds / 16 * 1_000_000_000))
                guard !Task.isCancelled else { return }
                p.volume = from + (to - from) * Float(i) / 16
            }
        }
    }

    private func close() {
        fade?.cancel(); fade = nil
        if let o = ended { NotificationCenter.default.removeObserver(o) }
        ended = nil
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
        key = ""
    }
}

/// Gives a page its music. `here` = this page is the one on screen; `quiet` = a trailer has the sound.
struct ThemeMusic: ViewModifier {
    let kind: String                // movie · show · collection · universe
    let id: String?
    let here: Bool
    var quiet = false
    @EnvironmentObject private var store: TvStore
    @EnvironmentObject private var nav: TvNavModel
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(TvThemes.key) private var level = "soft"
    @State private var tune: ThemeTune?
    @State private var state = "music=0"

    private var busy: Bool { nav.playing != nil || nav.trailer != nil }
    private var on: Bool { here && !quiet && !busy && scenePhase == .active && tune != nil }

    /// The page's music is now `t`. Falling silent is done here, by hand: once there is no tune,
    /// the lines that follow the page (below) have nothing left to fade.
    @MainActor private func hear(_ t: ThemeTune?) {
        if t == nil, on { TvThemePlayer.shared.rest(now: true) }
        tune = t
    }

    func body(content: Content) -> some View {
        content
            .task(id: "\(kind)|\(id ?? "")") {
                guard let id, !id.isEmpty else { return }
                let t = await store.themeTune(kind, id)
                guard !Task.isCancelled else { return }
                hear(t)
                // A copy that was already on this Apple TV has started by now. The owner can give
                // a page another tune, another starting point or none at any time, so a copy that
                // was last checked more than ten minutes ago is checked again.
                guard let had = t, had.url.isFileURL,
                      let change = await store.themeChange(kind, id, from: had), !Task.isCancelled else { return }
                switch change {
                case .tune(let now): hear(now)
                case .silent: hear(nil)
                }
            }
            .onChange(of: "\(on)|\(level)|\(tune?.key ?? "")", initial: true) { _, _ in
                if on, let tune { TvThemePlayer.shared.play(tune, level: level) }
                else if tune != nil { TvThemePlayer.shared.rest(now: busy || quiet) }
            }
            .onDisappear { if tune != nil { TvThemePlayer.shared.rest(now: busy) } }
            .overlay(alignment: .topLeading) {
                if TvDebug.demo {
                    // what the remote-control test reads to know whether the music is playing
                    Text(state).font(.system(size: 6)).foregroundStyle(.clear)
                        .accessibilityIdentifier("music-state").allowsHitTesting(false)
                        .task {
                            while !Task.isCancelled {
                                state = "music=\(TvThemePlayer.shared.sounding ? 1 : 0)"
                                try? await Task.sleep(nanoseconds: 400_000_000)
                            }
                        }
                }
            }
    }
}
#endif
