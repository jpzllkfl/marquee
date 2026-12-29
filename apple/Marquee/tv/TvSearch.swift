#if os(tvOS)
import SwiftUI

// ─── Search ──────────────────────────────────────────────────────────────────
// A letter grid on the left that the remote can run around quickly, results on the right grouped
// by what they are. The box above the letters opens the system keyboard, which is also how you
// speak a search (hold the microphone button). One Show dropdown narrows the results.
struct TvSearchScreen: View {
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @EnvironmentObject var panel: TvPanelModel

    @State private var query = TvDebug.sceneIs("search") ? (TvDebug.sceneArg ?? "") : ""
    @State private var results: [Item] = []
    @State private var searched = ""            // the query the results on screen belong to
    @State private var busy = false
    @State private var show = "all"
    @State private var popular: [Bucket] = []
    @State private var universes: [UniverseCard] = []
    @FocusState private var focus: Field?
    enum Field: Hashable { case box, key(String), show }

    struct Bucket: Identifiable { let id: String; let title: String; let items: [Item] }

    private static let keys: [String] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".map { String($0) }
    private let keyCols = Array(repeating: GridItem(.fixed(71.6), spacing: 10), count: 6)
    private static let shows: [MXOption] = [
        MXOption(id: "all", title: "Everything"),
        MXOption(id: "movies", title: "Movies"),
        MXOption(id: "shows", title: "Shows"),
        MXOption(id: "universes", title: "Universes"),
        MXOption(id: "request", title: "Not in your library"),
    ]

    private var term: String { query.trimmingCharacters(in: .whitespaces) }

    private var groups: [Bucket] {
        var g: [Bucket] = []
        let movies = results.filter { !$0.isShow && $0.missing != true && $0.isCollection != true }
        let shows = results.filter { $0.isShow && $0.missing != true }
        let colls = results.filter { $0.isCollection == true }
        let more = results.filter { $0.missing == true }
        if !movies.isEmpty { g.append(Bucket(id: "movies", title: "Movies", items: movies)) }
        if !shows.isEmpty { g.append(Bucket(id: "shows", title: "Shows", items: shows)) }
        if !colls.isEmpty { g.append(Bucket(id: "collections", title: "Collections", items: colls)) }
        if !more.isEmpty { g.append(Bucket(id: "request", title: "Not in your library", items: more)) }
        return g
    }
    private var foundUniverses: [UniverseCard] {
        let t = term.lowercased()
        guard t.count >= 2 else { return [] }
        return universes.filter { ($0.name ?? "").lowercased().contains(t) }
    }
    private var shownGroups: [Bucket] {
        switch show {
        case "movies": return groups.filter { $0.id == "movies" || $0.id == "collections" }
        case "shows": return groups.filter { $0.id == "shows" }
        case "request": return groups.filter { $0.id == "request" }
        case "universes": return []
        default: return groups
        }
    }
    private var shownUniverses: [UniverseCard] { show == "all" || show == "universes" ? foundUniverses : [] }

    var body: some View {
        ZStack(alignment: .topLeading) {
            MXStage(tint: Color(hex: 0x171230), anchor: UnitPoint(x: 0, y: 1))
            HStack(alignment: .top, spacing: 0) {
                keyboard
                resultsColumn
            }
            MXBackChip(title: nav.title(of: nav.lastRoute), action: leave)
        }
        .frame(width: MX.screenW, height: MX.screenH)
        .ignoresSafeArea()
        .onExitCommand(perform: leave)
        .task(id: term) { await search() }
        .task {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { focus = .key("A") }
            universes = await store.universes()
            async let m = store.trending("movie")
            async let s = store.trending("show")
            let (movies, series) = await (m, s)
            var p: [Bucket] = []
            if !movies.isEmpty { p.append(Bucket(id: "pop-movies", title: "Popular Movies", items: movies)) }
            if !series.isEmpty { p.append(Bucket(id: "pop-shows", title: "Popular Shows", items: series)) }
            popular = p
        }
    }

    private func leave() { nav.go(nav.lastRoute) }

    // ── Left: the box and the letters ───────────────────────────────────────
    private var keyboard: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("SEARCH").font(MX.display(20, .bold)).tracking(3.6).foregroundStyle(MX.fog500)
            ZStack {
                Text(query.isEmpty ? "Movies, shows, people" : query)
                    .font(MX.body(34, .bold))
                    .foregroundStyle(query.isEmpty ? MX.fog600 : .white)
                    .lineLimit(1)
                    .padding(.horizontal, 26)
                    .frame(width: 480, height: 78, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(MX.fill))
                    .overlay {
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .strokeBorder(Color.white.opacity(focus == .box ? 1 : 0.3), lineWidth: focus == .box ? 4 : 2)
                    }
                // the system field, all but invisible: Select opens the keyboard, where the
                // microphone button dictates
                TextField("", text: $query)
                    .focused($focus, equals: .box)
                    .frame(width: 480, height: 78)
                    .opacity(0.02)
            }
            LazyVGrid(columns: keyCols, alignment: .leading, spacing: 10) {
                ForEach(TvSearchScreen.keys, id: \.self) { k in
                    FocusButton(select: { query += k.lowercased() }) { f in keyLabel(k, f, size: 28) }
                        .focused($focus, equals: .key(k))
                }
            }
            .frame(width: 480, alignment: .leading)
            HStack(spacing: 10) {
                FocusButton(select: { if !query.isEmpty && !query.hasSuffix(" ") { query += " " } }) { f in keyLabel("Space", f, size: 24) }
                    .focused($focus, equals: .key("space"))
                FocusButton(select: { if !query.isEmpty { query.removeLast() } }) { f in keyLabel("Delete", f, size: 24) }
                    .focused($focus, equals: .key("delete"))
            }
            .frame(width: 480)
            Text("Choose the box to type with the remote's keyboard, or hold the microphone button there and say a title, actor or genre.")
                .font(MX.body(20, .medium)).foregroundStyle(MX.fog600)
                .lineSpacing(3)
                .frame(width: 480, alignment: .leading)
        }
        .padding(.leading, MX.inset).padding(.trailing, 60)
        .padding(.top, 136)
        .frame(width: 620, height: MX.screenH, alignment: .topLeading)
        .focusSection()
    }

    private func keyLabel(_ k: String, _ f: Bool, size: CGFloat) -> some View {
        Text(k)
            .font(MX.body(size, .bold))
            .foregroundStyle(f ? MX.stage : MX.fog)
            .frame(maxWidth: .infinity)
            .frame(height: 70)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(f ? AnyShapeStyle(Color.white) : AnyShapeStyle(MX.fill)))
            .overlay {
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.3), lineWidth: 4).padding(-4)
                    .opacity(f ? 1 : 0)
            }
            .shadow(color: .black.opacity(f ? 0.6 : 0), radius: f ? 20 : 0, y: f ? 10 : 0)
            .animation(.easeOut(duration: 0.12), value: f)
    }

    // ── Right: what was found ───────────────────────────────────────────────
    private var resultsColumn: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 30) {
                if term.isEmpty {
                    if popular.isEmpty {
                        hint("Start typing", "Results appear as you go.")
                    } else {
                        ForEach(popular) { g in rail(g, badge: true) }
                    }
                } else {
                    FocusButton(select: openShow) { f in
                        MXDropdownLabel(label: "Show", value: TvSearchScreen.shows.first(where: { $0.id == show })?.title ?? "", focused: f)
                    }
                    .focused($focus, equals: .show)
                    .padding(.leading, 20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .focusSection()
                    if shownGroups.isEmpty && shownUniverses.isEmpty {
                        if busy || searched != term {
                            ProgressView().tint(.white).scaleEffect(1.4).padding(.leading, 40).padding(.top, 60)
                        } else {
                            hint("Nothing found for “\(term)”", show == "all" ? "Check the spelling, or try fewer letters." : "Try Show: Everything.")
                        }
                    }
                    if !shownUniverses.isEmpty { universeRail(shownUniverses) }
                    ForEach(shownGroups) { g in rail(g, badge: g.id == "request") }
                }
            }
            .padding(.top, 136)
            .padding(.bottom, 60)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(width: MX.screenW - 620, height: MX.screenH, alignment: .topLeading)
        .clipped()
    }

    private func hint(_ title: String, _ sub: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(MX.display(40, .bold)).foregroundStyle(MX.fog)
            Text(sub).font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
        }
        .padding(.leading, 20).padding(.top, 40)
    }

    private func rail(_ g: Bucket, badge: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(g.title).font(MX.display(28, .bold)).foregroundStyle(MX.fog).padding(.leading, 20)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 30) {
                    ForEach(g.items) { it in
                        PosterCard(store: store, item: it, caption: true,
                                   badge: badge ? status(it) : nil, width: 210,
                                   onFocus: {}, select: { nav.open(it) },
                                   menu: { itemMenu(store, it, onPlay: { nav.play(it) }, onOpen: { nav.open(it) }) })
                    }
                }
                .padding(.leading, 20).padding(.trailing, MX.inset)
                .padding(.vertical, 16)
            }
        }
        .focusSection()
    }

    private func universeRail(_ list: [UniverseCard]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Universes").font(MX.display(28, .bold)).foregroundStyle(MX.fog).padding(.leading, 20)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 30) {
                    ForEach(list) { u in
                        FocusButton(select: { nav.path.append(.universe(u.id)) }) { f in
                            ZStack(alignment: .bottomLeading) {
                                RemoteImage(url: TvSetArt.card(store, u.art), maxPixel: 1000) { MX.ink }
                                    .frame(width: 373, height: 210).clipped()
                                LinearGradient(stops: [.init(color: MX.stage.opacity(0.92), location: 0), .init(color: MX.stage.opacity(0), location: 0.7)],
                                               startPoint: .bottom, endPoint: .top)
                                MXLogo(url: store.imageURL(u.logo), title: u.name ?? "", width: 220, height: 62,
                                       font: MX.display(26, .heavy), maxPixel: 640, invert: u.logoInvert == true)
                                    .padding(.leading, 20).padding(.bottom, 18)
                            }
                            .frame(width: 373, height: 210)
                            .clipShape(RoundedRectangle(cornerRadius: MX.cardRadius, style: .continuous))
                            .mxFocus(f, radius: MX.cardRadius, scale: 1.05)
                        }
                    }
                }
                .padding(.leading, 20).padding(.trailing, MX.inset)
                .padding(.vertical, 16)
            }
        }
        .focusSection()
    }

    private func status(_ it: Item) -> String? {
        guard it.missing == true else { return nil }
        let st = it.release?.status ?? ""
        if st == "theaters" { return "IN THEATERS" }
        if st == "upcoming" { return "COMING SOON" }
        return "REQUEST"
    }

    private func openShow() {
        panel.present("Show", options: TvSearchScreen.shows, selected: show, onClose: { focus = .show }) { show = $0 }
    }

    private func search() async {
        let t = term
        guard !t.isEmpty else { results = []; searched = ""; busy = false; return }
        try? await Task.sleep(nanoseconds: 350_000_000)      // wait for the remote to rest
        if Task.isCancelled { return }
        busy = true
        let r = await store.search(t)
        if Task.isCancelled { return }
        var seen = Set<String>()
        results = r.filter { !$0.id.isEmpty && seen.insert($0.id).inserted }
        searched = t
        busy = false
    }
}
#endif
