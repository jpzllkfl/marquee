#if os(tvOS)
import SwiftUI

// ─── Live ────────────────────────────────────────────────────────────────────
// Your own always-on channels. The top half is the channel the remote is on: what is playing,
// how long is left, what comes next. Underneath is the guide for the next two hours. Moving
// down the guide changes the channel shown above; Select tunes in, partway through, as on TV.
struct TvLiveScreen: View {
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel

    @State private var channels: [LiveGuideChannel] = []
    @State private var loaded = false
    @State private var selected = ""
    @State private var serverNow: Double = 0        // the server's clock when the guide arrived (ms)
    @State private var fetchedAt = Date()
    @State private var tick = 0                     // redraws the clock-driven parts
    @FocusState private var focus: Field?
    enum Field: Hashable { case watch, row(String) }

    private let window: Double = 2 * 3600 * 1000    // the guide shows two hours
    private let guideW: CGFloat = MX.screenW - 2 * MX.inset - 316

    private var nowMs: Double { serverNow + Date().timeIntervalSince(fetchedAt) * 1000 }
    private var t0: Double { (nowMs / 1_800_000).rounded(.down) * 1_800_000 }     // back to the half hour
    private var current: LiveGuideChannel? { channels.first(where: { $0.id == selected }) ?? channels.first }

    private func playing(_ ch: LiveGuideChannel) -> LiveProgram? {
        let n = nowMs
        return (ch.programs ?? []).first(where: { ($0.start ?? 0) <= n && n < ($0.end ?? 0) }) ?? ch.programs?.first
    }
    private func after(_ ch: LiveGuideChannel) -> LiveProgram? {
        guard let p = playing(ch), let end = p.end else { return nil }
        return (ch.programs ?? []).first(where: { ($0.start ?? 0) >= end - 1000 })
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            MX.stage
            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let ch = current {
                backdrop(ch)
                hero(ch)
                guide
            } else {
                VStack(spacing: 18) {
                    Text("No channels yet").font(MX.display(44, .bold)).foregroundStyle(MX.fog)
                    Text("Live channels are built from your library and appear here by themselves.")
                        .font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(width: MX.screenW, height: MX.screenH)
        .ignoresSafeArea()
        .task {
            await load()
            if nav.claimFocus { focus = .watch }
            if TvDebug.sceneIs("liveguide"), channels.count > 2 {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                focus = .row(channels[2].id)
            }
            while !Task.isCancelled {                       // keep the clock and the guide current
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                tick += 1
                if tick % 2 == 0, nav.playing == nil, !TvDebug.demo { await load() }
            }
        }
        .onChange(of: nav.playing) { _, p in if p == nil { Task { await load() } } }
    }

    // ── The channel you are on ──────────────────────────────────────────────
    private func backdrop(_ ch: LiveGuideChannel) -> some View {
        let p = playing(ch)
        return ZStack {
            RemoteImage(url: store.imageURL(p?.art), maxPixel: 3840) { Color.clear }
                .frame(width: MX.screenW, height: 620).clipped()
                .id(p?.rk ?? ch.id)
                .transition(.opacity)
            LinearGradient(stops: [.init(color: MX.stage, location: 0),
                                   .init(color: MX.stage.opacity(0.72), location: 0.4),
                                   .init(color: MX.stage.opacity(0.1), location: 0.76)],
                           startPoint: .leading, endPoint: .trailing)
            LinearGradient(stops: [.init(color: MX.stage, location: 0), .init(color: MX.stage.opacity(0), location: 0.46)],
                           startPoint: .bottom, endPoint: .top)
            LinearGradient(colors: [MX.stage.opacity(0.6), MX.stage.opacity(0)], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.3))
        }
        .frame(width: MX.screenW, height: 620)
        .animation(.easeInOut(duration: 0.35), value: selected)
    }

    private func hero(_ ch: LiveGuideChannel) -> some View {
        let acc = Color(cssHex: ch.accent) ?? MX.brand
        let p = playing(ch)
        let _ = tick
        return VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 14) {
                Text(String(ch.num ?? 0))
                    .font(MX.display(24, .heavy)).foregroundStyle(.white)
                    .padding(.horizontal, 14).frame(height: 40)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(acc))
                Text(ch.name ?? "").font(MX.body(28, .bold)).foregroundStyle(MX.fog)
                MXBadge(text: "LIVE", fg: .white, bg: acc)
            }
            Text(p?.title ?? "Nothing scheduled")
                .font(MX.display(64, .heavy)).foregroundStyle(MX.fog)
                .lineLimit(1).minimumScaleFactor(0.55)
                .frame(width: 1100, alignment: .leading)
            Text(meta(p)).font(MX.body(25, .semibold)).foregroundStyle(Color(hex: 0xdcd8ea)).lineLimit(1)
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.22))
                Capsule().fill(acc).frame(width: max(8, 620 * fraction(p)))
            }
            .frame(width: 620, height: 8)
            HStack(spacing: 24) {
                FocusButton(select: { watch(ch) }) { f in
                    MXActionLabel(title: "Watch Live", icon: "play.fill", primary: true, focused: f)
                }
                .focused($focus, equals: .watch)
                if let n = after(ch), let s = n.start {
                    Text("Then \(n.title ?? "") · \(clock(s))")
                        .font(MX.body(23, .semibold)).foregroundStyle(MX.fog500).lineLimit(1)
                        .padding(.leading, 10)
                }
            }
            .padding(.top, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .focusSection()
        }
        .padding(.leading, MX.inset)
        .padding(.top, 170)
        .frame(width: MX.screenW, alignment: .topLeading)
    }

    private func fraction(_ p: LiveProgram?) -> CGFloat {
        guard let p, let s = p.start, let e = p.end, e > s else { return 0 }
        return CGFloat(min(max((nowMs - s) / (e - s), 0), 1))
    }

    private func meta(_ p: LiveProgram?) -> String {
        guard let p else { return "" }
        var parts: [String] = []
        if let y = p.year { parts.append(String(y)) }
        if let e = p.end {
            let m = max(1, Int(((e - nowMs) / 60000).rounded()))
            parts.append(m >= 60 ? "\(m / 60)h \(m % 60)m left" : "\(m) min left")
        }
        return parts.joined(separator: " · ")
    }

    private static let clockFmt: DateFormatter = {
        let f = DateFormatter()
        f.timeStyle = .short
        f.dateStyle = .none
        return f
    }()
    private func clock(_ ms: Double) -> String { TvLiveScreen.clockFmt.string(from: Date(timeIntervalSince1970: ms / 1000)) }

    // ── The guide ───────────────────────────────────────────────────────────
    private var guide: some View {
        let start = t0
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 0) {
                ForEach(0..<4, id: \.self) { i in
                    Text(clock(start + Double(i) * 1_800_000))
                        .frame(width: guideW / 4, alignment: .leading)
                }
            }
            .font(MX.body(21, .bold)).foregroundStyle(MX.fog600)
            .padding(.leading, 316)
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 12) {
                    ForEach(channels) { ch in
                        FocusButton(select: { watch(ch) }, onFocus: { selected = ch.id }) { f in row(ch, f, start) }
                            .focused($focus, equals: .row(ch.id))
                    }
                }
                .padding(.vertical, 6)
                .padding(.bottom, 40)
            }
            .scrollClipDisabled()
            .focusSection()
        }
        .padding(.horizontal, MX.inset)
        .padding(.top, 640)
        .frame(width: MX.screenW, height: MX.screenH, alignment: .topLeading)
        .clipped()
    }

    private func row(_ ch: LiveGuideChannel, _ f: Bool, _ start: Double) -> some View {
        let acc = Color(cssHex: ch.accent) ?? MX.brand
        let on = ch.id == selected
        return HStack(spacing: 16) {
            HStack(spacing: 14) {
                Text(String(ch.num ?? 0))
                    .font(MX.display(20, .heavy)).foregroundStyle(MX.stage)
                    .frame(minWidth: 40).padding(.horizontal, 8).frame(height: 34)
                    .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(acc))
                Text(ch.name ?? "").font(MX.body(22, .bold)).foregroundStyle(MX.fog).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 18)
            .frame(width: 300, height: 72)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(on || f ? MX.fill : MX.fillLow))
            .overlay {
                RoundedRectangle(cornerRadius: 19, style: .continuous).strokeBorder(Color.white, lineWidth: 3)
                    .padding(-3).opacity(f ? 1 : 0)
            }
            ZStack(alignment: .topLeading) {
                Color.clear
                ForEach(Array(cells(ch, start).enumerated()), id: \.offset) { _, c in
                    Text(c.title)
                        .font(MX.body(23, .bold)).foregroundStyle(c.now ? MX.fog : MX.fog300).lineLimit(1)
                        .padding(.horizontal, 20)
                        .frame(width: c.w, height: 72, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(c.now ? MX.fill : MX.fillLow))
                        .overlay(alignment: .bottom) { Rectangle().fill(acc).frame(height: 4) }
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .offset(x: c.x)
                }
            }
            .frame(width: guideW, height: 72)
        }
        .animation(.easeOut(duration: 0.16), value: f)
    }

    private struct Cell { let title: String; let x: CGFloat; let w: CGFloat; let now: Bool }

    /// A channel's programmes placed on the two-hour strip. Whatever is still to be scheduled
    /// shows as one quiet "Up next" cell, so a row never ends in a hole.
    private func cells(_ ch: LiveGuideChannel, _ start: Double) -> [Cell] {
        let end = start + window
        let n = nowMs
        var out: [Cell] = []
        var covered = start
        for p in ch.programs ?? [] {
            guard let s = p.start, let e = p.end, e > start, s < end else { continue }
            let a = max(s, start), b = min(e, end)
            let x = CGFloat((a - start) / window) * guideW
            let w = CGFloat((b - a) / window) * guideW - 8
            if w >= 24 { out.append(Cell(title: w >= 110 ? (p.title ?? "") : "", x: x, w: w, now: s <= n && n < e)) }
            covered = max(covered, b)
        }
        if end - covered > 5 * 60 * 1000 {
            let x = CGFloat((covered - start) / window) * guideW
            out.append(Cell(title: "Up next", x: x, w: CGFloat((end - covered) / window) * guideW - 8, now: false))
        }
        return out
    }

    // ── Actions + data ──────────────────────────────────────────────────────
    private func watch(_ ch: LiveGuideChannel) {
        guard let p = playing(ch), let rk = p.rk, !rk.isEmpty else { return }
        let at = max(0, (nowMs - (p.start ?? nowMs)) / 1000)
        nav.playing = PlayTarget(id: rk, startAt: at, live: true, channel: ch.id)
    }

    private func load() async {
        let from = Date().timeIntervalSince1970 * 1000 - 1_800_000
        if let g = await store.liveGuide(from: from, to: from + window + 3_600_000) {
            channels = (g.channels ?? []).filter { !($0.programs ?? []).isEmpty }
            serverNow = g.serverNow ?? Date().timeIntervalSince1970 * 1000
            fetchedAt = Date()
            if !channels.contains(where: { $0.id == selected }) { selected = channels.first?.id ?? "" }
        }
        loaded = true
    }
}
#endif
