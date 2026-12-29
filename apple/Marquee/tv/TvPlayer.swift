#if os(tvOS)
import SwiftUI
import AVKit
import AVFoundation
import UIKit
import ImageIO

// ─── Player ──────────────────────────────────────────────────────────────────
// Marquee's own controls over the video. How the remote works:
//   • Select           play / pause (or the highlighted prompt: Skip Intro, the next episode)
//   • Left / Right     move along the timeline with a preview picture; it jumps when you stop
//   • Down             Audio & Subtitles · Episodes · Settings
//   • Play/Pause       always play / pause
//   • Back             hide the controls; again (or while paused) leave the player
// One thing holds focus while you watch (the timeline), so the remote can never get lost.
struct TvPlayerScreen: View {
    let id: String
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @Environment(\.dismiss) private var dismiss

    @StateObject private var engine = PlayerEngine()
    @StateObject private var panel = TvPanelModel()

    @State private var chrome = false
    @State private var scrub: Double?              // where the timeline has been moved to, not yet jumped to
    @State private var streak = 0                  // quick presses in a row make bigger steps
    @State private var lastMove = Date.distantPast
    @State private var activity = 0                // bumps on every press; restarts the hide timer
    @State private var nextDismissed = false
    @AppStorage("tvFilterLevel") private var filterLvl = ""
    @AppStorage("tvQuality") private var quality = ""
    @AppStorage("tvSpeed") private var speed = 1.0
    @FocusState private var focus: Field?
    enum Field: Hashable { case timeline, audio, episodes, settings }

    private let barW = MX.fullW - 2 * MX.inset

    var body: some View {
        ZStack {
            Color.black
            if let p = engine.player { PlayerSurface(player: p) }
            if !engine.ready { loading }
            captions
            shade.opacity(showChrome ? 1 : 0)
            header.opacity(showChrome ? 1 : 0)
            preview
            prompt
            bottom
            if engine.stillWatching { stillWatching }
            if TvDebug.demo {
                // what the remote-control test reads to know what the player is doing
                Text(debugState).font(.system(size: 6)).foregroundStyle(.clear)
                    .accessibilityIdentifier("player-state").allowsHitTesting(false)
            }
            if let s = panel.sheet {
                TvPanelOverlay(sheet: s).transition(.opacity).zIndex(100)
            }
        }
        .frame(width: MX.fullW, height: MX.fullH)
        .ignoresSafeArea()
        .animation(.easeOut(duration: 0.22), value: showChrome)
        .environmentObject(panel)
        .defaultFocus($focus, .timeline)
        .onPlayPauseCommand { touch(); engine.toggle(); chrome = true }
        .onExitCommand(perform: back)
        .task {
            await engine.start(target: nav.playing ?? PlayTarget(id: id), store: store, speed: speed)
            focus = .timeline
            if TvDebug.demo {
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                debugScene()
            }
        }
        .task(id: scrub) {
            // the timeline jumps a moment after the remote stops moving it
            guard scrub != nil, !TvDebug.frozen else { return }
            try? await Task.sleep(nanoseconds: 900_000_000)
            if !Task.isCancelled { await commitScrub() }
        }
        .task(id: "\(activity)|\(chrome)|\(engine.paused)") {
            // the controls leave by themselves while the picture is playing
            guard chrome, !engine.paused, !TvDebug.frozen else { return }
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if !Task.isCancelled, scrub == nil, panel.sheet == nil { chrome = false }
        }
        .onChange(of: showChrome) { _, on in if !on { focus = .timeline } }
        .onChange(of: engine.currentId) { _, _ in nextDismissed = false; scrub = nil }
        .onChange(of: engine.time) { _, t in
            if showNext, t >= autoNextAt { Task { await engine.advance(auto: true) } }
        }
        .onChange(of: engine.ended) { _, e in if e { dismiss() } }
        .onDisappear { engine.teardown() }
    }

    // ── State ───────────────────────────────────────────────────────────────
    private var showChrome: Bool { chrome || engine.paused || scrub != nil }
    private var isEpisode: Bool { !(engine.info?.show ?? "").isEmpty }
    private var canScrub: Bool { engine.ready && !engine.live && engine.duration > 0 }

    private var showSkipIntro: Bool {
        guard engine.ready, !engine.live, scrub == nil, let m = engine.info?.markers?.intro else { return false }
        return engine.time >= m.start && engine.time < m.end - 1
    }
    /// When the next episode is offered: at the credits, or the last 15 seconds without them.
    private var nextAt: Double {
        let d = engine.duration
        if let c = engine.info?.markers?.credits, c.start > d * 0.5, c.start < d { return c.start }
        return max(d - 15, 0)
    }
    private var autoNextAt: Double { min(nextAt + 10, max(engine.duration - 0.5, 0)) }
    private var showNext: Bool {
        engine.ready && !engine.live && engine.next != nil && !nextDismissed && !engine.stillWatching
            && scrub == nil && engine.duration > 60 && engine.time >= nextAt
    }

    private func touch() {
        activity += 1
        engine.userActive()
    }

    // ── The remote ──────────────────────────────────────────────────────────
    private func select() {
        touch()
        if engine.stillWatching { engine.keepWatching(); return }
        if scrub != nil { Task { await commitScrub() }; return }
        if showSkipIntro, let end = engine.info?.markers?.intro?.end { Task { await engine.seek(end) }; return }
        if showNext { Task { await engine.advance(auto: false) }; return }
        engine.toggle()
        chrome = true
    }

    private func move(_ d: MoveCommandDirection) {
        touch()
        if d == .down {
            // Down always lands on the first control, not whichever one sits nearest
            if showChrome { DispatchQueue.main.async { focus = .audio } } else { chrome = true }
            return
        }
        guard d == .left || d == .right else { chrome = true; return }
        guard canScrub else { return }
        let now = Date()
        streak = now.timeIntervalSince(lastMove) < 0.7 ? streak + 1 : 0
        lastMove = now
        let step: Double = streak < 3 ? 10 : (streak < 8 ? 30 : (streak < 16 ? 60 : 180))
        let base = scrub ?? engine.time
        let to = base + (d == .right ? step : -step)
        scrub = min(max(to, 0), max(engine.duration - 2, 0))
        chrome = true
    }

    private func commitScrub() async {
        guard let s = scrub else { return }
        await engine.seek(s)
        if scrub == s { scrub = nil }
        activity += 1
    }

    private var debugState: String {
        let f = focus.map { "\($0)" } ?? "none"
        let s = scrub.map { String(Int($0)) } ?? "-"
        return "state=\(engine.paused ? "paused" : "playing") ready=\(engine.ready ? 1 : 0) time=\(Int(engine.time)) dur=\(Int(engine.duration)) scrub=\(s) chrome=\(showChrome ? 1 : 0) skip=\(showSkipIntro ? 1 : 0) next=\(showNext ? 1 : 0) id=\(engine.currentId) panel=\(panel.sheet != nil ? 1 : 0) focus=\(f)"
    }

    private func back() {
        if panel.sheet != nil { panel.dismiss(); return }
        if engine.stillWatching { dismiss(); return }
        if scrub != nil { scrub = nil; return }
        if showNext { nextDismissed = true; return }
        if showChrome && !engine.paused { chrome = false; return }
        dismiss()
    }

    // ── Layers ──────────────────────────────────────────────────────────────
    private var loading: some View {
        ZStack {
            if let a = engine.art {
                RemoteImage(url: a, maxPixel: 3840) { Color.black }
                    .frame(width: MX.fullW, height: MX.fullH).clipped()
                    .opacity(0.45)
            }
            VStack(spacing: 22) {
                if engine.failed {
                    Text(engine.blocked ? "This title isn't available on this profile" : "This title couldn't start")
                        .font(MX.display(40, .bold)).foregroundStyle(MX.fog)
                    Text(engine.blocked ? "Press Back to return." : "Press Back, then try again in a moment.")
                        .font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                } else {
                    ProgressView().tint(.white).scaleEffect(1.6)
                    if !engine.title.isEmpty {
                        Text(engine.title).font(MX.display(34, .bold)).foregroundStyle(MX.fog).padding(.top, 8)
                    }
                }
            }
        }
    }

    private var shade: some View {
        LinearGradient(stops: [.init(color: .black.opacity(0.92), location: 0),
                               .init(color: .black.opacity(0.3), location: 0.34),
                               .init(color: .black.opacity(0), location: 0.58),
                               .init(color: .black.opacity(0.55), location: 1)],
                       startPoint: .bottom, endPoint: .top)
            .allowsHitTesting(false)
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 6) {
                if let e = engine.eyebrow { Text(e).font(MX.body(22, .bold)).foregroundStyle(MX.brandSoft).lineLimit(1) }
                Text(engine.title).font(MX.display(44, .heavy)).foregroundStyle(MX.fog).lineLimit(1)
            }
            Spacer(minLength: 40)
            HStack(spacing: 10) {
                ForEach(badges, id: \.self) { b in MXBadge(text: b, fg: MX.fog, bg: Color.white.opacity(0.16)) }
            }
            .padding(.top, 8)
        }
        .padding(.horizontal, MX.inset)
        .padding(.top, 60)
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var badges: [String] {
        if engine.live { return ["LIVE"] }
        var b: [String] = []
        if quality.isEmpty {
            b.append("AUTO")
        } else {
            let q: String = engine.info?.qualities?.first(where: { $0.id == quality })?.label ?? (quality + "p")
            b.append(q.uppercased())
        }
        if let a = engine.info?.audio?.first(where: { $0.index == engine.audioIdx })?.label, !a.isEmpty { b.append(a.uppercased()) }
        if engine.filtering { b.append("FAMILY FILTER") }
        if speed != 1 { b.append(speedName(speed)) }
        return b
    }

    @ViewBuilder private var captions: some View {
        if let c = engine.cue, !c.isEmpty {
            Text(c)
                .font(MX.body(42, .bold))
                .foregroundStyle(.white)
                .multilineTextAlignment(.center)
                .lineLimit(4)
                .shadow(color: .black, radius: 2).shadow(color: .black.opacity(0.9), radius: 8, y: 2)
                .frame(maxWidth: 1400)
                .padding(.bottom, showChrome ? 250 : 84)
                .frame(maxHeight: .infinity, alignment: .bottom)
                .allowsHitTesting(false)
        }
    }

    /// The picture (or just the time) that rides above the timeline while you move along it.
    @ViewBuilder private var preview: some View {
        if let s = scrub, engine.duration > 0 {
            let x = min(max(MX.inset + barW * CGFloat(s / engine.duration), MX.inset + 120), MX.fullW - MX.inset - 120)
            VStack(spacing: 10) {
                if let img = engine.thumb(at: s) {
                    Image(uiImage: img).resizable().aspectRatio(contentMode: .fill)
                        .frame(width: 240, height: 135)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.white, lineWidth: 3) }
                        .shadow(color: .black.opacity(0.7), radius: 20, y: 10)
                }
                Text(clock(s))
                    .font(MX.body(22, .heavy)).monospacedDigit()
                    .foregroundStyle(MX.stage)
                    .padding(.horizontal, 14).frame(height: MX.badgeH)
                    .background(Capsule().fill(Color.white))
            }
            .position(x: x, y: engine.thumb(at: s) == nil ? MX.fullH - 227 : MX.fullH - 300)
            .allowsHitTesting(false)
        }
    }

    /// The one thing Select will do right now, drawn as the focused button it stands for.
    @ViewBuilder private var prompt: some View {
        let lit = focus == .timeline || focus == nil
        Group {
            if showSkipIntro {
                MXActionLabel(title: "Skip Intro", primary: true, focused: lit)
            } else if showNext, let n = engine.next {
                nextCard(n, countdown: max(1, Int((autoNextAt - engine.time).rounded(.up))), lit: lit)
            }
        }
        .padding(.trailing, MX.inset)
        .padding(.bottom, 330)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
        .allowsHitTesting(false)
    }

    private func nextCard(_ n: NextEp, countdown: Int?, lit: Bool) -> some View {
        var label = "UP NEXT"
        if let countdown { label = "NEXT EPISODE IN \(countdown)" }
        else if let sub = n.sub, !sub.isEmpty { label = "UP NEXT · " + sub.uppercased() }
        let on = countdown != nil && lit
        return HStack(spacing: 16) {
            RemoteImage(url: store.imageURL(n.still) ?? store.imageURL(n.art), maxPixel: 500) { MX.ink }
                .frame(width: countdown == nil ? 128 : 150, height: countdown == nil ? 72 : 84)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                Text(label)
                    .font(MX.body(17, .heavy)).tracking(1).foregroundStyle(MX.brandSoft).lineLimit(1)
                Text(n.episodeTitle ?? n.title ?? "").font(MX.body(23, .bold)).foregroundStyle(MX.fog).lineLimit(1)
            }
            .frame(width: countdown == nil ? 280 : 380, alignment: .leading)
        }
        .padding(.leading, 10).padding(.trailing, 22).padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color(hex: 0x14131c).opacity(0.86)))
        .overlay {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(Color.white, lineWidth: 4).padding(-4)
                .opacity(on ? 1 : 0)
        }
        .scaleEffect(on ? 1.04 : 1)
    }

    // ── Timeline and the row under it ───────────────────────────────────────
    private var bottom: some View {
        VStack(spacing: 22) {
            FocusButton(select: select) { f in timeline(focused: f) }
                .focused($focus, equals: .timeline)
                .onMoveCommand(perform: move)

            ZStack {
                if showChrome {
                    HStack(alignment: .center) {
                        timeReadout
                        Spacer(minLength: 20)
                        if !showNext, !engine.live, let n = engine.next { nextCard(n, countdown: nil, lit: false) }
                    }
                    if !engine.live { controlRow }
                }
            }
            .frame(width: barW, height: 104)
        }
        .padding(.bottom, 44)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        .disabled(panel.sheet != nil)
    }

    private func timeline(focused: Bool) -> some View {
        let d = max(engine.duration, 1)
        let played = CGFloat(min(max((scrub ?? engine.time) / d, 0), 1))
        return ZStack(alignment: .leading) {
            Capsule().fill(Color.white.opacity(0.26)).frame(width: barW, height: 10)
            Capsule().fill(MX.brand).frame(width: max(10, barW * played), height: 10)
            if let m = engine.info?.markers?.intro, m.end > m.start, engine.duration > 0 {
                // the intro, marked on the line
                Capsule().fill(Color.white.opacity(0.75))
                    .frame(width: max(8, barW * CGFloat((m.end - m.start) / d)), height: 10)
                    .offset(x: barW * CGFloat(m.start / d))
            }
            Circle().fill(Color.white)
                .frame(width: focused ? 30 : 20, height: focused ? 30 : 20)
                .shadow(color: .black.opacity(0.6), radius: 7, y: 3)
                .offset(x: barW * played - (focused ? 15 : 10))
        }
        .frame(width: barW, height: 34, alignment: .leading)
        .opacity(showChrome && !engine.live ? 1 : 0.002)
        .animation(.easeOut(duration: 0.15), value: focused)
    }

    private var timeReadout: some View {
        HStack(spacing: 16) {
            Image(systemName: engine.paused ? "pause.fill" : "play.fill")
                .font(.system(size: 22, weight: .bold)).foregroundStyle(MX.fog).frame(width: 26)
            if engine.live {
                Text("Live").font(MX.body(26, .bold)).foregroundStyle(MX.fog)
            } else {
                Text(clock(scrub ?? engine.time)).font(MX.body(26, .bold)).monospacedDigit().foregroundStyle(MX.fog)
                Text(clock(max(engine.duration - (scrub ?? engine.time), 0)) + " left")
                    .font(MX.body(24, .semibold)).monospacedDigit().foregroundStyle(MX.fog500)
            }
        }
    }

    private var controlRow: some View {
        HStack(spacing: 12) {
            FocusButton(select: openAudio, onFocus: touch) { f in
                MXDropdownLabel(value: "Audio & Subtitles", focused: f, chevron: false)
            }
            .focused($focus, equals: .audio)
            if isEpisode && !engine.episodes.isEmpty {
                FocusButton(select: openEpisodes, onFocus: touch) { f in
                    MXDropdownLabel(value: "Episodes", focused: f, chevron: false)
                }
                .focused($focus, equals: .episodes)
            }
            FocusButton(select: openSettings, onFocus: touch) { f in
                MXDropdownLabel(value: "Settings", focused: f)
            }
            .focused($focus, equals: .settings)
        }
        .focusSection()
    }

    private var stillWatching: some View {
        ZStack {
            Color.black.opacity(0.72)
            VStack(spacing: 18) {
                Text("Still watching?").font(MX.display(48, .heavy)).foregroundStyle(MX.fog)
                Text("Press Select to keep watching, or Back to stop.")
                    .font(MX.body(26, .medium)).foregroundStyle(MX.fog400)
            }
        }
        .allowsHitTesting(false)
    }

    // ── Menus (all open the same side panel) ────────────────────────────────
    private func openAudio() {
        touch()
        var o: [MXOption] = []
        for a in engine.info?.audio ?? [] {
            o.append(MXOption(id: "a:\(a.index)", title: a.label ?? "Track \(a.index + 1)", section: "Audio"))
        }
        o.append(MXOption(id: "s:off", title: "Off", section: "Subtitles"))
        for s in engine.info?.subs ?? [] {
            o.append(MXOption(id: "s:\(s.index)", title: s.label ?? (s.lang ?? "Track \(s.index + 1)").uppercased(), section: "Subtitles"))
        }
        let sub = engine.subIdx.map { "s:\($0)" } ?? "s:off"
        panel.present("Audio & Subtitles", options: o, checked: ["a:\(engine.audioIdx)", sub],
                      onClose: { focus = .audio; touch() }) { pick in
            let v = String(pick.dropFirst(2))
            if pick.hasPrefix("a:"), let i = Int(v) { Task { await engine.setAudio(i) } }
            if pick.hasPrefix("s:") { Task { await engine.setSubtitle(Int(v)) } }
        }
    }

    private func openEpisodes() {
        touch()
        let eps = engine.episodes
        let o = eps.map { e -> MXOption in
            var detail: [String] = []
            if let d = e.duration, d > 0 { detail.append("\(max(1, Int((d / 60000).rounded()))) min") }
            if e.isWatched { detail.append("Watched") }
            return MXOption(id: e.id, title: "\(e.episode ?? 0). \(e.title ?? "")", detail: detail.isEmpty ? nil : detail.joined(separator: " · "))
        }
        let s = eps.first?.season ?? 0
        panel.present(s == 0 ? "Specials" : "Season \(s)", options: o, selected: engine.currentId,
                      onClose: { focus = .episodes; touch() }) { pick in
            guard pick != engine.currentId else { return }
            Task { await engine.play(pick) }
        }
    }

    private static let speeds: [Double] = [0.75, 1, 1.25, 1.5]
    private func speedName(_ r: Double) -> String { r == 1 ? "Normal" : (String(format: "%g", r) + "x") }

    private func openSettings() {
        touch()
        var o: [MXOption] = [MXOption(id: "q:", title: "Auto", detail: "Adjusts to your connection", section: "Quality")]
        for q in engine.info?.qualities ?? [] {
            o.append(MXOption(id: "q:" + q.id, title: q.label ?? (q.id + "p"), section: "Quality"))
        }
        for l in TvFilter.levels {
            o.append(MXOption(id: "f:" + l.id, title: l.title, detail: l.detail, section: "Family Filter"))
        }
        for r in TvPlayerScreen.speeds {
            o.append(MXOption(id: "r:\(r)", title: speedName(r), section: "Speed"))
        }
        panel.present("Settings", options: o, checked: ["q:" + quality, "f:" + filterLvl, "r:\(speed)"],
                      onClose: { focus = .settings; touch() }) { pick in
            let v = String(pick.dropFirst(2))
            if pick.hasPrefix("q:") { quality = v; Task { await engine.reloadStream() } }
            if pick.hasPrefix("f:") { filterLvl = v; Task { await engine.reloadFilter() } }
            if pick.hasPrefix("r:"), let r = Double(v) { speed = r; engine.setSpeed(r) }
        }
    }

    // ── Helpers ─────────────────────────────────────────────────────────────
    private func clock(_ t: Double) -> String {
        let s = Int(max(t, 0).rounded(.down))
        let h = s / 3600, m = (s % 3600) / 60, sec = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, sec) : String(format: "%d:%02d", m, sec)
    }

    /// Simulator build check: put the player into the state a screenshot is wanted of.
    private func debugScene() {
        guard TvDebug.demo else { return }
        switch TvDebug.scene.split(separator: ":").first.map(String.init) ?? "" {
        case "player":
            engine.debugHold(at: 197); chrome = true; scrub = 262
        case "playerskip":
            engine.debugHold(at: 24, paused: false)
            Task { await engine.setSubtitle(0) }
        case "playernext":
            engine.debugHold(at: 546, paused: false)
        case "playeraudio":
            engine.debugHold(at: 197); chrome = true; openAudio()
        case "playersettings":
            engine.debugHold(at: 197); chrome = true; openSettings()
        case "playerepisodes":
            engine.debugHold(at: 197); chrome = true; openEpisodes()
        default: break
        }
    }
}

// ─── The video itself ────────────────────────────────────────────────────────
final class PlayerLayerView: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
    var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
}

struct PlayerSurface: UIViewRepresentable {
    let player: AVPlayer
    func makeUIView(context: Context) -> PlayerLayerView {
        let v = PlayerLayerView()
        v.backgroundColor = .black
        v.isUserInteractionEnabled = false
        v.playerLayer.videoGravity = .resizeAspect
        v.playerLayer.player = player
        return v
    }
    func updateUIView(_ v: PlayerLayerView, context: Context) {
        if v.playerLayer.player !== player { v.playerLayer.player = player }
    }
}

// ─── Subtitles ───────────────────────────────────────────────────────────────
// The server hands subtitles over as WebVTT text; the player draws them itself.
enum TvVTT {
    struct Cue { let start: Double; let end: Double; let text: String }

    static func parse(_ raw: String) -> [Cue] {
        var out: [Cue] = []
        let lines = raw.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var i = 0
        while i < lines.count {
            let line = lines[i]
            guard let arrow = line.range(of: "-->") else { i += 1; continue }
            let a = stamp(String(line[..<arrow.lowerBound]))
            let rest = line[arrow.upperBound...].trimmingCharacters(in: .whitespaces)
            let b = stamp(String(rest.split(separator: " ").first ?? ""))
            var text: [String] = []
            i += 1
            while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).isEmpty {
                text.append(lines[i]); i += 1
            }
            guard let a, let b, b > a, !text.isEmpty else { continue }
            var t = text.joined(separator: "\n")
            t = t.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
            t = t.replacingOccurrences(of: "\\{\\\\[^}]*\\}", with: "", options: .regularExpression)
            t = t.replacingOccurrences(of: "&amp;", with: "&").replacingOccurrences(of: "&lt;", with: "<")
                .replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&nbsp;", with: " ")
            t = t.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { out.append(Cue(start: a, end: b, text: t)) }
        }
        return out.sorted { $0.start < $1.start }
    }

    private static func stamp(_ raw: String) -> Double? {
        let parts = raw.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".").split(separator: ":")
        guard parts.count >= 2, parts.count <= 3 else { return nil }
        var v = 0.0
        for p in parts {
            guard let n = Double(p) else { return nil }
            v = v * 60 + n
        }
        return v
    }
}

/// The scrubber's preview pictures arrive as one tall image. It is decoded once, off the main
/// thread, and each preview is cut out of it.
enum TvSprite {
    static func decode(_ data: Data) async -> CGImage? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let opts = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
        return CGImageSourceCreateImageAtIndex(src, 0, opts)
    }
}

// ─── Engine ──────────────────────────────────────────────────────────────────
@MainActor
final class PlayerEngine: ObservableObject {
    @Published var player: AVPlayer?
    @Published var ready = false
    @Published var failed = false
    @Published var blocked = false             // it failed because this profile may not play the title
    @Published var ended = false
    @Published var paused = false
    @Published var time: Double = 0
    @Published var duration: Double = 0
    @Published var info: PlayInfo?
    @Published var title = ""
    @Published var eyebrow: String?
    @Published var art: URL?
    @Published var next: NextEp?
    @Published var cue: String?
    @Published var audioIdx = 0
    @Published var subIdx: Int?
    @Published var currentId = ""
    @Published var episodes: [Episode] = []
    @Published var stillWatching = false
    @Published var filtering = false
    private(set) var live = false

    private var store: TvStore?
    private var showId: String?
    private var channel: String?
    private var speed: Double = 1
    private var burnSub: Int?                  // a picture-based subtitle is drawn into the video
    private var wantSubLang: String?           // keep the same subtitles on the next episode
    private var cues: [TvVTT.Cue] = []
    private var cuts: [TvCut] = []
    private var sprite: CGImage?
    private var lastReport: Double = 0
    private var seeking = false
    private var advancing = false
    private var autoCount = 0                  // episodes that started by themselves with no remote press
    private var held = false                   // simulator build check: time is pinned
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var statusObserver: NSKeyValueObservation?
    private var extrasTask: Task<Void, Never>?

    func start(target: PlayTarget, store: TvStore, speed: Double) async {
        self.store = store
        self.live = target.live
        self.channel = target.channel
        self.showId = target.showId
        self.speed = speed
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        await load(target.id, startAt: target.startAt)
    }

    /// Switch to another episode from the Episodes menu.
    func play(_ id: String) async {
        autoCount = 0
        report(time: time, state: "stopped")
        await load(id)
    }

    private func load(_ rawId: String, startAt: Double? = nil) async {
        guard let store else { return }
        ready = false; failed = false; blocked = false; ended = false
        cue = nil; cues = []; subIdx = nil; burnSub = nil; next = nil; sprite = nil
        extrasTask?.cancel()

        var id = rawId
        async let details = store.itemAnswer(rawId)
        var pi = await store.playInfo(rawId)
        let answer = await details
        let it = answer.item
        if answer.blocked {                          // an old card or link to a title this profile may not play
            title = ""; blocked = true; failed = true
            return
        }
        if pi == nil, let it, it.isShow {            // a series was asked for: play the episode it is up to
            id = await store.playableId(it)
            pi = await store.playInfo(id)
        }
        art = it.flatMap { store.imageURL($0.art) }
        guard let pi else { title = it?.name ?? ""; failed = true; return }

        currentId = id
        noOriginal = false
        info = pi
        duration = pi.duration ?? 0
        lastReport = 0
        time = 0
        if let show = pi.show, !show.isEmpty {
            var e = show
            if let s = pi.season, let n = pi.episode { e += " · S\(s) · E\(n)" }
            eyebrow = e
            title = pi.epTitle ?? it?.name ?? ""
        } else {
            eyebrow = nil
            title = it?.name ?? ""
        }
        if let s = pi.showRk, !s.isEmpty { showId = s }
        let tracks = pi.audio ?? []
        if !tracks.contains(where: { $0.index == audioIdx }) { audioIdx = tracks.first?.index ?? 0 }

        // carry subtitles over from the last episode
        var textSub: SubTrack?
        if let lang = wantSubLang, let s = (pi.subs ?? []).first(where: { ($0.lang ?? "") == lang }) {
            subIdx = s.index
            if s.bitmap == true { burnSub = s.index } else { textSub = s }
        }

        await reloadFilter()

        let seek = startAt ?? (pi.resume ?? 0)
        let at: Double? = (seek > 5 && (duration == 0 || seek < duration - 20)) ? seek : nil
        await openStream(at: at, autoplay: true)
        if let textSub { await loadCues(textSub) }
        loadExtras(id)
    }

    /// (Re)opens the stream for the current audio track, quality and burned-in subtitle.
    private var noOriginal = false

    private func openStream(at: Double?, autoplay: Bool) async {
        guard let store else { return }
        let q = UserDefaults.standard.string(forKey: "tvQuality") ?? ""
        guard let url = await store.streamURL(currentId, quality: q, audio: audioIdx, burnSub: burnSub, noOriginal: noOriginal) else { failed = true; return }
        let item = AVPlayerItem(url: url)
        let p = player ?? AVPlayer()
        p.replaceCurrentItem(with: item)
        p.defaultRate = Float(speed)
        if player == nil { player = p }
        if let at {
            _ = await p.seek(to: CMTime(seconds: at, preferredTimescale: 600))
            time = at
        }
        attachObservers(for: item, player: p)
        if autoplay { p.play(); paused = false } else { p.pause(); paused = true }
        UIApplication.shared.isIdleTimerDisabled = autoplay
    }

    private func attachObservers(for item: AVPlayerItem, player p: AVPlayer) {
        if let o = timeObserver { p.removeTimeObserver(o); timeObserver = nil }
        timeObserver = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.2, preferredTimescale: 600), queue: .main) { [weak self] t in
            let s = t.seconds
            MainActor.assumeIsolated { self?.tick(s) }
        }
        if let o = endObserver { NotificationCenter.default.removeObserver(o) }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in await self?.advance(auto: true) }
        }
        statusObserver?.invalidate()
        statusObserver = item.observe(\.status, options: [.initial, .new]) { [weak self] it, _ in
            let st = it.status
            Task { @MainActor in
                guard let self else { return }
                if st == .readyToPlay { self.ready = true }
                if st == .failed {
                    // The file's own picture is new here: if Apple TV refuses it, play the
                    // re-encoded stream from the same spot instead of showing an error.
                    if !self.noOriginal {
                        self.noOriginal = true
                        let at = self.time
                        Task { await self.openStream(at: at > 5 ? at : nil, autoplay: true) }
                        return
                    }
                    self.failed = true
                }
            }
        }
    }

    private func tick(_ now: Double) {
        guard now.isFinite, !held else { return }
        if !seeking { time = now }
        if !ready, now > 0 { ready = true }

        // Family Filter: mute through marked language, jump past marked scenes (the server pads
        // each window, so a fifth of a second is fine-grained enough)
        if !cuts.isEmpty, let p = player {
            var mute = false
            for c in cuts where now >= c.start - 0.12 && now < c.end {
                if (c.action ?? "mute") == "skip" {
                    if now >= c.start { p.seek(to: CMTime(seconds: c.end + 0.05, preferredTimescale: 600)); return }
                } else {
                    mute = true
                }
            }
            if p.isMuted != mute { p.isMuted = mute }
        }

        if !cues.isEmpty {
            let c = cueText(now)
            if c != cue { cue = c }
        }

        if !live, now > 3, abs(now - lastReport) >= 10 {
            lastReport = now
            report(time: now, state: "playing")
        }
    }

    private func cueText(_ t: Double) -> String? {
        var lo = 0, hi = cues.count - 1, hit = -1
        while lo <= hi {
            let m = (lo + hi) / 2
            if cues[m].start <= t { hit = m; lo = m + 1 } else { hi = m - 1 }
        }
        guard hit >= 0 else { return nil }
        var parts: [String] = []
        var k = max(0, hit - 2)
        while k <= hit {
            if cues[k].end > t { parts.append(cues[k].text) }
            k += 1
        }
        return parts.isEmpty ? nil : parts.joined(separator: "\n")
    }

    // ── What the remote asks for ────────────────────────────────────────────
    func toggle() {
        guard let p = player, ready, !stillWatching else { return }
        if paused {
            p.play(); paused = false
        } else {
            p.pause(); paused = true
            if !live { report(time: time, state: "paused") }
        }
        UIApplication.shared.isIdleTimerDisabled = !paused
    }

    func seek(_ s: Double) async {
        guard let p = player else { return }
        seeking = true
        time = s
        _ = await p.seek(to: CMTime(seconds: s, preferredTimescale: 600))
        seeking = false
        if !cues.isEmpty { cue = cueText(s) }
    }

    func setSpeed(_ r: Double) {
        speed = r
        player?.defaultRate = Float(r)
        if !paused { player?.rate = Float(r) }
    }

    func setAudio(_ idx: Int) async {
        guard idx != audioIdx else { return }
        audioIdx = idx
        await reloadStream()
    }

    /// nil turns subtitles off. Text subtitles are drawn by the player; picture-based ones can
    /// only be shown by having the server draw them into the video.
    func setSubtitle(_ idx: Int?) async {
        let wasBurned = burnSub != nil
        cue = nil; cues = []
        subIdx = idx
        guard let idx, let s = (info?.subs ?? []).first(where: { $0.index == idx }) else {
            subIdx = nil; wantSubLang = nil; burnSub = nil
            if wasBurned { await reloadStream() }
            return
        }
        wantSubLang = s.lang
        if s.bitmap == true {
            burnSub = idx
            await reloadStream()
        } else {
            burnSub = nil
            if wasBurned { await reloadStream() }
            await loadCues(s)
        }
    }

    private func loadCues(_ s: SubTrack) async {
        guard let store, let u = s.url, let d = await store.raw(u), let text = String(data: d, encoding: .utf8) else { return }
        guard subIdx == s.index else { return }
        cues = TvVTT.parse(text)
        cue = cueText(time)
    }

    /// Same place, new stream (after an audio, quality or burned-in subtitle change).
    func reloadStream() async {
        guard ready else { return }
        await openStream(at: time > 1 ? time : nil, autoplay: !paused)
    }

    func reloadFilter() async {
        guard let store, !live, !currentId.isEmpty else { cuts = []; filtering = false; return }
        let lvl = UserDefaults.standard.string(forKey: "tvFilterLevel")
        cuts = (await store.contentFilter(currentId, lvl: lvl))?.cuts ?? []
        filtering = !cuts.isEmpty
        if cuts.isEmpty { player?.isMuted = false }
    }

    func userActive() { autoCount = 0 }

    func keepWatching() {
        stillWatching = false
        autoCount = 0
        player?.play()
        paused = false
        UIApplication.shared.isIdleTimerDisabled = true
    }

    /// On to the next episode: by itself at the end, or because Select was pressed on the prompt.
    func advance(auto: Bool) async {
        guard !advancing, !held, let store else { return }
        advancing = true
        defer { advancing = false }
        if live {
            // a channel rolls straight on to whatever it is showing now
            guard let channel, let r = await store.liveNow(channel), let p = r.now, let rk = p.rk, !rk.isEmpty else {
                player?.pause(); paused = true
                ended = true
                return
            }
            let now = r.serverNow ?? Date().timeIntervalSince1970 * 1000
            await load(rk, startAt: max(0, (now - (p.start ?? now)) / 1000))
            return
        }
        report(time: duration, state: "stopped")
        var nextId = next?.id
        if nextId == nil { nextId = await store.nextEpisode(currentId)?.id }
        guard let nextId, !nextId.isEmpty else {
            player?.pause(); paused = true
            ended = true
            return
        }
        autoCount = auto ? autoCount + 1 : 0
        await load(nextId)
        if auto && autoCount >= 3 {              // three in a row with nobody touching the remote
            player?.pause(); paused = true
            UIApplication.shared.isIdleTimerDisabled = false
            stillWatching = true
        }
    }

    // ── Things fetched once the picture is running ──────────────────────────
    private func loadExtras(_ id: String) {
        guard let store, !live else { return }
        let show = showId
        let isEp = !(info?.show ?? "").isEmpty
        let tp = info?.trickplay
        extrasTask = Task { [weak self] in
            if isEp {
                let n = await store.nextEpisode(id)
                if let self, self.currentId == id { self.next = n }
                if let show {
                    let seasons = await store.seasons(show)
                    let mine = seasons.first(where: { ($0.episodes ?? []).contains(where: { $0.id == id }) })
                    if let self, self.currentId == id { self.episodes = mine?.episodes ?? [] }
                }
            }
            // preview pictures: ask the server to make them, then wait until they exist
            guard let url = tp?.url, !url.isEmpty else { return }
            var ok = TvDebug.demo
            var tries = 0
            while !ok && tries < 45 && !Task.isCancelled {
                ok = await store.trickplayReady(id)
                if !ok { try? await Task.sleep(nanoseconds: 4_000_000_000) }
                tries += 1
            }
            guard ok, !Task.isCancelled, let data = await store.raw(url) else { return }
            let img = await TvSprite.decode(data)
            if let self, self.currentId == id, !Task.isCancelled { self.sprite = img }
        }
    }

    /// The preview picture for a moment in the title, once the pictures have arrived.
    func thumb(at t: Double) -> UIImage? {
        guard let sprite, let tp = info?.trickplay else { return nil }
        let tw = CGFloat(max(tp.tw ?? 240, 1)), th = CGFloat(max(tp.th ?? 135, 1))
        let perRow = max(1, min(tp.cols ?? 10, Int(CGFloat(sprite.width) / tw)))
        let rows = max(1, Int(CGFloat(sprite.height) / th))
        let idx = min(max(Int(t / max(tp.interval ?? 10, 1)), 0), perRow * rows - 1)
        let rect = CGRect(x: CGFloat(idx % perRow) * tw, y: CGFloat(idx / perRow) * th, width: tw, height: th)
        guard let c = sprite.cropping(to: rect) else { return nil }
        return UIImage(cgImage: c)
    }

    private func report(time: Double, state: String) {
        guard let store, !live, !currentId.isEmpty, !TvDebug.demo else { return }
        let id = currentId, dur = duration
        Task { await store.reportProgress(id, time: time, duration: dur, state: state) }
    }

    /// Simulator build check: stop on a chosen moment so a screenshot shows it.
    func debugHold(at t: Double, paused hold: Bool = true) {
        guard TvDebug.demo else { return }
        held = true
        ready = true
        player?.pause()
        paused = hold
        time = t
        if !cues.isEmpty { cue = cueText(t) }
        if let p = player { p.seek(to: CMTime(seconds: t, preferredTimescale: 600)) }
    }

    func teardown() {
        extrasTask?.cancel()
        statusObserver?.invalidate()
        if let p = player {
            if ready { report(time: time, state: "stopped") }
            p.pause()
            if let o = timeObserver { p.removeTimeObserver(o) }
            p.replaceCurrentItem(with: nil)
        }
        if let o = endObserver { NotificationCenter.default.removeObserver(o) }
        timeObserver = nil; endObserver = nil; statusObserver = nil
        sprite = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }
}
#endif
