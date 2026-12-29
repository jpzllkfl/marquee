#if os(tvOS)
import SwiftUI

// ─── Home (and each library's home) ──────────────────────────────────────────
// One hero with Play, My List and More Info. Continue Watching peeks in underneath, so the next
// thing to watch is one click down. Below that: the same rows as phone and desktop. The hero is a
// stage that stays put: whatever card the remote rests on takes it over (see TvStage.swift).
struct TvHomeScreen: View {
    let kind: String?                       // nil = Home; else a library
    var show: Binding<String>? = nil        // a library's Show choice (Featured, All titles, …)
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel

    @State private var rows: [Row] = []
    @State private var heroPool: [Item] = []
    @State private var heroIdx = 0
    @State private var universes: [UniverseCard] = []
    @State private var loaded = false
    @State private var listed: [String: Bool] = [:]
    @State private var requested: [String: Bool] = [:]
    @State private var deep = false         // the remote has moved below the first row
    @State private var browsing = false     // the remote is on a card, so the stage belongs to it
    @State private var stage = TvStageModel()       // held, not watched: only the stage redraws
    @State private var trailer = StageTrailer()
    @AppStorage(TvTrailers.key) private var trailers = "quiet"
    @FocusState private var heroFocus: HeroButton?
    enum HeroButton: Hashable { case play, list, info, show }

    private var hero: Item? { heroPool.isEmpty ? nil : heroPool[heroIdx % heroPool.count] }
    private var shownRows: [Row] { rows.filter { !($0.items ?? []).isEmpty } }

    /// The universe spotlight changes once a day, like on the web.
    private var spotlight: UniverseCard? {
        guard kind == nil else { return nil }
        let pool = universes.filter { !($0.art ?? "").isEmpty }
        guard !pool.isEmpty else { return nil }
        return pool[Int(Date().timeIntervalSince1970 / 86_400) % pool.count]
    }
    /// It sits under the ranked row (or the second row when there is no ranked one).
    private var spotAfter: Int {
        let r = shownRows
        if let i = r.firstIndex(where: { defaultStyle($0) == "top10" }) { return i }
        return min(1, r.count - 1)
    }

    var body: some View {
        ZStack(alignment: .top) {
            MXStage()

            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6).frame(maxHeight: .infinity)
            } else if shownRows.isEmpty && hero == nil {
                unreachable
            } else {
                TvStageBackdrop(stage: stage, trailer: trailer, hero: hero, heroResting: heroFocus != nil,
                                browsing: browsing, active: nav.path.isEmpty)
                ScrollViewReader { proxy in
                    ZStack(alignment: .top) {
                        rail(proxy)
                        top
                    }
                    .onExitCommand(perform: exitAction(proxy))
                }
                StageSoundHint(trailer: trailer)
                    .padding(.trailing, MX.inset)
                    .padding(.top, 150)
                    .frame(width: MX.screenW, alignment: .trailing)
            }
        }
        .ignoresSafeArea()
        .onPlayPauseCommand { if trailer.showing { trailers = trailers == "sound" ? "quiet" : "sound" } }
        .task(id: kind) { await load() }
        .task(id: "\(heroIdx)|\(heroFocus != nil)|\(heroPool.count)") {
            // the hero moves on only while the remote is resting on it, and never cuts a trailer short
            guard heroFocus != nil, heroPool.count > 1, !TvDebug.demo else { return }
            try? await Task.sleep(nanoseconds: 14_000_000_000)
            while trailer.showing, !Task.isCancelled { try? await Task.sleep(nanoseconds: 500_000_000) }
            try? await Task.sleep(nanoseconds: 900_000_000)
            guard !Task.isCancelled, heroFocus != nil, nav.playing == nil, nav.trailer == nil, nav.path.isEmpty else { return }
            withAnimation(.easeInOut(duration: 0.7)) { heroIdx += 1 }
        }
    }

    private func setDeep(_ d: Bool) { if deep != d { deep = d } }

    /// The remote is back on the hero's buttons: the hero has the stage again.
    private func onHero() {
        setDeep(false)
        stage.clear()
        if browsing { withAnimation(.easeInOut(duration: 0.35)) { browsing = false } }
    }
    /// The remote is on something in the rows. The rows come up a little, the hero's buttons step
    /// out, and the row being browsed settles right under the stage.
    private func onRow(_ idx: Int, _ rowId: String, _ it: Item?, _ proxy: ScrollViewProxy) {
        setDeep(idx >= 1)
        if let it { stage.rest(on: it, store: store) }
        withAnimation(.easeInOut(duration: 0.35)) {
            if !browsing { browsing = true }
            proxy.scrollTo(rowId, anchor: UnitPoint(x: 0, y: rowId == "spotlight" ? 0.09 : 0.25))   // the banner is short: keep the row above it out of sight
        }
    }

    // ── Rows ────────────────────────────────────────────────────────────────
    private var rowsTop: CGFloat { browsing ? 640 : 766 }

    private func rail(_ proxy: ScrollViewProxy) -> some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 40) {
                Color.clear.frame(height: 0).id("top")
                ForEach(Array(shownRows.enumerated()), id: \.element.id) { idx, row in
                    Rail(store: store, row: row,
                         debugFocus: TvDebug.sceneIs("rows") && TvDebug.sceneArg == String(idx) ? 1 : nil,
                         onFocus: { onRow(idx, "row:" + row.id, $0, proxy) },
                         onPlay: { play($0) },
                         onOpen: { nav.open($0) })
                        .id("row:" + row.id)
                    if idx == spotAfter, let u = spotlight {
                        spotlightBanner(u) { onRow(idx + 1, "spotlight", Item.of(u), proxy) }.id("spotlight")
                    }
                }
                Color.clear.frame(height: 160)
            }
        }
        .frame(width: MX.screenW, height: MX.screenH - rowsTop)
        // a row that has been passed fades out under the stage instead of being cut off
        .mask(LinearGradient(stops: [.init(color: .black.opacity(0), location: 0),
                                     .init(color: .black, location: 0.06),
                                     .init(color: .black, location: 1)],
                             startPoint: .top, endPoint: .bottom))
        .padding(.top, rowsTop)
    }

    /// Menu/Back from down in the rows returns to the top of the page first. At the top it is
    /// left to the system (go back a page, or leave the app).
    private func exitAction(_ proxy: ScrollViewProxy) -> (() -> Void)? {
        guard deep else { return nil }
        return {
            withAnimation(.easeInOut(duration: 0.35)) { proxy.scrollTo("top", anchor: .top) }
            setDeep(false)              // the hero's buttons can be reached again from the next frame
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { heroFocus = .play }
        }
    }

    // ── Hero ────────────────────────────────────────────────────────────────
    private var top: some View {
        VStack(alignment: .leading, spacing: 22) {
            ZStack(alignment: .bottomLeading) {
                TvStageWords(stage: stage, trailer: trailer, hero: hero, blurb: { heroBlurb($0) }, meta: { metaRow($0) })
                if hero == nil && !browsing {
                    Text(TV_LIBS.first(where: { $0.id == kind })?.name ?? "Home")
                        .font(MX.display(56, .heavy)).foregroundStyle(MX.fog)
                }
            }
            buttons
                // out of sight while a card has the stage, but still one press up from the first row
                .opacity(browsing ? 0.002 : 1)
                .disabled(deep)
        }
        .padding(.leading, MX.inset)
        .padding(.top, browsing ? 238 : 254)
        .frame(width: MX.screenW, alignment: .topLeading)
    }

    private var buttons: some View {
        HStack(spacing: 18) {
            if let h = hero {
                // The first button is always the one thing you can do with this slide.
                FocusButton(select: { primaryAction(h) }, onFocus: { onHero() }) { f in
                    MXActionLabel(title: primaryTitle(h), icon: primaryIcon(h), primary: true, focused: f)
                }
                .focused($heroFocus, equals: .play)
                .padding(.trailing, 10)

                if heroKind(h) == .owned {
                    FocusButton(select: { toggleList(h) }, onFocus: { onHero() }) { f in
                        MXActionLabel(title: inList(h) ? "In My List" : "My List", icon: inList(h) ? "checkmark" : "plus", focused: f)
                    }
                    .focused($heroFocus, equals: .list)
                }
                if heroKind(h) == .owned || heroKind(h) == .requestable {
                    FocusButton(select: { nav.open(h) }, onFocus: { onHero() }) { f in
                        MXActionLabel(title: "More Info", focused: f)
                    }
                    .focused($heroFocus, equals: .info)
                }
            }
            if let show, let kind {
                TvLibraryShowDropdown(kind: kind, show: show, height: MX.heroH).padding(.leading, hero == nil ? 0 : 10)
                    .focused($heroFocus, equals: .show)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)   // the section spans the screen, so Up/Down find it from anywhere
        .focusSection()
        .defaultFocus($heroFocus, .play, priority: .userInitiated)
        .onChange(of: heroFocus) { _, f in if f != nil { onHero() } }
    }

    // A hero slide is one of four things, and each gets the action that fits it.
    enum HeroKind { case owned, requestable, notOut, set }
    private func heroKind(_ h: Item) -> HeroKind {
        if h.isUniverse == true || h.isCollection == true { return .set }
        guard h.missing == true else { return .owned }
        let st = h.release?.status ?? ""
        return (st == "theaters" || st == "upcoming") ? .notOut : .requestable
    }
    private func primaryTitle(_ h: Item) -> String {
        switch heroKind(h) {
        case .owned: return (h.progress ?? 0) > 1 ? "Resume" : "Play"
        case .requestable: return requested[h.id] == true ? "Requested" : "Request"
        case .notOut: return "More Info"
        case .set: return "Explore"
        }
    }
    private func primaryIcon(_ h: Item) -> String? {
        switch heroKind(h) {
        case .owned: return "play.fill"
        case .requestable: return requested[h.id] == true ? "checkmark" : "plus"
        default: return nil
        }
    }
    private func primaryAction(_ h: Item) {
        switch heroKind(h) {
        case .owned: play(h)
        case .requestable:
            guard requested[h.id] != true, let tmdb = h.tmdb else { nav.open(h); return }
            requested[h.id] = true
            Task { await store.request(tmdb, type: h.isShow ? "tv" : "movie") }
        case .notOut, .set: nav.open(h)
        }
    }
    /// Why a title can't be played yet, in the words the web app uses.
    private func releaseNote(_ h: Item) -> String? {
        guard heroKind(h) == .notOut else { return nil }
        if h.release?.status == "theaters" { return "IN THEATERS" }
        if let l = h.release?.label, !l.isEmpty { return "COMING " + l.uppercased() }
        return "COMING SOON"
    }
    private func heroBlurb(_ h: Item) -> String {
        if let s = h.summary, !s.isEmpty { return s }
        if h.isUniverse == true { return "Every film and series, in story order." }
        if h.isCollection == true { return "The whole collection in one place." }
        return ""
    }

    private func metaRow(_ h: Item) -> some View {
        HStack(spacing: 16) {
            if let note = releaseNote(h) { MXBadge(text: note, fg: MX.stage, bg: MX.warn) }
            if heroKind(h) == .requestable { MXBadge(text: "NOT IN YOUR LIBRARY") }
            if heroKind(h) == .set {
                Text(h.isUniverse == true ? "Universe" : "Collection").foregroundStyle(MX.brandSoft)
                if let c = h.count, c > 0 { Text("\(c) titles") }
            }
            if let r = h.rating, r > 0 {
                HStack(spacing: 6) {
                    Image(systemName: "star.fill").font(.system(size: 20, weight: .bold))
                    Text(String(format: "%.1f", r))
                }
                .foregroundStyle(MX.gold)
            }
            if let y = h.year { Text(String(y)) }
            if !h.isShow, let d = msToMinutes(h.duration) { Text(d) }
            if h.isShow, heroKind(h) != .set { Text("Series") }
            if let cr = h.contentRating, !cr.isEmpty {
                Text(cr).font(MX.body(20, .bold))
                    .padding(.horizontal, 9).frame(height: 30)
                    .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(Color.white.opacity(0.45), lineWidth: 2) }
            }
            if let g = h.genres, !g.isEmpty { Text(g.prefix(2).joined(separator: " · ")) }
        }
        .font(MX.body(24, .bold))
        .foregroundStyle(Color(hex: 0xdcd8ea))
        .lineLimit(1)
        .frame(height: 32)
    }

    // ── Universe spotlight ──────────────────────────────────────────────────
    private func spotlightBanner(_ u: UniverseCard, onFocus: @escaping () -> Void) -> some View {
        let w = MX.screenW - 2 * MX.inset
        return FocusButton(select: { nav.path.append(.universe(u.id)) }, onFocus: onFocus) { f in
            ZStack(alignment: .bottomLeading) {
              // Once it is chosen the stage above shows the universe's picture and logo, so the
              // banner itself turns into a plain button instead of repeating them.
              ZStack(alignment: .bottomLeading) {
                RemoteImage(url: store.imageURL(u.art), maxPixel: 3600) { MX.ink }
                    .frame(width: w, height: 210).clipped()
                LinearGradient(stops: [.init(color: MX.stage.opacity(0.92), location: 0),
                                       .init(color: MX.stage.opacity(0.4), location: 0.46),
                                       .init(color: MX.stage.opacity(0), location: 0.76)],
                               startPoint: .leading, endPoint: .trailing)
                VStack(alignment: .leading, spacing: 12) {
                    Text("UNIVERSE SPOTLIGHT").font(MX.display(18, .bold)).tracking(3.6).foregroundStyle(MX.brandSoft)
                    MXLogo(url: store.imageURL(u.logo), title: u.name ?? "", width: 300, height: 76,
                           font: MX.display(34, .heavy), maxPixel: 700)
                    Text(spotMeta(u)).font(MX.body(24, .semibold)).foregroundStyle(Color(hex: 0xdcd8ea)).lineLimit(1)
                }
                .padding(.leading, 44).padding(.bottom, 28)
              }
              .opacity(f ? 0 : 1)
              ZStack {
                MX.stage.opacity(0.55)
                LinearGradient(colors: [(Color(cssHex: u.accent) ?? MX.brand).opacity(0.5), MX.fillLow], startPoint: .topLeading, endPoint: .bottomTrailing)
                HStack(spacing: 18) {
                    Text("Explore the universe").font(MX.display(40, .heavy)).foregroundStyle(MX.fog)
                    Image(systemName: "chevron.right").font(.system(size: 28, weight: .heavy)).foregroundStyle(MX.fog)
                }
              }
              .opacity(f ? 1 : 0)
            }
            .animation(.easeInOut(duration: 0.3), value: f)
            .frame(width: w, height: 210)
            .clipShape(RoundedRectangle(cornerRadius: MX.bannerRadius, style: .continuous))
            .mxFocus(f, radius: MX.bannerRadius, scale: 1.02)
        }
        .padding(.leading, MX.inset)
    }

    private func spotMeta(_ u: UniverseCard) -> String {
        var parts: [String] = []
        if let c = u.count { parts.append("\(c) titles") }
        if let a = u.yearFrom {
            if let b = u.yearTo, b != a { parts.append("\(a)–\(b)") } else { parts.append("\(a)") }
        }
        parts.append("Every film and series in story order")
        return parts.joined(separator: " · ")
    }

    // ── Nothing came back ───────────────────────────────────────────────────
    private var unreachable: some View {
        VStack(spacing: 22) {
            Text("Couldn't reach your library").font(MX.display(44, .bold)).foregroundStyle(MX.fog)
            Text("Check that the Marquee server is running, then try again.")
                .font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
            FocusButton(select: { Task { await load() } }) { f in
                MXActionLabel(title: "Try again", primary: true, focused: f)
            }
            .padding(.top, 10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // ── Actions + data ──────────────────────────────────────────────────────
    private func inList(_ h: Item) -> Bool { listed[h.id] ?? (h.inWatchlist ?? false) }

    private func toggleList(_ h: Item) {
        let add = !inList(h)
        listed[h.id] = add
        Task { await store.setWatchlist(h.id, add) }
    }

    private func play(_ it: Item) {
        Task {
            let id = await store.playableId(it)
            nav.playing = PlayTarget(id: id)
        }
    }

    private func load() async {
        let path = kind == nil ? "/api/home" : "/api/library/home?kind=\(kind ?? "")"
        // show the last copy at once, then refresh it in place
        if !loaded, let c = store.cached(path, Home.self) { apply(c) }
        let fresh: Home?
        if let kind {
            if let lh = await store.libraryHome(kind) { fresh = Home(hero: lh.hero, rows: lh.rows) } else { fresh = nil }
        } else {
            fresh = await store.home()
        }
        if let fresh { apply(fresh) } else if !loaded { loaded = true }
        if kind == nil && universes.isEmpty { universes = await store.universes() }
    }

    private func apply(_ h: Home) {
        let first = !loaded
        rows = h.rows ?? []
        let pool = h.hero ?? []
        if pool.map(\.id) != heroPool.map(\.id) { heroPool = pool; if first { heroIdx = 0 } }
        loaded = true
        guard first, nav.claimFocus || !nav.path.isEmpty else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { if hero != nil { heroFocus = .play } }
    }
}
#endif
