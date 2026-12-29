#if os(tvOS)
import SwiftUI

// ─── Who's watching? ─────────────────────────────────────────────────────────
// The first thing on screen. Each profile keeps its own list, progress and limits; a locked one
// asks for its PIN; a kids profile opens straight into Kids.
struct TvProfilesScreen: View {
    @EnvironmentObject var store: TvStore
    @FocusState private var focus: String?
    @State private var pinFor: TvProfile?
    @State private var busy = false

    private var size: CGFloat {
        let n = CGFloat(max(store.profiles.count, 1))
        return min(220, floor((MX.screenW - 2 * 120 - (n - 1) * gap) / n))
    }
    private var gap: CGFloat { store.profiles.count > 6 ? 40 : 56 }
    private var startId: String? {
        if let last = store.lastProfileId, store.profiles.contains(where: { $0.id == last }) { return last }
        return store.profiles.first?.id
    }

    var body: some View {
        ZStack {
            MXStage(tint: Color(hex: 0x20173f), anchor: UnitPoint(x: 0.5, y: 0.18))

            if store.profiles.isEmpty {
                ProgressView().tint(.white).scaleEffect(1.6)
            } else {
                VStack(spacing: 70) {
                    VStack(spacing: 14) {
                        Text("MARQUEE").font(MX.display(22, .semibold)).tracking(7.5).foregroundStyle(MX.brandSoft)
                        Text("Who's watching?").font(MX.display(68, .heavy)).foregroundStyle(MX.fog)
                    }
                    HStack(alignment: .top, spacing: gap) {
                        ForEach(store.profiles) { p in tile(p) }
                    }
                    .focusSection()
                    Text("Each profile keeps its own watchlist, progress and limits. Kids profiles open in Kids.")
                        .font(MX.body(23, .medium)).foregroundStyle(MX.fog600)
                }
                .disabled(pinFor != nil || busy)
                .opacity(pinFor == nil ? 1 : 0)      // the number pad has the screen to itself
                .animation(.easeOut(duration: 0.2), value: pinFor)
            }

            if let p = pinFor {
                TvPinPad(profile: p,
                         submit: { pin in await store.selectProfile(p, pin: pin) == .ok },
                         cancel: { pinFor = nil; DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { focus = p.id } })
                    .transition(.opacity)
            }
        }
        .ignoresSafeArea()
        .defaultFocus($focus, startId)
        .task(id: store.profiles.count) {
            guard !store.profiles.isEmpty else { return }
            try? await Task.sleep(nanoseconds: 120_000_000)
            if focus == nil { focus = startId }
            await debugScene()
        }
    }

    private func tile(_ p: TvProfile) -> some View {
        FocusButton(select: { choose(p) }) { f in
            VStack(spacing: 22) {
                MXAvatar(name: p.name, color: p.tint, size: size)
                    .overlay {
                        Circle().strokeBorder(Color.white, lineWidth: 6).padding(-6).opacity(f ? 1 : 0)
                    }
                    .scaleEffect(f ? 1.1 : 1)
                    .compositingGroup()      // one shadow for the whole disc, none under the letter
                    .shadow(color: .black.opacity(f ? 0.7 : 0.5), radius: f ? 40 : 20, y: f ? 34 : 18)
                Text(p.name)
                    .font(MX.body(32, .bold)).foregroundStyle(MX.fog)
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .opacity(f ? 1 : 0.72)
                    .padding(.top, 6)
                // every tile reserves the badge line, so names stay on one baseline
                Group {
                    if p.kid { MXBadge(text: "KIDS", fg: MX.ok, bg: MX.ok.opacity(0.18)) }
                    else if p.locked { MXBadge(text: "PIN") }
                    else { Color.clear }
                }
                .frame(height: MX.badgeH)
            }
            .frame(width: size)
            .animation(.easeOut(duration: 0.18), value: f)
        }
        .focused($focus, equals: p.id)
    }

    private func choose(_ p: TvProfile) {
        if p.locked { withAnimation { pinFor = p }; return }
        busy = true
        Task {
            let r = await store.selectProfile(p)
            busy = false
            if r == .needsPin { withAnimation { pinFor = p } }
        }
    }

    private func debugScene() async {
        guard TvDebug.demo else { return }
        if TvDebug.sceneIs("profiles") { return }
        if TvDebug.sceneIs("pin") {
            try? await Task.sleep(nanoseconds: 800_000_000)
            if let p = store.profiles.first(where: { $0.locked }) ?? store.profiles.first { pinFor = p }
            return
        }
        try? await Task.sleep(nanoseconds: 300_000_000)
        let pick = TvDebug.sceneIs("kid") ? store.profiles.first(where: { $0.kid }) : store.profiles.first
        if let p = pick { _ = await store.selectProfile(p) }
    }
}

// ─── PIN pad ─────────────────────────────────────────────────────────────────
// A remote can't type, so the PIN is entered on a number pad. Four digits submit by themselves.
struct TvPinPad: View {
    let profile: TvProfile
    let submit: (String) async -> Bool
    let cancel: () -> Void
    @State private var digits = ""
    @State private var wrong = false
    @State private var checking = false
    @FocusState private var key: String?

    private let keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "back", "0", "del"]
    private let cols = Array(repeating: GridItem(.fixed(104), spacing: 20), count: 3)

    var body: some View {
        VStack(spacing: 30) {
            MXAvatar(name: profile.name, color: profile.tint, size: 120)
            Text("Enter the PIN for \(profile.name)")
                .font(MX.display(40, .bold)).foregroundStyle(MX.fog)
            HStack(spacing: 22) {
                ForEach(0..<4, id: \.self) { i in
                    Circle()
                        .fill(i < digits.count ? AnyShapeStyle(Color.white) : AnyShapeStyle(MX.fill))
                        .frame(width: 22, height: 22)
                }
            }
            Text(wrong ? "That PIN didn't match. Try again." : " ")
                .font(MX.body(22, .bold)).foregroundStyle(MX.bad)
            LazyVGrid(columns: cols, spacing: 20) {
                ForEach(keys, id: \.self) { k in keyButton(k) }
            }
            .frame(width: 3 * 104 + 2 * 20)
            .focusSection()
            .disabled(checking)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .defaultFocus($key, "5")
        .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { key = "5" } }
        .onExitCommand(perform: cancel)
    }

    private func keyButton(_ k: String) -> some View {
        FocusButton(select: { press(k) }) { f in
            Group {
                if k == "del" { Image(systemName: "delete.left.fill").font(.system(size: 30, weight: .bold)) }
                else if k == "back" { Image(systemName: "xmark").font(.system(size: 28, weight: .heavy)) }
                else { Text(k).font(MX.display(38, .bold)) }
            }
            .foregroundStyle(MX.fog)
            .frame(width: 104, height: 104)
            .background(Circle().fill(MX.fill))
            .mxControlFocus(f, scale: 1.08)
        }
        .focused($key, equals: k)
    }

    private func press(_ k: String) {
        if k == "back" { cancel(); return }
        if k == "del" { if !digits.isEmpty { digits.removeLast() }; wrong = false; return }
        guard digits.count < 4 else { return }
        digits.append(k); wrong = false
        guard digits.count == 4 else { return }
        checking = true
        let attempt = digits
        Task {
            let ok = await submit(attempt)
            checking = false
            if !ok { digits = ""; wrong = true; key = "5" }
        }
    }
}
#endif
