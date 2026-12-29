#if os(tvOS)
import SwiftUI

// ─── Universes: the wall ─────────────────────────────────────────────────────
// Every universe as one wide card with its own logo. One Sort dropdown, top right.
struct TvUniversesScreen: View {
    static let cardW: CGFloat = 450                 // four across, margin to margin
    static let cardH: CGFloat = 253
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @EnvironmentObject var panel: TvPanelModel
    @State private var items: [UniverseCard] = []
    @State private var loaded = false
    @State private var sort = TvDebug.demo ? "featured" : (UserDefaults.standard.string(forKey: "tvUniSort") ?? "featured")
    @FocusState private var sortFocus: Bool

    private let cols = Array(repeating: GridItem(.fixed(TvUniversesScreen.cardW), spacing: 34), count: 4)

    private var sorts: [MXOption] {
        var o = [MXOption(id: "featured", title: "Featured")]
        if items.contains(where: { ($0.lastWatched ?? 0) > 0 }) { o.append(MXOption(id: "recent", title: "Recently watched")) }
        o.append(MXOption(id: "biggest", title: "Biggest"))
        o.append(MXOption(id: "title", title: "A to Z"))
        o.append(MXOption(id: "newest", title: "Newest"))
        return o
    }

    private var shown: [UniverseCard] {
        switch sort {
        case "recent": return items.sorted { ($0.lastWatched ?? 0) > ($1.lastWatched ?? 0) }
        case "biggest": return items.sorted { ($0.count ?? 0) > ($1.count ?? 0) }
        case "title": return items.sorted { ($0.name ?? "").localizedCaseInsensitiveCompare($1.name ?? "") == .orderedAscending }
        case "newest": return items.sorted { ($0.yearTo ?? 0) > ($1.yearTo ?? 0) }
        default: return items
        }
    }

    var body: some View {
        ZStack {
            MXStage(tint: Color(hex: 0x14224a), anchor: UnitPoint(x: 0.16, y: 0))
            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6)
            } else if items.isEmpty {
                VStack(spacing: 18) {
                    Text("No universes yet").font(MX.display(44, .bold)).foregroundStyle(MX.fog)
                    Text("Universes are made in Marquee on the web, then appear here.")
                        .font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                }
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 40) {
                        HStack(alignment: .bottom) {
                            MXPageHeader(title: "Universes", note: "\(items.count) " + (items.count == 1 ? "universe" : "universes"))
                            Spacer()
                            FocusButton(select: openSort) { f in
                                MXDropdownLabel(label: "Sort", value: sorts.first(where: { $0.id == sort })?.title ?? "Featured", focused: f)
                            }
                            .focused($sortFocus)
                        }
                        .focusSection()
                        LazyVGrid(columns: cols, alignment: .leading, spacing: 40) {
                            ForEach(shown) { u in
                                FocusButton(select: { nav.path.append(.universe(u.id)) }) { f in card(u, f) }
                            }
                        }
                        .focusSection()
                    }
                    .padding(.horizontal, MX.inset)
                    .padding(.top, MX.pageTop)
                    .padding(.bottom, 70)
                }
            }
        }
        .ignoresSafeArea()
        .task {
            if let c = store.cached("/api/universes", UniversesResp.self) { items = c.items ?? []; loaded = !items.isEmpty }
            let fresh = await store.universes()
            if !fresh.isEmpty || !loaded { items = fresh }
            loaded = true
            if !sorts.contains(where: { $0.id == sort }) { sort = "featured" }
            if TvDebug.sceneIs("universesort") {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                openSort()
            }
        }
    }

    private func openSort() {
        panel.present("Sort", options: sorts, selected: sort, onClose: { sortFocus = true }) { id in
            sort = id
            if !TvDebug.demo { UserDefaults.standard.set(id, forKey: "tvUniSort") }
        }
    }

    private func card(_ u: UniverseCard, _ f: Bool) -> some View {
        let acc = Color(cssHex: u.accent) ?? MX.brand
        return ZStack(alignment: .bottomLeading) {
            RemoteImage(url: TvSetArt.card(store, u.art), maxPixel: 1200) {
                LinearGradient(colors: [acc.opacity(0.7), MX.ink], startPoint: .topLeading, endPoint: .bottomTrailing)
            }
            .frame(width: TvUniversesScreen.cardW, height: TvUniversesScreen.cardH).clipped()
            LinearGradient(stops: [.init(color: MX.stage.opacity(0.96), location: 0),
                                   .init(color: MX.stage.opacity(0.55), location: 0.4),
                                   .init(color: MX.stage.opacity(0), location: 0.76)],
                           startPoint: .bottom, endPoint: .top)
            VStack(alignment: .leading, spacing: 12) {
                MXLogo(url: store.imageURL(u.logo), title: u.name ?? "", width: 300, height: 84,
                       font: MX.display(34, .heavy), maxPixel: 700, invert: u.logoInvert == true)
                Text(meta(u)).font(MX.body(22, .bold)).foregroundStyle(Color(hex: 0xe6e2f2)).lineLimit(1)
            }
            .padding(.leading, 30).padding(.bottom, 26)
        }
        .frame(width: TvUniversesScreen.cardW, height: TvUniversesScreen.cardH)
        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .mxFocus(f, radius: 26, scale: 1.04)
    }

    private func meta(_ u: UniverseCard) -> String {
        var parts: [String] = []
        let films = u.movieCount ?? 0, series = u.showCount ?? 0
        if films == 0 && series > 0 { parts.append("\(series) series") }
        else if let c = u.count { parts.append(c == 1 ? "1 title" : "\(c) titles") }
        if let y = TvSetArt.years(u.yearFrom, u.yearTo) { parts.append(y) }
        if let x = u.crossovers, x > 0 { parts.append(x == 1 ? "1 crossover" : "\(x) crossovers") }
        return parts.joined(separator: " · ")
    }
}

enum TvSetArt {
    /// A backdrop for a card: the 1280-wide copy where the server can make one (cards only;
    /// the page behind a universe keeps the full-size original).
    @MainActor static func card(_ store: TvStore, _ path: String?) -> URL? {
        guard var p = path, !p.isEmpty else { return nil }
        if p.hasPrefix("/img?") {
            if p.contains("fx=") { if !p.contains("&w=") { p += "&w=1280" } }
            else { p = p.replacingOccurrences(of: "t=art&", with: "t=artmed&") }
        } else if p.hasPrefix("https://image.tmdb.org/t/p/original/") {
            p = p.replacingOccurrences(of: "/t/p/original/", with: "/t/p/w1280/")
        }
        return store.imageURL(p)
    }
    /// "2027-03-14" as "14 March 2027"; anything unexpected is handed back untouched.
    static func day(_ air: String?) -> String? {
        guard let air, air.count >= 10 else { return air }
        let inF = DateFormatter(); inF.dateFormat = "yyyy-MM-dd"; inF.locale = Locale(identifier: "en_US_POSIX")
        guard let d = inF.date(from: String(air.prefix(10))) else { return air }
        let out = DateFormatter(); out.dateStyle = .long; out.timeStyle = .none
        return out.string(from: d)
    }
    static func years(_ a: Int?, _ b: Int?) -> String? {
        guard let a else { return b.map(String.init) }
        if let b, b != a { return "\(a)–\(b)" }
        return String(a)
    }
}

// ─── A universe, or a collection ─────────────────────────────────────────────
// The franchise's own logo over its artwork, then everything in it in watch order. Where shows
// cross over, the event is ONE row: its parts as numbered posters in the order to watch them,
// then where each show carries on.
struct TvSetScreen: View {
    let id: String
    let kind: String      // "collection" | "universe"
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel

    @State private var detail: SetDetail?
    @State private var loaded = false
    @State private var order = "release"
    @State private var busy = false
    @State private var view = "timeline"
    @FocusState private var focus: Field?
    enum Field: Hashable { case play, shuffle, part(String) }

    private let wall = MX.wallCols

    private var members: [Item] {
        let e = detail?.episodes ?? []
        return e.isEmpty ? (detail?.items ?? []) : e
    }
    private var events: [Crossover] { kind == "universe" ? (detail?.crossovers ?? []).filter { !($0.parts ?? []).isEmpty } : [] }
    private var owned: [Item] { members.filter { $0.missing != true && !$0.id.isEmpty } }

    // ── The order comes from the server ─────────────────────────────────────
    // The server places the crossover events inline, anchors the chapters and numbers the
    // path, so the TV, the phone and the web all show ONE agreed order. This page groups
    // that order into chapters and the runs between events; it never re-sorts it.
    private enum Segment: Identifiable {
        case era(Era, Int)
        case run(String, [Item], Bool)          // key, rows, true when it opens a chapter
        case event(Crossover)
        var id: String {
            switch self {
            case .era(_, let i): return "e\(i)"
            case .run(let k, _, _): return "r" + k
            case .event(let e): return "x-" + e.id
            }
        }
    }

    private var eras: [Era] { detail?.eras ?? [] }
    private var pathLength: Int { detail?.pathLength ?? members.filter { $0.step != nil }.count }
    private var accent: Color { Color(cssHex: detail?.accent) ?? MX.brand }

    private var segments: [Segment] {
        let byId = Dictionary(events.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var out: [Segment] = []
        var buf: [Item] = []
        var n = 0
        var era = -1
        var opens = false
        func flush() {
            guard !buf.isEmpty else { return }
            out.append(.run("\(era)-\(n)", buf, opens))
            n += 1; buf = []; opens = false
        }
        for it in members {
            if !eras.isEmpty, let e = it.era, e != era {
                flush()
                era = e
                if e >= 0 && e < eras.count { out.append(.era(eras[e], e)); opens = true }
            }
            if it.isEvent == true {                 // the event's own row, where the server put it
                flush()
                if let ev = it.event.flatMap({ byId[$0] }) { out.append(.event(ev)) }
                continue
            }
            buf.append(it)
        }
        flush()
        return out
    }

    // The other way to read a universe: the franchises inside it, each with its own films.
    private var collections: [SetGridEntry] {
        (detail?.grid ?? []).filter { $0.type == "collection" && !($0.items ?? []).isEmpty }
    }
    private var singles: [SetGridEntry] { (detail?.grid ?? []).filter { $0.type != "collection" } }
    private var canBrowse: Bool { kind == "universe" && !collections.isEmpty }
    private var hasTimeline: Bool { !eras.isEmpty || !events.isEmpty }
    private var showTimeline: Bool { hasTimeline && !(view == "collections" && canBrowse) }

    var body: some View {
        ZStack {
            MXStage(tint: (Color(cssHex: detail?.accent) ?? MX.seed).opacity(0.35), anchor: UnitPoint(x: 0.2, y: 0))
            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6)
            } else if detail == nil || members.isEmpty {
                VStack(spacing: 18) {
                    Text("Nothing here yet").font(MX.display(44, .bold)).foregroundStyle(MX.fog)
                    Text("This set has no titles in your library.").font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                }
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 44) {
                        header
                        if showTimeline {
                            ForEach(segments) { seg in
                                switch seg {
                                case .era(let e, let i): eraHead(e, i)
                                case .run(_, let rows, let opens): runRail(rows, opens: opens)
                                case .event(let ev): eventRow(ev)
                                }
                            }
                        } else if view == "collections" && canBrowse {
                            collectionsView
                        } else {
                            LazyVGrid(columns: wall, alignment: .leading, spacing: 44) {
                                ForEach(members) { it in entryCard(it, width: MX.wallW) }
                            }
                            .padding(.horizontal, MX.inset)
                            .focusSection()
                        }
                        Color.clear.frame(height: 40)
                    }
                    .background(alignment: .top) { backdrop }
                    .overlay(alignment: .topLeading) { MXBackChip() }
                }
            }
        }
        .ignoresSafeArea()
        .modifier(ThemeMusic(kind: kind, id: id, here: nav.path.last == (kind == "universe" ? .universe(id) : .collection(id))))
        .task { await load(first: true) }
    }

    // ── Header ──────────────────────────────────────────────────────────────
    // A full hero, like a title page: the backdrop at full strength, a big logo, the line of
    // facts, the description, then the buttons. It fills most of the first screen and the first
    // row shows beneath it.
    private var header: some View {
        VStack(alignment: .leading, spacing: 20) {
            MXLogo(url: store.imageURL(detail?.logo), title: detail?.name ?? detail?.title ?? "",
                   width: 660, height: 220, font: MX.display(76, .heavy),
                   maxPixel: 1400, invert: detail?.logoInvert == true)
            // one line of facts. The page does not label itself "Universe" or "Collection":
            // the Back chip already says where you came from.
            Text(metaLine).foregroundStyle(Color(hex: 0xdcd8ea))
                .font(MX.body(26, .bold)).lineLimit(1)
            if let sum = detail?.summary, !sum.isEmpty {
                Text(sum)
                    .font(MX.body(26, .medium)).lineSpacing(7)
                    .foregroundStyle(Color(hex: 0xd2cee0))
                    .lineLimit(3)
                    .frame(width: 860, alignment: .topLeading)
            }
            HStack(spacing: 16) {
                FocusButton(select: playPrimary) { f in
                    MXActionLabel(title: primaryTitle, icon: "play.fill", primary: true, focused: f)
                }
                .focused($focus, equals: .play)
                .padding(.trailing, 10)
                if owned.count > 1 {
                    FocusButton(select: shuffle) { f in MXActionLabel(title: "Shuffle", icon: "shuffle", focused: f) }
                        .focused($focus, equals: .shuffle)
                }
                if canBrowse {
                    MXDropdown(label: "View", title: "View",
                               options: [MXOption(id: "timeline", title: "Timeline", icon: "list.number",
                                                  detail: "Everything in the order to watch it"),
                                         MXOption(id: "collections", title: "Collections", icon: "square.stack",
                                                  detail: "The franchises inside, and the films in each")],
                               selected: view, height: MX.heroH) { v in view = v }
                    .padding(.leading, 12)
                }
                if detail?.hasChrono == true {
                    MXDropdown(label: "Order", title: "Order",
                               options: [MXOption(id: "release", title: "Release", detail: "The order they came out"),
                                         MXOption(id: "chrono", title: "Story", detail: "The order the story happens")],
                               selected: order, height: MX.heroH) { o in
                        guard o != order else { return }
                        order = o
                        Task { await load(first: false) }
                    }
                    .padding(.leading, 12)
                }
            }
            .disabled(busy)
            .padding(.top, 8)
        }
        .padding(.leading, MX.inset)
        .frame(width: MX.screenW, height: 800, alignment: .bottomLeading)
        .focusSection()
    }

    private var metaLine: String {
        var parts: [String] = []
        let films = detail?.movieCount ?? 0, series = detail?.showCount ?? 0
        if films > 0 { parts.append(films == 1 ? "1 film" : "\(films) films") }
        if series > 0 { parts.append("\(series) series") }
        if parts.isEmpty { parts.append(members.count == 1 ? "1 title" : "\(members.count) titles") }
        if let y = TvSetArt.years(detail?.yearFrom, detail?.yearTo) { parts.append(y) }
        if let n = detail?.missingCount, n > 0 { parts.append("\(n) to get") }
        return parts.joined(separator: " · ")
    }

    private var primaryTitle: String {
        guard let up = detail?.upNext, !up.id.isEmpty else { return "Play" }
        var s = "Continue · " + up.name
        if up.isFilm != true, let sub = up.sub, !sub.isEmpty, sub != "Film" { s += " " + sub }
        return s
    }

    @ViewBuilder private var backdrop: some View {
        ZStack {
            RemoteImage(url: store.imageURL(detail?.art), maxPixel: 3840) { Color.clear }
                .frame(width: MX.screenW, height: MX.screenH).clipped()
            // a dark backing under the words, so bright artwork never fights them
            LinearGradient(stops: [.init(color: MX.stage.opacity(0.97), location: 0),
                                   .init(color: MX.stage.opacity(0.82), location: 0.34),
                                   .init(color: MX.stage.opacity(0.1), location: 0.66),
                                   .init(color: MX.stage.opacity(0), location: 1)],
                           startPoint: .leading, endPoint: .trailing)
        }
        .frame(width: MX.screenW, height: MX.screenH)
        // the picture melts into the page where the rows begin
        .mask(LinearGradient(stops: [.init(color: .black, location: 0),
                                     .init(color: .black, location: 0.46),
                                     .init(color: .black.opacity(0.1), location: 0.76),
                                     .init(color: .black.opacity(0), location: 1)],
                             startPoint: .top, endPoint: .bottom))
    }

    // ── A chapter of the story ──────────────────────────────────────────────
    // An era is anchored by the server to the title it OPENS at, so the chapters re-cut
    // themselves when you switch between release and story order.
    private func eraHead(_ e: Era, _ i: Int) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("CHAPTER \(i + 1) OF \(eras.count)")
                .font(MX.display(18, .bold)).tracking(3.6).foregroundStyle(MX.brandSoft)
            Text(e.name ?? "").font(MX.display(46, .heavy)).foregroundStyle(MX.fog).lineLimit(1)
            HStack(spacing: 14) {
                if let sub = e.sub, !sub.isEmpty {
                    Text(sub).foregroundStyle(MX.fog400)
                    Text("·").foregroundStyle(MX.fog600)
                }
                Text(eraNote(e)).foregroundStyle(MX.fog600)
            }
            .font(MX.body(23, .semibold)).lineLimit(1)
            Rectangle()
                .fill(LinearGradient(colors: [accent.opacity(0.95), accent.opacity(0)],
                                     startPoint: .leading, endPoint: .trailing))
                .frame(width: 560, height: 3)
                .padding(.top, 8)
        }
        .padding(.leading, MX.inset)
        .padding(.top, 18)
    }

    private func eraNote(_ e: Era) -> String {
        var p: [String] = []
        if let f = e.films, f > 0 { p.append(f == 1 ? "1 film" : "\(f) films") }
        if let sh = e.shows, sh > 0 { p.append(sh == 1 ? "1 series" : "\(sh) series") }
        if p.isEmpty, let c = e.count { p.append(c == 1 ? "1 step" : "\(c) steps") }
        return p.joined(separator: " · ")
    }

    // ── A run of films and seasons ──────────────────────────────────────────
    // The first run of a chapter needs no heading of its own; the chapter above it is the
    // heading. A later run is what the story does after a crossover, so it says so.
    private func runRail(_ items: [Item], opens: Bool) -> some View {
        let ys = items.compactMap(\.year)
        let span = TvSetArt.years(ys.min(), ys.max()) ?? ""
        return VStack(alignment: .leading, spacing: 20) {
            if !opens {
                HStack(alignment: .firstTextBaseline, spacing: 18) {
                    MXRowTitle(text: span.isEmpty ? "Then" : span)
                    Text(runNote(items)).font(MX.body(22, .semibold)).foregroundStyle(MX.fog500)
                }
                .padding(.leading, MX.inset)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 34) {
                    ForEach(items) { it in entryCard(it, width: 200) }
                }
                .padding(.horizontal, MX.inset)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }

    private func runNote(_ items: [Item]) -> String {
        let films = items.filter { $0.isFilm == true || !$0.isShow }.count
        let seasons = items.count - films
        var p: [String] = []
        if films > 0 { p.append(films == 1 ? "1 film" : "\(films) films") }
        if seasons > 0 { p.append(seasons == 1 ? "1 season" : "\(seasons) seasons") }
        return p.joined(separator: " · ")
    }

    private func entryCard(_ it: Item, width: CGFloat) -> some View {
        let gone = it.missing == true
        return FocusCard(select: { nav.open(it) }, onFocus: {}, menu: { entryMenu(it) }) { f in
            VStack(alignment: .leading, spacing: 0) {
                RemoteImage(url: store.imageURL(it.poster) ?? store.img(it.showRk ?? it.id, "thumb"), maxPixel: 720) {
                    ZStack {
                        MX.ink
                        Text(it.name).font(MX.body(18, .semibold)).foregroundStyle(MX.fog500)
                            .padding(14).multilineTextAlignment(.center)
                    }
                }
                .frame(width: width, height: (width * 1.5).rounded()).clipped()
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(alignment: .topLeading) { stepMark(it).padding(10) }
                .overlay(alignment: .bottomLeading) {
                    // Half a season looks exactly like the other half on a wall of posters, so
                    // each half wears its label.
                    if let b = it.badge, it.wholeSeason == false {
                        MXBadge(text: b.uppercased(), fg: .white, bg: Color.black.opacity(0.78))
                            .padding(10)
                    }
                }
                .overlay(alignment: .bottom) {
                    if let p = it.progress, p > 1 { MXProgress(pct: p).padding(.horizontal, 12).padding(.bottom, 10) }
                }
                .mxFocus(f, radius: 16, scale: 1.05)
                Text(entrySub(it))
                    .font(MX.body(20, .bold)).foregroundStyle(MX.fog500).lineLimit(1)
                    .padding(.top, 20)
                Text(it.name)
                    .font(MX.body(23, .bold)).foregroundStyle(MX.fog)
                    .lineLimit(2).multilineTextAlignment(.leading)
                    .frame(width: width, height: 62, alignment: .topLeading)
                    .padding(.top, 4)
                    .opacity(f ? 1 : 0.82)
            }
            .frame(width: width, alignment: .topLeading)
            .opacity(gone ? 0.62 : 1)
        }
    }

    /// Where this row sits on the path: its number, a tick once watched, or why it has no
    /// number at all (you don't own it, or it isn't out yet).
    @ViewBuilder private func stepMark(_ it: Item) -> some View {
        if it.missing == true {
            MXBadge(text: "NOT YOURS", fg: .white, bg: Color.black.opacity(0.72))
        } else if it.unaired == true {
            MXBadge(text: "NOT OUT YET", fg: MX.stage, bg: MX.gold)
        } else if let n = it.step {
            let done = it.seen == true
            Group {
                if done {
                    Image(systemName: "checkmark").font(MX.body(22, .heavy)).foregroundStyle(MX.stage)
                } else {
                    Text(String(n)).font(MX.display(22, .heavy)).foregroundStyle(.white)
                }
            }
            .frame(width: 46, height: 46)
            .background(Circle().fill(done ? accent : MX.stage.opacity(0.82)))
            .overlay { Circle().strokeBorder(done ? Color.clear : accent.opacity(0.9), lineWidth: 3) }
        }
    }

    private func entrySub(_ it: Item) -> String {
        if it.missing == true { return "Not in your library" }
        if it.unaired == true, let a = TvSetArt.day(it.air) { return "Out " + a }
        if it.isSeason == true {
            // The server says which stretch of the season this is ("Season 2 · up to episode 18",
            // "Finish Season 2"), because a season cut by a crossover is two rows, not one.
            var s = it.headline ?? it.sub ?? "Season \(it.season ?? 1)"
            if let n = it.epCount, n > 0 { s += " · \(n) ep" }
            return s
        }
        var p: [String] = []
        if it.isShow { p.append("Series") } else if detail?.showCount ?? 0 > 0 { p.append("Film") }
        if let y = it.year { p.append(String(y)) }
        return p.joined(separator: " · ")
    }

    @ViewBuilder private func entryMenu(_ it: Item) -> some View {
        if it.missing != true && !it.isShow {
            itemMenu(store, it, onPlay: { nav.play(it) }, onOpen: { nav.open(it) })
        } else {
            Button { nav.open(it) } label: { Label("Details", systemImage: "info.circle") }
        }
    }

    // ── A crossover event ───────────────────────────────────────────────────
    // One row for the whole event, inset so it reads as a detour off the main path. Its parts
    // are in the order to watch them. A part that is a film or a whole season ALSO has its own
    // numbered place on the timeline, and says which — so declaring an event never hides a film.
    private func eventRow(_ ev: Crossover) -> some View {
        let parts = ev.parts ?? []
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 14) {
                Text(ev.crossFranchise == true ? "CROSSOVER · TWO FRANCHISES MEET" : "CROSSOVER EVENT")
                    .font(MX.display(18, .bold)).tracking(3.6).foregroundStyle(MX.brandSoft)
            }
            HStack(alignment: .firstTextBaseline, spacing: 18) {
                Text(ev.name ?? "Crossover").font(MX.display(44, .heavy)).foregroundStyle(MX.fog).lineLimit(1)
                Text(eventMeta(ev)).font(MX.body(24, .semibold)).foregroundStyle(MX.fog500).lineLimit(1)
            }
            if let where_ = eventWhere(ev) {
                Text(where_)
                    .font(MX.body(23, .medium)).lineSpacing(5).foregroundStyle(MX.fog400)
                    .frame(width: 1180, alignment: .topLeading)
                    .padding(.top, 6)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 34) {
                    ForEach(Array(parts.enumerated()), id: \.offset) { i, p in
                        partCard(ev, p, i + 1)
                    }
                    let next = carriesOn(ev)
                    if !next.isEmpty {
                        Rectangle().fill(Color.white.opacity(0.12)).frame(width: 2, height: 300).padding(.horizontal, 6)
                        ForEach(Array(next.enumerated()), id: \.offset) { _, p in carryCard(p) }
                    }
                }
                .padding(.trailing, MX.inset)
                .padding(.top, 24)
            }
            .scrollClipDisabled()
        }
        .padding(.leading, 34)
        .padding(.vertical, 26)
        .background(alignment: .leading) {
            HStack(spacing: 0) {
                Rectangle().fill(accent.opacity(0.85)).frame(width: 5)
                LinearGradient(colors: [accent.opacity(0.14), .clear], startPoint: .leading, endPoint: .trailing)
            }
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .padding(.leading, MX.inset)
        .focusSection()
    }

    private func eventMeta(_ ev: Crossover) -> String {
        var bits: [String] = []
        if let y = ev.year { bits.append(String(y)) }
        let n = ev.parts?.count ?? 0
        bits.append(n == 1 ? "1 part" : "\(n) parts · watch in this order")
        if let have = ev.ownedCount, let all = ev.count, all > have { bits.append("\(all - have) missing") }
        return bits.joined(separator: " · ")
    }

    /// Where the event sits and why, in the server's own words.
    private func eventWhere(_ ev: Crossover) -> String? {
        var bits: [String] = []
        if let a = ev.after, !a.isEmpty { bits.append("Watch it after " + a + ".") }
        if let n = ev.note, !n.isEmpty { bits.append(n) }
        return bits.isEmpty ? nil : bits.joined(separator: " ")
    }

    /// Each show in the event, once: where it picks up after the crossover.
    private func carriesOn(_ ev: Crossover) -> [CrossoverPart] {
        var seen = Set<String>()
        return (ev.parts ?? []).filter { p in
            guard p.missing != true, p.kind == "episode", let rk = p.showRk, !rk.isEmpty else { return false }
            return seen.insert(rk).inserted
        }
    }

    private func partCard(_ ev: Crossover, _ p: CrossoverPart, _ n: Int) -> some View {
        let gone = (p.missing == true) || (p.id ?? "").isEmpty
        let name = p.title ?? p.epTitle ?? p.show ?? ""
        return FocusButton(select: { openPart(p) }) { f in
            VStack(alignment: .leading, spacing: 0) {
                RemoteImage(url: store.imageURL(p.poster) ?? p.showRk.flatMap { store.img($0, "thumb") }, maxPixel: 720) {
                    ZStack {
                        MX.ink
                        Text(p.show ?? p.title ?? "").font(MX.body(18, .semibold)).foregroundStyle(MX.fog500)
                            .padding(14).multilineTextAlignment(.center)
                    }
                }
                .frame(width: 200, height: 300).clipped()
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(alignment: .topLeading) {
                    Text(String(n)).font(MX.display(22, .heavy)).foregroundStyle(.white)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(MX.stage.opacity(0.8)))
                        .overlay { Circle().strokeBorder(MX.brandSoft, lineWidth: 3) }
                        .padding(12)
                }
                .overlay(alignment: .bottomTrailing) {
                    // a film or a season also stands on the path in its own right
                    if let st = p.step { MXBadge(text: "STEP \(st)", fg: MX.stage, bg: MX.fog300).padding(10) }
                    else if gone { MXBadge(text: "NOT YOURS", fg: .white, bg: Color.black.opacity(0.72)).padding(10) }
                }
                .mxFocus(f, radius: 16, scale: 1.05)
                Text(p.sub ?? partKind(p)).font(MX.body(20, .bold)).foregroundStyle(MX.brandSoft).lineLimit(1)
                    .padding(.top, 20)
                Text(gone ? (name.isEmpty ? "Not in your library" : name) : name)
                    .font(MX.body(23, .bold)).foregroundStyle(MX.fog)
                    .lineLimit(2).multilineTextAlignment(.leading)
                    .frame(width: 200, height: 62, alignment: .topLeading)
                    .padding(.top, 4)
            }
            .frame(width: 200, alignment: .topLeading)
            .opacity(gone ? 0.5 : 1)
        }
        .focused($focus, equals: .part("\(ev.id)|\(n)"))
    }

    private func partKind(_ p: CrossoverPart) -> String {
        switch p.kind {
        case "film": return "Film"
        case "season": return p.season.map { "Season \($0)" } ?? "Season"
        default: return "Episode"
        }
    }

    /// An episode plays. A film or a whole season opens its page, where the rest of it is.
    private func openPart(_ p: CrossoverPart) {
        guard let pid = p.id, !pid.isEmpty, p.missing != true else { return }
        if p.kind == "episode" { nav.playing = PlayTarget(id: pid, showId: p.showRk) }
        else { nav.path.append(.detail(p.showRk ?? pid)) }
    }

    private func carryCard(_ p: CrossoverPart) -> some View {
        FocusButton(select: { if let rk = p.showRk { nav.path.append(.detail(rk)) } }) { f in
            VStack(alignment: .leading, spacing: 0) {
                RemoteImage(url: store.imageURL(p.poster) ?? p.showRk.flatMap { store.img($0, "thumb") }, maxPixel: 720) { MX.ink }
                    .frame(width: 200, height: 300).clipped()
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .mxFocus(f, radius: 16, scale: 1.05)
                Text(p.season.map { "Season \($0) continues" } ?? "Continues")
                    .font(MX.body(20, .bold)).foregroundStyle(MX.fog500).lineLimit(1)
                    .padding(.top, 20)
                Text(p.show ?? "")
                    .font(MX.body(23, .bold)).foregroundStyle(MX.fog)
                    .lineLimit(2).multilineTextAlignment(.leading)
                    .frame(width: 200, height: 62, alignment: .topLeading)
                    .padding(.top, 4)
            }
            .frame(width: 200, alignment: .topLeading)
            .opacity(f ? 1 : 0.72)
        }
    }

    // ── The Collections view ────────────────────────────────────────────────
    // The same universe read the other way: each franchise inside it as its own rail, opening
    // with the franchise's own poster (which opens its page) and then the films in it. Films
    // that belong to no franchise come last, in one rail.
    @ViewBuilder private var collectionsView: some View {
        ForEach(collections) { c in
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .firstTextBaseline, spacing: 18) {
                    MXRowTitle(text: c.title ?? "Collection")
                    Text(collNote(c)).font(MX.body(22, .semibold)).foregroundStyle(MX.fog500)
                }
                .padding(.leading, MX.inset)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 34) {
                        gridCard(poster: c.poster, title: c.title ?? "", sub: "Open the collection",
                                 width: 200, dim: false) { nav.path.append(.collection(c.id)) }
                        ForEach(c.items ?? []) { f in
                            gridCard(poster: f.poster, title: f.name, sub: f.year.map(String.init) ?? "Film",
                                     width: 200, dim: false) { nav.path.append(.detail(f.id)) }
                        }
                    }
                    .padding(.horizontal, MX.inset)
                }
                .scrollClipDisabled()
            }
            .focusSection()
        }
        if !singles.isEmpty {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .firstTextBaseline, spacing: 18) {
                    MXRowTitle(text: "On their own")
                    Text(singles.count == 1 ? "1 title" : "\(singles.count) titles")
                        .font(MX.body(22, .semibold)).foregroundStyle(MX.fog500)
                }
                .padding(.leading, MX.inset)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 34) {
                        ForEach(singles) { t in
                            gridCard(poster: t.poster, title: t.title ?? "", 
                                     sub: (t.kind == "show" ? "Series" : "Film") + (t.year.map { " · \($0)" } ?? ""),
                                     width: 200, dim: false) { nav.path.append(.detail(t.id)) }
                        }
                    }
                    .padding(.horizontal, MX.inset)
                }
                .scrollClipDisabled()
            }
            .focusSection()
        }
    }

    private func collNote(_ c: SetGridEntry) -> String {
        let have = c.have ?? (c.items ?? []).count
        guard let all = c.count, all > have else { return have == 1 ? "1 film" : "\(have) films" }
        return "\(have) of \(all) films"
    }

    private func gridCard(poster: String?, title: String, sub: String, width: CGFloat,
                          dim: Bool, select: @escaping () -> Void) -> some View {
        FocusButton(select: select) { f in
            VStack(alignment: .leading, spacing: 0) {
                RemoteImage(url: store.imageURL(poster), maxPixel: 720) {
                    ZStack {
                        MX.ink
                        Text(title).font(MX.body(18, .semibold)).foregroundStyle(MX.fog500)
                            .padding(14).multilineTextAlignment(.center)
                    }
                }
                .frame(width: width, height: (width * 1.5).rounded()).clipped()
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .mxFocus(f, radius: 16, scale: 1.05)
                Text(sub).font(MX.body(20, .bold)).foregroundStyle(MX.fog500).lineLimit(1)
                    .padding(.top, 20)
                Text(title)
                    .font(MX.body(23, .bold)).foregroundStyle(MX.fog)
                    .lineLimit(2).multilineTextAlignment(.leading)
                    .frame(width: width, height: 62, alignment: .topLeading)
                    .padding(.top, 4)
                    .opacity(f ? 1 : 0.82)
            }
            .frame(width: width, alignment: .topLeading)
            .opacity(dim ? 0.62 : 1)
        }
    }

    // ── Actions + data ──────────────────────────────────────────────────────
    private func playPrimary() {
        if let up = detail?.upNext, !up.id.isEmpty {
            nav.playing = PlayTarget(id: up.id, showId: up.showRk)
        } else if let first = owned.first {
            start(first, random: false)
        }
    }

    private func shuffle() {
        if let pick = owned.randomElement() { start(pick, random: true) }
    }

    /// A film plays itself. A season plays its next unwatched episode (or any one, on Shuffle).
    private func start(_ it: Item, random: Bool) {
        guard !busy else { return }
        guard it.isShow, let show = it.showRk ?? (it.isSeason == true ? nil : it.id) else {
            nav.playing = PlayTarget(id: it.id)
            return
        }
        if it.isSeason != true && it.showRk != nil {       // one episode (a crossover part)
            nav.playing = PlayTarget(id: it.id, showId: show)
            return
        }
        busy = true
        Task {
            var eps = (await store.seasons(show)).flatMap { $0.episodes ?? [] }
            if let s = it.season, it.isSeason == true { eps = eps.filter { $0.season == s } }
            let pick = random ? eps.randomElement() : (TvStore.upNext(eps) ?? eps.first)
            busy = false
            if let pick, !pick.id.isEmpty { nav.playing = PlayTarget(id: pick.id, showId: show) }
            else { nav.path.append(.detail(show)) }
        }
    }

    private func load(first: Bool) async {
        let d = kind == "universe" ? await store.universe(id, order: order) : await store.collection(id)
        if d != nil || first { detail = d }
        loaded = true
        guard first else { return }
        if let o = d?.order, o == "chrono" { order = o }
        try? await Task.sleep(nanoseconds: 300_000_000)
        focus = .play
        if TvDebug.sceneIs("universex"), let ev = events.first(where: { ($0.parts ?? []).count >= 3 }) ?? events.first {
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            focus = .part("\(ev.id)|2")
        }
    }
}
#endif
