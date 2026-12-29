#if os(tvOS)
import SwiftUI

/// The page heading every browse screen shares: big title, a quiet count beside it.
struct MXPageHeader: View {
    let title: String
    var note: String? = nil
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 20) {
            Text(title).font(MX.display(56, .heavy)).foregroundStyle(MX.fog)
            if let note { Text(note).font(MX.body(24, .semibold)).foregroundStyle(MX.fog500) }
        }
    }
}

// ─── My List ─────────────────────────────────────────────────────────────────
// Everything you saved, in one wall. One dropdown switches between your watchlist, your
// favourites and any lists you made.
struct TvMyListScreen: View {
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @State private var data: MyListResp?
    @State private var loaded = false
    @State private var show = ""

    private struct Shelf: Identifiable { let id: String; let name: String; let items: [Item] }
    private let cols = MX.wallCols

    private var shelves: [Shelf] {
        guard let d = data else { return [] }
        var s: [Shelf] = []
        if !d.watchlist.isEmpty { s.append(Shelf(id: "watchlist", name: "Watchlist", items: d.watchlist)) }
        if !d.favorites.isEmpty { s.append(Shelf(id: "favorites", name: "Favorites", items: d.favorites)) }
        for l in d.lists where !(l.items ?? []).isEmpty {
            s.append(Shelf(id: "list-" + l.id, name: l.name ?? "List", items: l.items ?? []))
        }
        return s
    }
    private var current: Shelf? { shelves.first(where: { $0.id == show }) ?? shelves.first }

    var body: some View {
        ZStack {
            MXStage(tint: Color(hex: 0x1c1638), anchor: UnitPoint(x: 0.84, y: 0))
            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6)
            } else if let shelf = current {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 30) {
                        VStack(alignment: .leading, spacing: 22) {
                            MXPageHeader(title: "My List", note: "\(shelf.items.count) " + (shelf.items.count == 1 ? "title" : "titles"))
                            if shelves.count > 1 {
                                MXDropdown(label: "Show", title: "Show", options: shelves.map { MXOption(id: $0.id, title: $0.name, detail: "\($0.items.count) titles") },
                                           selected: shelf.id) { show = $0 }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)   // the section spans the screen, so Up/Down find it from anywhere
                        .focusSection()
                        LazyVGrid(columns: cols, alignment: .leading, spacing: 44) {
                            ForEach(shelf.items) { it in
                                PosterCard(store: store, item: it, caption: true, width: MX.wallW,
                                           onFocus: {}, select: { nav.open(it) },
                                           menu: { itemMenu(store, it, onPlay: { nav.play(it) }, onOpen: { nav.open(it) }) })
                            }
                        }
                        .focusSection()
                    }
                    .padding(.horizontal, MX.inset)
                    .padding(.top, MX.pageTop)
                    .padding(.bottom, 70)
                }
            } else {
                VStack(spacing: 18) {
                    Text("Nothing saved yet").font(MX.display(44, .bold)).foregroundStyle(MX.fog)
                    Text("Choose My List on any title, or press and hold a poster, and it will wait for you here.")
                        .font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                }
            }
        }
        .ignoresSafeArea()
        .task {
            if let c = store.cached("/api/mylist", MyListResp.self) { data = c; loaded = true }
            if let fresh = await store.myList() { data = fresh }
            loaded = true
        }
    }
}

// ─── Discover ────────────────────────────────────────────────────────────────
// What's new, popular and coming. Every card says what you can do with it.
struct TvDiscoverScreen: View {
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @State private var sections: [DiscoverSection] = []
    @State private var loaded = false

    var body: some View {
        ZStack {
            MXStage(tint: Color(hex: 0x10243a), anchor: UnitPoint(x: 0.7, y: 0))
            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6)
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 44) {
                        MXPageHeader(title: "Discover", note: "New, popular and coming soon")
                            .padding(.leading, MX.inset)
                        ForEach(sections) { s in
                            if !(s.items ?? []).isEmpty {
                                Rail(store: store,
                                     row: Row(id: s.id, title: s.label, kind: nil, style: "poster", accent: nil, items: s.items),
                                     badge: { status($0) },
                                     onFocus: { _ in },
                                     onPlay: { nav.play($0) },
                                     onOpen: { nav.open($0) })
                            }
                        }
                    }
                    .padding(.top, MX.pageTop)
                    .padding(.bottom, 70)
                }
            }
        }
        .ignoresSafeArea()
        .task {
            if let c = store.cached("/api/discover", DiscoverResp.self) { sections = c.sections ?? []; loaded = true }
            let fresh = await store.discover()
            if !fresh.isEmpty { sections = fresh }
            loaded = true
        }
    }

    private func status(_ it: Item) -> String? {
        guard it.missing == true else { return "IN LIBRARY" }
        let st = it.release?.status ?? ""
        if st == "theaters" { return "IN THEATERS" }
        if st == "upcoming" {
            if let l = it.release?.label, !l.isEmpty { return "COMING " + l.uppercased() }
            return "COMING SOON"
        }
        return "REQUEST"
    }
}
#endif
