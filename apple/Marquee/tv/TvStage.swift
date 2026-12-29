#if os(tvOS)
import SwiftUI
import UIKit
import AVFoundation

// ─── The stage ───────────────────────────────────────────────────────────────
// The top of Home and of every library. Rest the remote on a card and its artwork, logo and
// story take the stage; stay a moment longer and its trailer plays there, behind the words.
// Move on and the stage follows. Portrait posters never play video themselves: the stage does.
//
// Only the views in this file watch the stage change, so moving along a row redraws the stage
// and nothing else on the page.

/// How trailers behave while browsing. Kept on this Apple TV; changed from the profile menu,
/// and Play/Pause on the remote turns the sound on or off while one is playing.
enum TvTrailers {
    static let key = "tvTrailers"
    static let options: [MXOption] = [
        MXOption(id: "sound", title: "Play with sound"),
        MXOption(id: "quiet", title: "Play muted"),
        MXOption(id: "off", title: "Off"),
    ]
    static var current: String { UserDefaults.standard.string(forKey: key) ?? "quiet" }
}

/// A trailer on the server's own disk: where to play it from, where the film part begins (after
/// any rating card), and where the picture sits inside the frame (many trailers carry black bars).
struct TitleTrailer: Equatable {
    let url: URL
    var start: Double = 0
    var crop: [Double] = []         // left, top, width, height, as shares of the frame
    var width: Double = 1920
    var height: Double = 1080
    var duration: Double = 0

    /// How big the whole frame must be, and how far it must move, for the picture inside it to
    /// cover a box of this size.
    func cover(_ box: CGSize) -> (size: CGSize, shift: CGSize) {
        let w = width > 0 ? width : 1920
        let h = height > 0 ? height : 1080
        var c = crop.count == 4 ? crop : [0, 0, 1, 1]
        if c[2] < 0.4 || c[3] < 0.4 { c = [0, 0, 1, 1] }       // a reading that can't be right
        let k = max(Double(box.width) / (w * c[2]), Double(box.height) / (h * c[3]))
        let size = CGSize(width: w * k, height: h * k)
        let shift = CGSize(width: (0.5 - (c[0] + c[2] / 2)) * w * k,
                           height: (0.5 - (c[1] + c[3] / 2)) * h * k)
        return (size, shift)
    }
}

// ─── What is on stage ────────────────────────────────────────────────────────
@MainActor
final class TvStageModel: ObservableObject {
    /// The card the remote is resting on (nil = the hero has the stage).
    @Published private(set) var card: Item?
    /// The card's own page data, fetched when the card came without a story (Continue Watching).
    @Published private(set) var more: Item?
    private var settle: Task<Void, Never>?

    func rest(on it: Item, store: TvStore) {
        settle?.cancel()
        guard card?.id != it.id else { return }
        settle = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 240_000_000)      // passing over a card changes nothing
            guard !Task.isCancelled, let self else { return }
            withAnimation(.easeInOut(duration: 0.4)) { self.more = nil; self.card = it }
            let set = it.isUniverse == true || it.isCollection == true
            let sort = it.isUniverse == true ? "universe" : (it.isCollection == true ? "collection" : "item")
            Task { [weak self] in
                try? await Task.sleep(nanoseconds: 350_000_000)
                guard self?.card?.id == it.id else { return }        // moved on already
                await store.warmTheme(sort, set ? it.id : (it.showRk ?? it.id))
            }
            guard !set, it.missing != true, (it.summary ?? "").isEmpty || (it.art ?? "").isEmpty || it.tmdb == nil else { return }
            let full = await store.item(it.showRk ?? it.id)
            guard !Task.isCancelled, let full, self.card?.id == it.id else { return }
            withAnimation(.easeInOut(duration: 0.3)) { self.more = full }
        }
    }

    func clear() {
        settle?.cancel()
        guard card != nil else { return }
        withAnimation(.easeInOut(duration: 0.4)) { more = nil; card = nil }
    }
}

extension Item {
    /// A universe card, as something the stage can show.
    static func of(_ u: UniverseCard) -> Item? {
        var d: [String: Any] = ["id": u.id, "title": u.name ?? "", "isUniverse": true]
        if let a = u.art { d["art"] = a }
        if let l = u.logo { d["logo"] = l }
        if let c = u.count { d["count"] = c }
        if let a = u.accent { d["accent"] = a }
        guard let j = try? JSONSerialization.data(withJSONObject: d) else { return nil }
        return try? JSONDecoder().decode(Item.self, from: j)
    }
}

// ─── The trailer behind the words ────────────────────────────────────────────
@MainActor
final class StageTrailer: ObservableObject {
    @Published private(set) var player: AVPlayer?
    @Published private(set) var facts: TitleTrailer?
    @Published private(set) var showing = false          // the picture is moving and on screen
    private(set) var runs = 0                            // how many times it has started here

    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var statusObserver: NSKeyValueObservation?
    private var fade: Task<Void, Never>?
    private var closing: Task<Void, Never>?

    func open(_ t: TitleTrailer, sound: Bool) {
        stop()
        runs += 1
        // mixes with whatever else is playing: a trailer nobody asked for must not stop their music
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback, options: [.mixWithOthers])
        let item = AVPlayerItem(url: t.url)
        let p = AVPlayer(playerItem: item)
        p.isMuted = !sound
        p.volume = 0
        p.preventsDisplaySleepDuringVideoPlayback = false    // the screen saver still comes on
        facts = t
        player = p
        timeObserver = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.2, preferredTimescale: 600), queue: .main) { [weak self] now in
            let s = now.seconds
            MainActor.assumeIsolated { self?.tick(s) }
        }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.finish() }
        }
        statusObserver = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            guard it.status == .failed else { return }
            Task { @MainActor in self?.stop() }
        }
        if t.start > 0.3 {
            p.seek(to: CMTime(seconds: t.start, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: CMTime(seconds: 0.5, preferredTimescale: 600))
        }
        p.play()
    }

    private func tick(_ now: Double) {
        guard now.isFinite, let t = facts, closing == nil else { return }
        if !showing, now > t.start + 0.15 {
            showing = true
            rise()
        }
        // the last seconds are cards and links, never the film
        if t.duration > 20, now > t.duration - 3.2 { finish() }
    }

    private func rise() {
        fade?.cancel()
        fade = Task { [weak self] in
            for i in 1...14 {
                try? await Task.sleep(nanoseconds: 60_000_000)
                guard !Task.isCancelled else { return }
                self?.player?.volume = Float(i) / 14
            }
        }
    }

    /// The trailer has played: the artwork comes back, then the player goes away.
    private func finish() {
        guard closing == nil, player != nil else { return }
        fade?.cancel()
        showing = false
        closing = Task { [weak self] in
            for i in 1...10 {
                try? await Task.sleep(nanoseconds: 90_000_000)
                guard !Task.isCancelled else { return }
                self?.player?.volume = max(0, 1 - Float(i) / 10)
            }
            self?.stop()
        }
    }

    func setSound(_ on: Bool) { player?.isMuted = !on }

    func stop() {
        fade?.cancel(); fade = nil
        closing?.cancel(); closing = nil
        statusObserver?.invalidate(); statusObserver = nil
        if let o = endObserver { NotificationCenter.default.removeObserver(o) }
        endObserver = nil
        if let p = player {
            if let o = timeObserver { p.removeTimeObserver(o) }
            p.pause()
            p.replaceCurrentItem(with: nil)
        }
        timeObserver = nil
        if showing { showing = false }
        if player != nil { player = nil }
        if facts != nil { facts = nil }
    }
}

/// The moving picture, sized so its black bars fall outside the box.
struct StageTrailerPicture: View {
    @ObservedObject var trailer: StageTrailer
    let box: CGSize
    var body: some View {
        ZStack {
            if let p = trailer.player, let t = trailer.facts {
                let c = t.cover(box)
                StageSurface(player: p)
                    .frame(width: c.size.width, height: c.size.height)
                    .offset(c.shift)
            }
        }
        .frame(width: box.width, height: box.height)
        .clipped()
        .opacity(trailer.showing ? 1 : 0)
        .animation(.easeInOut(duration: 0.9), value: trailer.showing)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct StageSurface: UIViewRepresentable {
    let player: AVPlayer
    func makeUIView(context: Context) -> PlayerLayerView {
        let v = PlayerLayerView()
        v.backgroundColor = .clear
        v.isUserInteractionEnabled = false
        v.playerLayer.videoGravity = .resizeAspectFill
        v.playerLayer.player = player
        return v
    }
    func updateUIView(_ v: PlayerLayerView, context: Context) {
        if v.playerLayer.player !== player { v.playerLayer.player = player }
    }
}

/// Small and only while a trailer plays: whether it has sound, and the button that changes it.
struct StageSoundHint: View {
    @ObservedObject var trailer: StageTrailer
    @AppStorage(TvTrailers.key) private var choice = "quiet"
    var sound: Bool? = nil          // for a trailer the viewer asked for; nil = their usual choice
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: sound ?? (choice == "sound") ? "speaker.wave.2.fill" : "speaker.slash.fill")
            Image(systemName: "playpause.fill").foregroundStyle(MX.fog500)
        }
        .font(.system(size: 20, weight: .bold))
        .foregroundStyle(MX.fog)
        .padding(.horizontal, 20).frame(height: 44)
        .background(Capsule().fill(MX.stage.opacity(0.5)))
        .opacity(trailer.showing ? 1 : 0)
        .animation(.easeInOut(duration: 0.5), value: trailer.showing)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Runs a page's trailer: waits for the viewer to settle, asks the server for it, plays it once,
/// and stops the moment anything else needs the screen. `title` is nil whenever nothing should play.
/// This is for Home and the library pages: rest on a title for about five seconds and its trailer
/// plays. A title's own page never starts one by itself (its Trailer button does; see TvDetail).
struct StageTrailerRunner: ViewModifier {
    let title: Item?
    let trailer: StageTrailer
    var after: Double = 5
    @EnvironmentObject private var store: TvStore
    @EnvironmentObject private var nav: TvNavModel
    @EnvironmentObject private var panel: TvPanelModel
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(TvTrailers.key) private var choice = "quiet"

    private var name: String {
        guard let it = title, let tmdb = it.tmdb else { return "" }
        return "\(it.isShow ? "tv" : "movie")|\(tmdb)"
    }

    private var key: String {
        guard let it = title, it.tmdb != nil, it.isUniverse != true, it.isCollection != true,
              choice != "off", scenePhase == .active,
              nav.playing == nil, nav.trailer == nil, panel.sheet == nil,
              !TvDebug.demo || TvDebug.sceneIs("stage") else { return "" }
        return name
    }

    func body(content: Content) -> some View {
        content
            .task(id: key) {
                trailer.stop()
                guard !key.isEmpty, let it = title, let tmdb = it.tmdb else { return }
                let began = Date()
                try? await Task.sleep(nanoseconds: 600_000_000)
                guard !Task.isCancelled, let t = await store.titleTrailer(tmdb, show: it.isShow), !Task.isCancelled else { return }
                let left = after - Date().timeIntervalSince(began)
                if left > 0 { try? await Task.sleep(nanoseconds: UInt64(left * 1_000_000_000)) }
                guard !Task.isCancelled else { return }
                trailer.open(t, sound: choice == "sound")
            }
            .onChange(of: choice) { _, c in trailer.setSound(c == "sound") }
            .onDisappear { trailer.stop() }
    }
}

// ─── The stage's picture ─────────────────────────────────────────────────────
struct TvStageBackdrop: View {
    @ObservedObject var stage: TvStageModel
    @ObservedObject var trailer: StageTrailer
    let hero: Item?
    let heroResting: Bool           // the remote is on the hero's own buttons
    let browsing: Bool              // …or down in the rows
    let active: Bool                // this page is the one on screen
    @EnvironmentObject var store: TvStore

    private var it: Item? { stage.card ?? hero }
    /// The hero fills the screen. A card's picture is a little smaller and sits top right, so
    /// that most of it stays in view above the rows.
    private var box: CGSize { browsing ? CGSize(width: 1620, height: 911) : CGSize(width: MX.screenW, height: MX.screenH) }

    private var plays: Item? {
        guard active, let base = it, stage.card != nil || heroResting else { return nil }
        if base.tmdb != nil { return base }
        return stage.card != nil ? stage.more : nil
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            MXStage(tint: tint, anchor: UnitPoint(x: 0.72, y: 0.05))
                .animation(.easeInOut(duration: 0.8), value: it?.id)
            ZStack {
                if let it { picture(it).id(it.id).transition(.opacity) }
                StageTrailerPicture(trailer: trailer, box: box)
            }
            .frame(width: box.width, height: box.height)
            .clipped()
            .mask(LinearGradient(stops: [.init(color: .black.opacity(browsing ? 0 : 1), location: 0),
                                         .init(color: .black.opacity(browsing ? 0.5 : 1), location: 0.2),
                                         .init(color: .black, location: 0.46),
                                         .init(color: .black, location: 1)],
                                 startPoint: .leading, endPoint: .trailing))
            // the picture melts into the page toward the bottom, so no edge shows behind the rows
            .mask(LinearGradient(stops: [.init(color: .black, location: 0),
                                         .init(color: .black, location: browsing ? 0.5 : 0.44),
                                         .init(color: .black.opacity(0.16), location: 0.74),
                                         .init(color: .black.opacity(0), location: browsing ? 0.92 : 1)],
                                 startPoint: .top, endPoint: .bottom))

            // a dark backing under the words; it eases off while the trailer plays
            LinearGradient(stops: [.init(color: MX.stage.opacity(0.97), location: 0),
                                   .init(color: MX.stage.opacity(0.82), location: 0.34),
                                   .init(color: MX.stage.opacity(0), location: 0.7)],
                           startPoint: .leading, endPoint: .trailing)
                .opacity(trailer.showing ? 0.7 : 1)
                .animation(.easeInOut(duration: 0.9), value: trailer.showing)
            LinearGradient(colors: [MX.stage.opacity(0.6), MX.stage.opacity(0)], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.2))
        }
        .frame(width: MX.screenW, height: MX.screenH, alignment: .topTrailing)
        .clipped()
        .allowsHitTesting(false)
        .modifier(StageTrailerRunner(title: plays, trailer: trailer))
    }

    private var tint: Color {
        Color(cssHex: stage.more?.accent ?? it?.accent)?.opacity(0.42) ?? Color(hex: 0x1c1638)
    }

    private func picture(_ it: Item) -> some View {
        let full = stage.card == nil ? it : (stage.more ?? it)
        // the card-sized artwork is usually in memory already, so something is there at once
        return RemoteImage(url: store.imageURL(full.art) ?? store.img(full.showRk ?? full.id, "art"), maxPixel: stage.card == nil ? 3840 : 2560) {
            RemoteImage(url: store.cardArtURL(it), maxPixel: 1000) { Color.clear }
        }
        .frame(width: box.width, height: box.height)
        .clipped()
    }
}

// ─── The stage's words ───────────────────────────────────────────────────────
struct TvStageWords<Meta: View>: View {
    @ObservedObject var stage: TvStageModel
    @ObservedObject var trailer: StageTrailer
    let hero: Item?
    let blurb: (Item) -> String
    @ViewBuilder var meta: (Item) -> Meta
    @EnvironmentObject var store: TvStore

    static var height: CGFloat { 378 }          // logo 170 + 22 + facts 32 + 22 + story 132

    var body: some View {
        ZStack(alignment: .topLeading) {
            if let it = stage.card ?? hero {
                let full = stage.card == nil ? it : (stage.more ?? it)
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 22) {
                        MXLogo(url: store.logoURL(full, hero: true), title: it.show ?? it.name, width: 560, height: 170,
                               font: MX.display(64, .heavy), maxPixel: 1400)
                        meta(full)
                    }
                    .offset(y: trailer.showing ? 154 : 0)       // down to where the story was
                    Text(blurb(full))
                        .font(MX.body(27, .medium)).lineSpacing(7)
                        .foregroundStyle(Color(hex: 0xd2cee0))
                        .lineLimit(3)
                        .frame(width: 760, height: 132, alignment: .topLeading)
                        .opacity(trailer.showing ? 0 : 1)
                }
                .animation(.easeInOut(duration: 0.8), value: trailer.showing)
                .id(it.id)
                .transition(.opacity)
            }
            if TvDebug.demo {
                // what the remote-control test reads to know what is on stage
                Text("title=\((stage.card ?? hero)?.name.replacingOccurrences(of: " ", with: "_") ?? "-") card=\(stage.card == nil ? 0 : 1) trailer=\(trailer.showing ? 1 : 0)")
                    .font(.system(size: 6)).foregroundStyle(.clear)
                    .accessibilityIdentifier("stage-state").allowsHitTesting(false)
            }
        }
        .frame(width: MX.screenW - MX.inset, height: Self.height, alignment: .topLeading)
    }
}
#endif
