#if os(tvOS)
import SwiftUI
import UIKit
import AVKit

// Long-press / context menu for a title
@ViewBuilder
func itemMenu(_ store: TvStore, _ item: Item, onPlay: @escaping () -> Void, onOpen: @escaping () -> Void) -> some View {
    if item.missing == true {
        if let tmdb = item.tmdb {
            Button { Task { await store.request(tmdb, type: item.isShow ? "tv" : "movie") } } label: { Label("Request", systemImage: "plus.circle") }
        }
        Button { onOpen() } label: { Label("Details", systemImage: "info.circle") }
    } else {
        Button { onPlay() } label: { Label((item.progress ?? 0) > 1 ? "Resume" : "Play", systemImage: "play.fill") }
        Button { onOpen() } label: { Label("Details", systemImage: "info.circle") }
        Button { Task { await store.setWatchlist(item.id, !(item.inWatchlist ?? false)) } } label: {
            Label(item.inWatchlist == true ? "Remove from My List" : "Add to My List", systemImage: "bookmark")
        }
        Button { Task { await store.setWatched(item.id, true) } } label: { Label("Mark Watched", systemImage: "checkmark.circle") }
        if (item.progress ?? 0) > 1 {
            Button { Task { await store.clearProgress(item.id) } } label: { Label("Remove from Continue Watching", systemImage: "xmark.circle") }
        }
    }
}

func accentOf(_ item: Item) -> Color { Color(cssHex: item.accent) ?? MX.brandSoft }

// ─── Ambient cinematic stage (title, collection and live screens) ─────────────
struct AmbientStage: View {
    @ObservedObject var store: TvStore
    let item: Item?
    let accent: Color

    var body: some View {
        ZStack {
            MX.stage.ignoresSafeArea()
            RadialGradient(colors: [accent.opacity(0.42), .clear],
                           center: UnitPoint(x: 0.24, y: 0.26), startRadius: 0, endRadius: 1000)
                .ignoresSafeArea()
                .opacity(0.6)
                .animation(.easeInOut(duration: 0.7), value: accent)

            if let art = heroURL {
                RemoteImage(url: art) { Color.clear }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
                    .ignoresSafeArea()
                    .opacity(0.92)
                    .id(item?.id ?? "none")
                    .transition(.opacity)
                    .animation(.easeInOut(duration: 0.45), value: item?.id)
            }

            LinearGradient(colors: [MX.stage, MX.stage.opacity(0.0), .clear], startPoint: .leading, endPoint: .trailing).ignoresSafeArea()
            LinearGradient(colors: [MX.stage, MX.stage.opacity(0.0)], startPoint: .bottom, endPoint: .center).ignoresSafeArea()
            LinearGradient(colors: [MX.stage.opacity(0.55), .clear], startPoint: .top, endPoint: .center).ignoresSafeArea()
            Color.black.opacity(0.14).ignoresSafeArea()
        }
    }

    private var heroURL: URL? {
        if let a = item?.art, let u = store.imageURL(a) { return u }
        if let id = item?.id { return store.img(id, "art") }   // full-res backdrop — sharp on a 4K TV
        return nil
    }
}

// ─── A title's logo, or its name when it has none ────────────────────────────
// Sits in a fixed box, pinned to one corner, so rows of cards line up whatever shape the logo is.
// The name only appears once the logo is known to be missing — never as a flash while loading.
struct MXLogo: View {
    let url: URL?
    let title: String
    var width: CGFloat
    var height: CGFloat
    var font: Font
    var alignment: Alignment = .bottomLeading
    var maxPixel: Int = 900
    var invert = false           // a dark logo, shown in white
    @State private var img: UIImage?
    @State private var failed = false
    @State private var slow = false          // the logo is taking a while: say the name meanwhile
    /// Logos already found to be missing: those titles show their name at once the next time.
    @MainActor private static var missing: Set<URL> = []

    var body: some View {
        ZStack(alignment: alignment) {
            if let img = img ?? url.flatMap({ TvImgCache.shared.image($0, maxPixel) }) {
                Image(uiImage: img).resizable().aspectRatio(contentMode: .fit)
                    .colorInvert(invert)
                    .shadow(color: .black.opacity(0.55), radius: 10, y: 3)
            } else if failed || slow || url.map({ MXLogo.missing.contains($0) }) ?? true {
                Text(title)
                    .font(font).foregroundStyle(.white)
                    .lineLimit(2).minimumScaleFactor(0.6)
                    .multilineTextAlignment(alignment == .center ? .center : .leading)
                    .shadow(color: .black.opacity(0.7), radius: 10, y: 3)
            }
        }
        .frame(width: width, height: height, alignment: alignment)
        .task(id: url) { await load() }
        .task(id: url) {
            slow = false
            try? await Task.sleep(nanoseconds: 600_000_000)
            if !Task.isCancelled { slow = true }
        }
    }

    private func load() async {
        img = nil; failed = false
        guard let url else { return }
        if let cached = TvImgCache.shared.image(url, maxPixel) { img = cached; return }
        if let ui = await TvImageLoader.load(url, maxPixel: maxPixel, logo: true) {
            TvImgCache.shared.set(ui, url, maxPixel)
            if !Task.isCancelled { img = ui }
        } else if !Task.isCancelled {
            failed = true
            MXLogo.missing.insert(url)
        }
    }
}

// ─── Cards ───────────────────────────────────────────────────────────────────
struct PosterCard<Menu: View>: View {
    @ObservedObject var store: TvStore
    let item: Item
    var big = false
    var caption = false          // grids show the title underneath; Home rows let the poster speak
    var badge: String? = nil
    var badgeColor: Color = .white
    var width: CGFloat? = nil    // grids pick their own column width; height follows at 2:3
    let onFocus: () -> Void
    let select: () -> Void
    @ViewBuilder var menu: () -> Menu

    private var w: CGFloat { width ?? (big ? 232 : MX.posterW) }
    private var h: CGFloat { (w * 1.5).rounded() }

    var body: some View {
        FocusCard(select: select, onFocus: onFocus, menu: menu) { focused in
            VStack(alignment: .leading, spacing: 22) {
                poster
                    .frame(width: w, height: h)
                    .clipShape(RoundedRectangle(cornerRadius: MX.posterRadius, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        if let badge { MXBadge(text: badge, fg: badgeColor, bg: Color.black.opacity(0.68)).padding(10) }
                    }
                    .overlay(alignment: .bottom) { progressBar }
                    .mxFocus(focused, radius: MX.posterRadius, scale: width == nil ? 1.07 : 1.05)
                if caption {
                    Text(item.name)
                        .font(MX.body(21, .bold)).foregroundStyle(MX.fog)
                        .lineLimit(2, reservesSpace: true).frame(width: w, alignment: .topLeading)   // whole names, never cut short
                        .opacity(focused ? 1 : 0.7)
                        .animation(.easeOut(duration: 0.18), value: focused)
                }
            }
        }
    }

    private var poster: some View {
        RemoteImage(url: store.imageURL(item.poster) ?? store.img(item.id, "thumb"), maxPixel: 720) { placeholder }
    }
    private var placeholder: some View {
        ZStack {
            MX.ink
            Text(item.name).font(MX.body(18, .semibold)).foregroundStyle(MX.fog500)
                .padding(14).multilineTextAlignment(.center)
        }
    }
    @ViewBuilder private var progressBar: some View {
        if let p = item.progress, p > 1 {
            MXProgress(pct: p).padding(.horizontal, 12).padding(.bottom, 10)
        }
    }
}

/// The 5-point progress line used on every card.
struct MXProgress: View {
    let pct: Double
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.25))
                Capsule().fill(MX.brand).frame(width: max(5, g.size.width * CGFloat(min(pct, 100) / 100)))
            }
        }
        .frame(height: 5)
    }
}

/// A big outlined rank number, drawn the way the design does it: the page colour inside, a soft
/// white edge outside.
struct MXRankNumber: View {
    let n: Int
    var size: CGFloat = 210
    private var text: Text { Text("\(n)").font(MX.display(size, .heavy)) }
    private static let ring: [CGSize] = (0..<12).map {
        let a = Double($0) / 12 * 2 * Double.pi
        return CGSize(width: cos(a) * 4, height: sin(a) * 4)
    }
    var body: some View {
        ZStack {
            ZStack {
                ForEach(0..<MXRankNumber.ring.count, id: \.self) { i in
                    text.foregroundStyle(.white).offset(MXRankNumber.ring[i])
                }
            }
            .compositingGroup()
            .opacity(0.5)
            text.foregroundStyle(MX.stage)
        }
        .fixedSize()
        .frame(height: size * 0.78, alignment: .bottom)
        .offset(y: size * 0.24)          // the face's descender space: drop the digits to the baseline
        .accessibilityHidden(true)
    }
}

struct RankCard<Menu: View>: View {
    @ObservedObject var store: TvStore
    let item: Item
    let rank: Int
    let onFocus: () -> Void
    let select: () -> Void
    @ViewBuilder var menu: () -> Menu

    var body: some View {
        FocusCard(select: select, onFocus: onFocus, menu: menu) { focused in
            HStack(alignment: .bottom, spacing: rank >= 10 ? -30 : -12) {
                MXRankNumber(n: rank)
                RemoteImage(url: store.imageURL(item.poster) ?? store.img(item.id, "thumb"), maxPixel: 720) { MX.ink }
                    .frame(width: MX.posterW, height: MX.posterH)
                    .clipShape(RoundedRectangle(cornerRadius: MX.posterRadius, style: .continuous))
                    .shadow(color: .black.opacity(0.6), radius: 12, x: -10)
                    .mxFocus(focused, radius: MX.posterRadius, scale: 1.06)
            }
        }
    }
}

/// The wide card: backdrop, the title's logo bottom-left, a progress line, one caption underneath.
/// Used for Continue Watching, New in Your Library and New Episodes.
struct CineCard<Menu: View>: View {
    @ObservedObject var store: TvStore
    let item: Item
    var isContinue = false
    let onFocus: () -> Void
    let select: () -> Void
    @ViewBuilder var menu: () -> Menu

    private var hasProgress: Bool { (item.progress ?? 0) > 1 }

    var body: some View {
        FocusCard(select: select, onFocus: onFocus, menu: menu) { focused in
            VStack(alignment: .leading, spacing: 18) {
                ZStack(alignment: .bottomLeading) {
                    RemoteImage(url: store.cardArtURL(item), maxPixel: 1000) { MX.ink }
                        .frame(width: MX.cineW, height: MX.cineH).clipped()
                    LinearGradient(stops: [.init(color: MX.stage.opacity(0.88), location: 0), .init(color: MX.stage.opacity(0), location: 0.58)],
                                   startPoint: .bottom, endPoint: .top)
                    MXLogo(url: store.logoURL(item), title: item.show ?? item.name,
                           width: 230, height: 66, font: MX.display(26, .bold), maxPixel: 640)
                        .padding(.leading, 18)
                        .padding(.bottom, hasProgress ? 28 : 18)
                    if hasProgress {
                        MXProgress(pct: item.progress ?? 0).padding(.horizontal, 18).padding(.bottom, 12)
                    }
                }
                .frame(width: MX.cineW, height: MX.cineH)
                .clipShape(RoundedRectangle(cornerRadius: MX.cardRadius, style: .continuous))
                .mxFocus(focused, radius: MX.cardRadius, scale: 1.05)

                Text(captionText)
                    .font(MX.body(21, .bold)).foregroundStyle(MX.fog300)
                    .lineLimit(1).frame(width: MX.cineW, alignment: .leading)
                    .opacity(focused ? 1 : 0.82)
            }
        }
    }

    private var captionText: String {
        var parts: [String] = []
        if let s = item.sub, !s.isEmpty { parts.append(s) }
        if hasProgress, let d = item.duration, d > 0 {
            let pct: Double = min(item.progress ?? 0, 100)
            let remainingMs: Double = d * (1 - pct / 100)
            let left: Int = Int((remainingMs / 60000).rounded())
            if left >= 60 { parts.append("\(left / 60)h \(left % 60)m left") }
            else if left > 0 { parts.append("\(left) min left") }
        } else if isContinue {
            parts.append("Up next")
        }
        if parts.isEmpty {
            if let y = item.year { parts.append(String(y)) }
            if let g = item.genres?.first { parts.append(g) }
        }
        return parts.isEmpty ? item.name : parts.joined(separator: " · ")
    }
}

/// A collection or universe tile: backdrop with the franchise logo centred.
struct LandCard<Menu: View>: View {
    @ObservedObject var store: TvStore
    let item: Item
    let onFocus: () -> Void
    let select: () -> Void
    @ViewBuilder var menu: () -> Menu

    var body: some View {
        FocusCard(select: select, onFocus: onFocus, menu: menu) { focused in
            ZStack {
                RemoteImage(url: store.cardArtURL(item), maxPixel: 1000) { MX.ink }
                    .frame(width: MX.cineW, height: MX.cineH).clipped()
                LinearGradient(colors: [MX.stage.opacity(0.6), .clear, MX.stage.opacity(0.35)], startPoint: .bottom, endPoint: .top)
                VStack(spacing: 8) {
                    MXLogo(url: store.logoURL(item), title: item.name, width: 300, height: 96,
                           font: MX.display(30, .bold), alignment: .center, maxPixel: 640)
                    if let c = item.count { Text("\(c) titles").font(MX.body(18, .bold)).foregroundStyle(MX.fog300) }
                }
            }
            .frame(width: MX.cineW, height: MX.cineH)
            .clipShape(RoundedRectangle(cornerRadius: MX.cardRadius, style: .continuous))
            .mxFocus(focused, radius: MX.cardRadius, scale: 1.05)
        }
    }
}

// ─── Rail ────────────────────────────────────────────────────────────────────
func defaultStyle(_ row: Row) -> String {
    if row.kind == "continue" { return "cine" }
    if let s = row.style { return s }
    switch row.kind {
    case "trending": return "top10"
    case "collections": return "land"
    default: return "poster"
    }
}

/// A page section's heading. One size everywhere.
struct MXRowTitle: View {
    let text: String
    var body: some View {
        Text(text).font(MX.display(30, .bold)).foregroundStyle(MX.fog).lineLimit(1)
    }
}

struct Rail: View {
    @ObservedObject var store: TvStore
    let row: Row
    var debugFocus: Int? = nil       // simulator build check: put focus on this card
    var badge: (Item) -> String? = { _ in nil }
    let onFocus: (Item) -> Void
    let onPlay: (Item) -> Void
    let onOpen: (Item) -> Void
    @FocusState private var focusIdx: Int?

    var body: some View {
        let style = defaultStyle(row)
        VStack(alignment: .leading, spacing: 18) {
            MXRowTitle(text: row.title ?? "").padding(.leading, MX.inset)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: style == "top10" ? 18 : (style == "poster" || style == "big" ? 26 : 28)) {
                    ForEach(Array((row.items ?? []).enumerated()), id: \.element.id) { idx, it in
                        card(style, it, idx).focused($focusIdx, equals: idx)
                    }
                }
                .padding(.horizontal, MX.inset)
            }
            .scrollClipDisabled()
        }
        .focusSection()
        .task {
            guard let debugFocus else { return }
            try? await Task.sleep(nanoseconds: 1_200_000_000)
            focusIdx = debugFocus
        }
    }

    @ViewBuilder private func card(_ style: String, _ it: Item, _ idx: Int) -> some View {
        switch style {
        case "cine":
            CineCard(store: store, item: it, isContinue: row.kind == "continue", onFocus: { onFocus(it) },
                     select: { row.kind == "continue" ? onPlay(it) : onOpen(it) },
                     menu: { itemMenu(store, it, onPlay: { onPlay(it) }, onOpen: { onOpen(it) }) })
        case "top10":
            RankCard(store: store, item: it, rank: idx + 1, onFocus: { onFocus(it) }, select: { onOpen(it) }, menu: { itemMenu(store, it, onPlay: { onPlay(it) }, onOpen: { onOpen(it) }) })
        case "land":
            LandCard(store: store, item: it, onFocus: { onFocus(it) }, select: { onOpen(it) }, menu: { itemMenu(store, it, onPlay: { onPlay(it) }, onOpen: { onOpen(it) }) })
        case "big":
            PosterCard(store: store, item: it, big: true, onFocus: { onFocus(it) }, select: { onOpen(it) }, menu: { itemMenu(store, it, onPlay: { onPlay(it) }, onOpen: { onOpen(it) }) })
        default:
            PosterCard(store: store, item: it, badge: badge(it), badgeColor: it.missing == true ? .white : MX.ok,
                       onFocus: { onFocus(it) }, select: { onOpen(it) }, menu: { itemMenu(store, it, onPlay: { onPlay(it) }, onOpen: { onOpen(it) }) })
        }
    }
}

// ─── Top bar ─────────────────────────────────────────────────────────────────
// One centred pill: who is watching, the places you can go, search. The other libraries live in
// a single More menu, and everything about the profile lives behind the avatar.
enum TvRoute: Hashable { case home, library(String), universes, live, discover, mylist, search, stats }

struct TvLib: Identifiable {
    let id: String; let name: String
    /// The usual eight: what is listed until the server's own list arrives, and when it cannot be had.
    static let usual: [TvLib] = [
        .init(id: "movies", name: "Movies"), .init(id: "shows", name: "Shows"),
        .init(id: "comedy", name: "Comedy"), .init(id: "documentaries", name: "Documentaries"),
        .init(id: "anime", name: "Anime"), .init(id: "kids", name: "Kids"),
        .init(id: "kidstv", name: "Kids TV"), .init(id: "sports", name: "Sports"),
    ]
}
/// The libraries on offer. Starts as the usual eight; replaced by the server's own list (the
/// names its owner chose, then any library they added) as soon as someone is signed in.
var TV_LIBS: [TvLib] = TvLib.usual
/// Usual libraries the owner has given no folder. Only a server that runs on its own folders
/// names any; they are left out of the top bar and the Libraries menu (see TvStore.loadLibraries).
var TV_LIBS_EMPTY: Set<String> = []

struct TvTab: Identifiable {
    let id: String
    let title: String
    let route: TvRoute
}

struct TvNavBar: View {
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @EnvironmentObject var panel: TvPanelModel
    @FocusState private var focus: String?

    private func allowed(_ kind: String) -> Bool {
        if TV_LIBS_EMPTY.contains(kind) { return false }       // nothing has been put in it yet
        let a = store.me?.allowedKinds ?? []
        return a.isEmpty || a.contains(kind)
    }

    private var tabs: [TvTab] {
        var t: [TvTab] = []
        if store.isKid {
            // a kids profile lives in Kids: that library is its home
            t.append(TvTab(id: "kids", title: "Kids", route: .library("kids")))
            if !TV_LIBS_EMPTY.contains("kidstv") { t.append(TvTab(id: "kidstv", title: "Kids TV", route: .library("kidstv"))) }
            t.append(TvTab(id: "universes", title: "Universes", route: .universes))
        } else {
            t.append(TvTab(id: "home", title: "Home", route: .home))
            if allowed("movies") { t.append(TvTab(id: "movies", title: "Movies", route: .library("movies"))) }
            if allowed("shows") { t.append(TvTab(id: "shows", title: "Shows", route: .library("shows"))) }
            t.append(TvTab(id: "universes", title: "Universes", route: .universes))
            t.append(TvTab(id: "live", title: "Live", route: .live))
        }
        t.append(TvTab(id: "discover", title: "Discover", route: .discover))
        t.append(TvTab(id: "mylist", title: "My List", route: .mylist))
        return t
    }

    private var moreLibs: [TvLib] {
        store.isKid ? [] : TV_LIBS.filter { $0.id != "movies" && $0.id != "shows" && allowed($0.id) }
    }

    private var activeId: String {
        if nav.route == .search { return "search" }
        if moreActive != nil { return "more" }
        return tabs.first(where: { $0.route == nav.route })?.id ?? "home"
    }

    private var moreActive: String? {
        if case .library(let k) = nav.route, moreLibs.contains(where: { $0.id == k }) { return k }
        return nil
    }

    var body: some View {
        HStack(spacing: 6) {
            avatar.padding(.trailing, 8)
            ForEach(tabs) { t in
                FocusButton(select: { nav.go(t.route) }) { f in
                    tabLabel(t.title, active: nav.route == t.route, focused: f)
                }
                .focused($focus, equals: t.id)
            }
            if !moreLibs.isEmpty { more }
            search.padding(.leading, 4)
        }
        .padding(8)
        .background {
            ZStack {
                Capsule().fill(.ultraThinMaterial)
                Capsule().fill(Color(hex: 0x14131c).opacity(0.62))
            }
        }
        .overlay { Capsule().strokeBorder(Color.white.opacity(0.1), lineWidth: 1) }
        .frame(maxWidth: .infinity)
        .padding(.top, MX.navTop)
        // The section is the full width of the screen: Up reaches the bar from anywhere on a
        // page, not only from things that happen to sit under the pill. It lands on the tab
        // you are on.
        .focusSection()
        .defaultFocus($focus, activeId, priority: .userInitiated)
        .onChange(of: focus) { _, f in nav.barFocused = (f != nil) }
        .task {
            if TvDebug.sceneIs("nav") {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                focus = "universes"
            }
            if TvDebug.sceneIs("menu") {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                openProfileMenu()
            }
            if TvDebug.sceneIs("more") {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                openMore()
            }
        }
    }

    private func tabLabel(_ title: String, active: Bool, focused: Bool, chevron: Bool = false) -> some View {
        HStack(spacing: 9) {
            Text(title).lineLimit(1)
            if chevron { Image(systemName: "chevron.down").font(.system(size: 15, weight: .heavy)) }
        }
        .font(MX.body(24, .bold))
        .foregroundStyle(active ? MX.stage : MX.fog300)
        .padding(.horizontal, 26)
        .frame(height: MX.tabH)
        .background(Capsule().fill(active ? AnyShapeStyle(Color.white) : (focused ? AnyShapeStyle(MX.fill) : AnyShapeStyle(Color.clear))))
        .mxControlFocus(focused, onWhite: active, scale: 1.07)
    }

    private var avatar: some View {
        FocusButton(select: openProfileMenu) { f in
            MXAvatar(name: store.profile?.name ?? "M", color: store.profile?.tint ?? MX.brand, size: MX.tabH)
                .mxControlFocus(f, scale: 1.1)
        }
        .focused($focus, equals: "avatar")
    }

    private var more: some View {
        FocusButton(select: openMore) { f in
            tabLabel(moreLibs.first(where: { $0.id == moreActive })?.name ?? "More", active: moreActive != nil, focused: f, chevron: true)
        }
        .focused($focus, equals: "more")
    }

    private var search: some View {
        FocusButton(select: { nav.go(.search) }) { f in
            let on = nav.route == .search
            Image(systemName: "magnifyingglass")
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(on ? MX.stage : MX.fog300)
                .frame(width: MX.tabH, height: MX.tabH)
                .background(Circle().fill(on ? AnyShapeStyle(Color.white) : (f ? AnyShapeStyle(MX.fill) : AnyShapeStyle(Color.clear))))
                .mxControlFocus(f, onWhite: on, scale: 1.1)
        }
        .focused($focus, equals: "search")
    }

    private func openMore() {
        panel.present("Libraries",
                      options: moreLibs.map { MXOption(id: $0.id, title: $0.name) },
                      selected: moreActive,
                      onClose: { focus = "more" }) { id in nav.go(.library(id)) }
    }

    private func openProfileMenu() {
        var opts: [MXOption] = []
        if store.profiles.count > 1 && !(store.me?.guest ?? false) {
            opts.append(MXOption(id: "switch", title: "Switch profile", icon: "person.2.fill"))
        }
        if store.me?.studio == true && !store.isKid {
            opts.append(MXOption(id: "stats", title: "Studio", icon: "chart.bar.fill", detail: "What is playing, what needs you, storage"))
        }
        opts.append(MXOption(id: "trailers", title: "Trailers while browsing", icon: "play.rectangle.fill",
                             detail: TvTrailers.options.first(where: { $0.id == TvTrailers.current })?.title))
        opts.append(MXOption(id: "themes", title: "Theme music", icon: "music.note",
                             detail: TvThemes.options.first(where: { $0.id == TvThemes.current })?.title))
        opts.append(MXOption(id: "signout", title: "Sign out", icon: "rectangle.portrait.and.arrow.right", detail: "Forget this server on this Apple TV"))
        panel.present(store.profile?.name ?? "Marquee", options: opts, onClose: { focus = "avatar" }) { id in
            switch id {
            case "switch": Task { await store.switchProfile() }
            case "stats": nav.go(.stats)
            case "trailers":
                panel.present("Trailers while browsing", options: TvTrailers.options, selected: TvTrailers.current,
                              onClose: { focus = "avatar" }) { UserDefaults.standard.set($0, forKey: TvTrailers.key) }
            case "themes":
                panel.present("Theme music", options: TvThemes.options, selected: TvThemes.current,
                              onClose: { focus = "avatar" }) { UserDefaults.standard.set($0, forKey: TvThemes.key) }
            case "signout": store.signOut()
            default: break
            }
        }
    }
}
#endif
