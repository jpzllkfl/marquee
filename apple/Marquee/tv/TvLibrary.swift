#if os(tvOS)
import SwiftUI

// ─── A library (Movies, Shows, Kids, …) ──────────────────────────────────────
// One Show dropdown decides what the page is: Featured is the library's own home (a hero and
// rows); All titles, Unwatched and Collections are the wall, with Genre and Sort beside it.
// Three dropdowns, never a long row of filter buttons.
struct TvLibraryScreen: View {
    let kind: String
    @State private var show: String

    static let showOptions: [MXOption] = [
        MXOption(id: "featured", title: "Featured", detail: "Picks, rows and what you were watching"),
        MXOption(id: "all", title: "All titles", detail: "Everything, on one wall"),
        MXOption(id: "unwatched", title: "Unwatched", detail: "Only what you have not seen"),
        MXOption(id: "collections", title: "Collections", detail: "Franchises and sets"),
    ]
    static func name(_ kind: String) -> String { TV_LIBS.first(where: { $0.id == kind })?.name ?? "Library" }

    init(kind: String) {
        self.kind = kind
        var start = "featured"
        if TvDebug.demo {
            if TvDebug.sceneIs("wall") || TvDebug.sceneIs("wallmenu") || TvDebug.sceneIs("wallgenre") { start = "all" }
            if TvDebug.sceneIs("collections") { start = "collections" }
        } else if let saved = UserDefaults.standard.string(forKey: "tvLibShow." + kind),
                  TvLibraryScreen.showOptions.contains(where: { $0.id == saved }) {
            start = saved
        }
        _show = State(initialValue: start)
    }

    var body: some View {
        Group {
            if show == "featured" {
                TvHomeScreen(kind: kind, show: $show)
            } else {
                TvLibraryWall(kind: kind, show: $show)
            }
        }
        .onChange(of: show) { _, s in
            if !TvDebug.demo { UserDefaults.standard.set(s, forKey: "tvLibShow." + kind) }
        }
    }
}

/// The Show dropdown as it appears on a library's Featured page.
struct TvLibraryShowDropdown: View {
    let kind: String
    @Binding var show: String
    var height: CGFloat = MX.controlH
    var body: some View {
        MXDropdown(label: "Show", title: TvLibraryScreen.name(kind), options: TvLibraryScreen.showOptions,
                   selected: show, height: height) { show = $0 }
    }
}

// ─── The wall ────────────────────────────────────────────────────────────────
struct TvLibraryWall: View {
    let kind: String
    @Binding var show: String
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @EnvironmentObject var panel: TvPanelModel

    @State private var items: [Item] = []
    @State private var total = 0
    @State private var genres: [String] = []
    @State private var genre = ""
    @State private var sort = "added"
    @State private var collSort = "title"
    @State private var loaded = false
    @State private var loading = false
    @State private var ended = false
    @State private var inWall = false       // the remote is down among the titles
    @State private var shownFor = ""        // the query on screen, so coming back from a title reloads nothing
    @State private var opened = false
    @State private var stamp = 0            // bumps on every new query, so a late page is dropped
    @FocusState private var focus: Control?
    enum Control: Hashable { case show, genre, sort }

    private let cols = MX.wallCols
    private var isCollections: Bool { show == "collections" }

    private static let sorts: [MXOption] = [
        MXOption(id: "added", title: "Recently added"),
        MXOption(id: "title", title: "A to Z"),
        MXOption(id: "year", title: "Newest first"),
        MXOption(id: "rating", title: "Top rated"),
        MXOption(id: "random", title: "Surprise me"),
    ]
    private static let collSorts: [MXOption] = [
        MXOption(id: "title", title: "A to Z"),
        MXOption(id: "count", title: "Most titles"),
        MXOption(id: "year", title: "Newest first"),
    ]

    private var shown: [Item] {
        guard isCollections else { return items }
        switch collSort {
        case "count": return items.sorted { ($0.count ?? 0) > ($1.count ?? 0) }
        case "year": return items.sorted { ($0.yearTo ?? 0) > ($1.yearTo ?? 0) }
        default: return items
        }
    }

    private var note: String? {
        guard loaded else { return nil }
        let n = total.formatted()
        if isCollections { return total == 1 ? "1 collection" : "\(n) collections" }
        if show == "unwatched" { return "\(n) unwatched" }
        return total == 1 ? "1 title" : "\(n) titles"
    }

    var body: some View {
        ZStack {
            MXStage(tint: Color(hex: 0x2a1a12), anchor: UnitPoint(x: 0.84, y: 0))
            ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 30) {
                    VStack(alignment: .leading, spacing: 22) {
                        MXPageHeader(title: TvLibraryScreen.name(kind), note: note)
                        HStack(spacing: 14) {
                            control(.show, "Show", value: TvLibraryScreen.showOptions.first(where: { $0.id == show })?.title ?? "", open: openShow)
                            if !isCollections && !genres.isEmpty {
                                control(.genre, "Genre", value: genre.isEmpty ? "All genres" : genre, open: openGenre)
                            }
                            control(.sort, "Sort", value: sortTitle, open: openSort)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)   // the section spans the screen, so Up/Down find it from anywhere
                    .focusSection()
                    .id("walltop")

                    if !loaded {
                        ProgressView().tint(.white).scaleEffect(1.6)
                            .frame(maxWidth: .infinity).padding(.top, 220)
                    } else if shown.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text(emptyTitle).font(MX.display(40, .bold)).foregroundStyle(MX.fog)
                            Text("Try a different Show, Genre or Sort.").font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                        }
                        .padding(.top, 120)
                    } else {
                        LazyVGrid(columns: cols, alignment: .leading, spacing: 44) {
                            ForEach(Array(shown.enumerated()), id: \.element.id) { idx, it in
                                PosterCard(store: store, item: it, caption: true,
                                           badge: badge(it), width: MX.wallW,
                                           onFocus: { if !inWall { inWall = true } }, select: { open(it) },
                                           menu: { menu(it) })
                                    .onAppear { if idx >= shown.count - 18 { loadMore() } }
                            }
                        }
                        .opacity(loading && items.count <= 60 ? 0.45 : 1)
                        .animation(.easeOut(duration: 0.2), value: loading)
                        .focusSection()
                    }
                }
                .padding(.horizontal, MX.inset)
                .padding(.top, MX.pageTop)
                .padding(.bottom, 70)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            // Back from down among the titles returns to the top of the wall first
            .onExitCommand(perform: inWall ? {
                withAnimation(.easeInOut(duration: 0.35)) { proxy.scrollTo("walltop", anchor: .bottom) }
                inWall = false
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { focus = .show }
            } : nil)
            }
        }
        .ignoresSafeArea()
        .onChange(of: focus) { _, f in if f != nil { inWall = false } }
        .task(id: "\(show)|\(genre)|\(sort)") {
            let q = "\(show)|\(genre)|\(sort)"
            guard shownFor != q || items.isEmpty else { return }
            await reload()
            if !Task.isCancelled { shownFor = q }
        }
        .task {
            guard !opened else { return }           // back from a title: stay where the viewer was
            opened = true
            if nav.claimFocus { focus = .show }
            genres = await store.genres(kind)
            await debugScene()
        }
    }

    private var sortTitle: String {
        let opts = isCollections ? TvLibraryWall.collSorts : TvLibraryWall.sorts
        return opts.first(where: { $0.id == (isCollections ? collSort : sort) })?.title ?? ""
    }
    private var emptyTitle: String {
        if show == "unwatched" { return "You have seen everything here" }
        return isCollections ? "No collections here yet" : "Nothing here yet"
    }

    private func control(_ c: Control, _ label: String, value: String, open: @escaping () -> Void) -> some View {
        FocusButton(select: open) { f in MXDropdownLabel(label: label, value: value, focused: f) }
            .focused($focus, equals: c)
    }

    private func badge(_ it: Item) -> String? {
        guard isCollections || it.isCollection == true, let c = it.count, c > 0 else { return nil }
        return c == 1 ? "1 TITLE" : "\(c) TITLES"
    }

    private func open(_ it: Item) {
        if isCollections { nav.path.append(.collection(it.id)) } else { nav.open(it) }
    }

    @ViewBuilder private func menu(_ it: Item) -> some View {
        if isCollections || it.isCollection == true {
            Button { open(it) } label: { Label("Open", systemImage: "square.stack") }
        } else {
            itemMenu(store, it, onPlay: { nav.play(it) }, onOpen: { nav.open(it) })
        }
    }

    // ── Dropdowns ───────────────────────────────────────────────────────────
    private func openShow() {
        panel.present(TvLibraryScreen.name(kind), options: TvLibraryScreen.showOptions, selected: show,
                      onClose: { focus = .show }) { show = $0 }
    }
    private func openGenre() {
        let opts = [MXOption(id: "", title: "All genres")] + genres.map { MXOption(id: $0, title: $0) }
        panel.present("Genre", options: opts, selected: genre, onClose: { focus = .genre }) { genre = $0 }
    }
    private func openSort() {
        if isCollections {
            panel.present("Sort", options: TvLibraryWall.collSorts, selected: collSort, onClose: { focus = .sort }) { collSort = $0 }
        } else {
            panel.present("Sort", options: TvLibraryWall.sorts, selected: sort, onClose: { focus = .sort }) { sort = $0 }
        }
    }

    // ── Data ────────────────────────────────────────────────────────────────
    private func reload() async {
        stamp += 1
        let mine = stamp
        loading = true
        ended = false
        if isCollections {
            let all = await store.collections(kind)
            guard mine == stamp else { return }
            items = all; total = all.count; ended = true
        } else {
            let r = await store.library(kind, sort: sort, genre: genre, unwatched: show == "unwatched", start: 0)
            guard mine == stamp else { return }
            items = unique(r?.items ?? [], after: [])
            total = r?.total ?? items.count
            ended = sort == "random" || items.count >= total || (r?.items ?? []).isEmpty
        }
        loaded = true
        loading = false
    }

    private func loadMore() {
        guard loaded, !loading, !ended, !isCollections else { return }
        loading = true
        let mine = stamp
        let start = items.count
        Task {
            let r = await store.library(kind, sort: sort, genre: genre, unwatched: show == "unwatched", start: start)
            guard mine == stamp else { return }
            let more = unique(r?.items ?? [], after: items)
            items += more
            if more.isEmpty || items.count >= total { ended = true }
            loading = false
        }
    }

    /// A wall never shows the same card twice (a title can sit in two of a library's folders).
    private func unique(_ new: [Item], after old: [Item]) -> [Item] {
        var seen = Set(old.map(\.id))
        return new.filter { !$0.id.isEmpty && seen.insert($0.id).inserted }
    }

    private func debugScene() async {
        guard TvDebug.demo else { return }
        try? await Task.sleep(nanoseconds: 2_500_000_000)
        if TvDebug.sceneIs("wallmenu") { openShow() }
        if TvDebug.sceneIs("wallgenre") { openGenre() }
    }
}
#endif
