#if os(tvOS)
import SwiftUI
import TVServices

enum TvDest: Hashable { case detail(String), collection(String), universe(String), library(String), person(String), stats }
struct PlayTarget: Identifiable, Hashable {
    let id: String
    var startAt: Double? = nil
    var live: Bool = false
    var showId: String? = nil       // the series an episode belongs to, when the caller knows it
    var channel: String? = nil      // the live channel being watched, so it can roll on to its next programme
}

@MainActor
final class TvNavModel: ObservableObject {
    @Published var route: TvRoute
    @Published var path: [TvDest] = []
    @Published var playing: PlayTarget?
    @Published var trailer: TrailerTarget?
    /// Whether the remote is currently in the top bar. Not published: nothing redraws for it.
    var barFocused = false
    /// A page takes focus when it finishes loading, unless the viewer just picked it from the top
    /// bar and is still there (so tabs can be flicked through without focus jumping away).
    var claimFocus = true
    /// Where Search was opened from, so Back returns there.
    var lastRoute: TvRoute = .home

    init(start: TvRoute = .home) { route = start }

    func open(_ it: Item) {
        if it.isUniverse == true { path.append(.universe(it.id)) }
        else if it.isCollection == true { path.append(.collection(it.id)) }
        else { path.append(.detail(it.showRk ?? it.id)) }      // an episode opens its series
    }
    func play(_ it: Item) { playing = PlayTarget(id: it.id) }
    /// The name of the page under everything that has been opened (what a Back chip says).
    var rootTitle: String { title(of: route) }
    func title(of r: TvRoute) -> String {
        switch r {
        case .home: return "Home"
        case .library(let k): return TV_LIBS.first(where: { $0.id == k })?.name ?? "Library"
        case .universes: return "Universes"
        case .live: return "Live"
        case .discover: return "Discover"
        case .mylist: return "My List"
        case .search: return "Search"
        case .stats: return "Studio"
        }
    }
    func go(_ r: TvRoute) {
        if r == .search && route != .search { lastRoute = route }
        if route == .search { barFocused = false }           // Search has no top bar to stay in
        claimFocus = !barFocused
        withAnimation(.easeInOut(duration: 0.25)) { path.removeAll(); route = r }
    }
}

// Root switch: splash → sign in → who's watching → the app
struct TvAppRoot: View {
    @StateObject private var store = TvStore()
    @State private var booted = false
    @Environment(\.scenePhase) private var scenePhase

    init() {
        MXFonts.register()
        // Artwork is versioned and served as immutable, so let the system keep it on disk between
        // launches: the second time a row appears its pictures are already here.
        URLCache.shared = URLCache(memoryCapacity: 64 * 1024 * 1024, diskCapacity: 1024 * 1024 * 1024)
    }

    var body: some View {
        ZStack {
            MX.stage.ignoresSafeArea()
            if !booted {
                Splash().transition(.opacity)
            } else if !store.authed {
                TvOnboarding().transition(.opacity)
            } else if !store.profileChosen {
                TvProfilesScreen().transition(.opacity)
            } else {
                TvShell(startInKids: store.isKid)
                    .id(store.profile?.id ?? "member")
                    .transition(.opacity)
            }
        }
        .mxCanvas()
        .environmentObject(store)
        .animation(.easeInOut(duration: 0.35), value: store.authed)
        .animation(.easeInOut(duration: 0.35), value: store.profileChosen)
        .task {
            if !TvDebug.sceneIs("onboarding") {
                await store.restore()
                if store.authed { await store.loadViewer() }
            }
            try? await Task.sleep(nanoseconds: 350_000_000)
            withAnimation(.easeInOut(duration: 0.45)) { booted = true }
        }
        // the Top Shelf opens a title with a link; it is followed once a profile is watching
        .onOpenURL { store.pendingLink = $0 }
        .onChange(of: scenePhase) { _, phase in
            // leaving the app: what you were watching has moved on, so the Top Shelf redraws
            if phase == .background, store.authed, !TvDebug.demo {
                TVTopShelfContentProvider.topShelfContentDidChange()
            }
        }
        .preferredColorScheme(.dark)
    }
}

private struct Splash: View {
    @State private var glow = false
    var body: some View {
        ZStack {
            RadialGradient(colors: [MX.brand.opacity(glow ? 0.35 : 0.1), .clear], center: .center, startRadius: 0, endRadius: glow ? 900 : 500)
                .ignoresSafeArea()
                .animation(.easeInOut(duration: 1.4).repeatForever(autoreverses: true), value: glow)
            Text("MARQUEE")
                .font(MX.display(92, .heavy))
                .foregroundStyle(.white)
                .shadow(color: MX.brand.opacity(0.6), radius: 40)
                .tracking(6)
        }
        .onAppear { glow = true }
    }
}

// ─── Sign in (server address + PIN) ──────────────────────────────────────────
struct TvOnboarding: View {
    @EnvironmentObject var store: TvStore
    @State private var addr = ""
    @State private var pin = ""
    @FocusState private var field: Field?
    enum Field { case addr, pin, go }

    var body: some View {
        ZStack {
            MXStage(tint: Color(hex: 0x20173f), anchor: UnitPoint(x: 0.5, y: 0.18))
            VStack(spacing: 30) {
                VStack(spacing: 14) {
                    Text("MARQUEE").font(MX.display(22, .semibold)).tracking(7.5).foregroundStyle(MX.brandSoft)
                    Text("Sign in to your server").font(MX.display(60, .heavy)).foregroundStyle(MX.fog)
                }
                .padding(.bottom, 14)

                VStack(spacing: 18) {
                    box("Server address", shown: addr, on: field == .addr) {
                        TextField("", text: $addr).textContentType(.URL).focused($field, equals: .addr)
                    }
                    box("PIN", shown: String(repeating: "•", count: pin.count), on: field == .pin) {
                        SecureField("", text: $pin).focused($field, equals: .pin)
                    }
                }

                Text(store.error ?? "For example: marquee.example.com")
                    .font(MX.body(22, .semibold))
                    .foregroundStyle(store.error == nil ? MX.fog600 : MX.bad)

                FocusButton(select: connect) { f in
                    MXActionLabel(title: store.connecting ? "Connecting…" : "Connect", primary: true, focused: f)
                }
                .focused($field, equals: .go)
                .disabled(addr.isEmpty || pin.isEmpty || store.connecting)
                .opacity(addr.isEmpty || pin.isEmpty ? 0.45 : 1)
            }
        }
        .ignoresSafeArea()
        .onAppear { if addr.isEmpty { addr = store.baseURL } }
    }

    /// One look for every text box: the shared control fill and the shared white focus ring.
    /// The system field sits on top, all but invisible: it still takes focus and opens the
    /// keyboard, but its own grey and white platters never show.
    private func box<F: View>(_ placeholder: String, shown: String, on: Bool, @ViewBuilder field: () -> F) -> some View {
        ZStack {
            Text(shown.isEmpty ? placeholder : shown)
                .font(MX.body(26, .bold))
                .foregroundStyle(shown.isEmpty ? MX.fog500 : MX.fog)
                .lineLimit(1)
                .padding(.horizontal, 30)
                .frame(width: 680, height: MX.heroH, alignment: .leading)
                .background(Capsule().fill(MX.fill))
                .mxControlFocus(on, scale: 1.03)
            field()
                .frame(width: 680, height: MX.heroH)
                .opacity(0.02)
        }
    }

    private func connect() {
        store.setBase(addr)
        Task {
            await store.login(pin: pin)
            if store.authed { await store.loadViewer() }
        }
    }
}

// A slow-drifting aurora backdrop (older screens still use it)
struct AuroraBackdrop: View {
    @State private var t = false
    var body: some View {
        ZStack {
            MX.stage.ignoresSafeArea()
            RadialGradient(colors: [MX.brand.opacity(0.22), .clear], center: UnitPoint(x: t ? 0.2 : 0.8, y: 0.15), startRadius: 0, endRadius: 900).ignoresSafeArea()
            RadialGradient(colors: [Color(hex: 0x6b4ef0).opacity(0.18), .clear], center: UnitPoint(x: t ? 0.9 : 0.3, y: 0.85), startRadius: 0, endRadius: 800).ignoresSafeArea()
        }
        .animation(.easeInOut(duration: 9).repeatForever(autoreverses: true), value: t)
        .onAppear { t = true }
    }
}

// ─── Shell: top bar + the current page + pushed pages + player + side panel ──
struct TvShell: View {
    @EnvironmentObject var store: TvStore
    @StateObject private var nav: TvNavModel
    @StateObject private var panel = TvPanelModel()

    init(startInKids: Bool) {
        _nav = StateObject(wrappedValue: TvNavModel(start: startInKids ? .library("kids") : .home))
    }

    var body: some View {
        ZStack {
            NavigationStack(path: $nav.path) {
                ZStack(alignment: .top) {
                    root.transition(.opacity)
                    if nav.route != .search { TvNavBar().zIndex(50) }
                }
                .ignoresSafeArea()
                .navigationDestination(for: TvDest.self) { dest in
                    Group {
                        switch dest {
                        case .detail(let id):     TvDetailScreen(id: id)
                        case .collection(let id): TvSetScreen(id: id, kind: "collection")
                        case .universe(let id):   TvSetScreen(id: id, kind: "universe")
                        case .library(let kind):  TvLibraryScreen(kind: kind)
                        case .person(let name):   TvPersonScreen(name: name)
                        case .stats:              TvStatsScreen()
                        }
                    }
                    .ignoresSafeArea()
                }
            }
            .disabled(panel.sheet != nil)
            .fullScreenCover(item: $nav.trailer) { t in
                TvTrailerScreen(target: t).environmentObject(store)
            }

            if let s = panel.sheet {
                TvPanelOverlay(sheet: s).transition(.opacity).zIndex(100)
            }
        }
        .environmentObject(nav)
        .environmentObject(panel)
        .fullScreenCover(item: $nav.playing) { t in
            TvPlayerScreen(id: t.id).environmentObject(store).environmentObject(nav)
        }
        .task { await store.linkTopShelf() }
        .task {
            // simulator build check: follow links as if the Top Shelf had asked for them
            for (i, l) in TvDebug.links.enumerated() {
                try? await Task.sleep(nanoseconds: i == 0 ? 6_000_000_000 : 14_000_000_000)
                store.pendingLink = URL(string: l)
            }
        }
        .task(id: store.pendingLink) { if let u = store.pendingLink { follow(u) } }
        .task {
            if TvDebug.sceneIs("trailer") {
                nav.path = [.detail("movie1")]
            }
            if TvDebug.sceneIs("mylist") { nav.route = .mylist }
            if TvDebug.sceneIs("discover") { nav.route = .discover }
            if TvDebug.sceneIs("search") { nav.route = .search }
            if TvDebug.scene.hasPrefix("studio") { nav.route = .stats }
            if TvDebug.sceneIs("live") || TvDebug.sceneIs("liveguide") { nav.route = .live }
            for s in ["library", "wall", "wallmenu", "wallgenre", "collections"] where TvDebug.sceneIs(s) {
                nav.route = .library(TvDebug.sceneArg ?? "movies")
            }
            if TvDebug.sceneIs("universes") || TvDebug.sceneIs("universesort") { nav.route = .universes }
            if TvDebug.sceneIs("universe") || TvDebug.sceneIs("universex") {
                nav.route = .universes
                nav.path = [.universe(TvDebug.sceneArg ?? "")]
            }
            if TvDebug.sceneIs("collection") {
                nav.route = .library("movies")
                nav.path = [.collection(TvDebug.sceneArg ?? "")]
            }
            if TvDebug.sceneIs("title") || TvDebug.sceneIs("episodes") || TvDebug.sceneIs("titlemenu") || TvDebug.sceneIs("runtitle") || TvDebug.sceneIs("runonce") {
                nav.path = [.detail(TvDebug.sceneArg ?? "")]
            }
            if TvDebug.sceneIs("runmusic") {
                nav.route = .library("movies")
                nav.path = [.collection(TvDebug.sceneArg ?? "")]
            }
            if TvDebug.sceneIs("person") { nav.path = [.person((TvDebug.sceneArg ?? "").replacingOccurrences(of: "_", with: " "))] }
            if TvDebug.scene.hasPrefix("player") { nav.playing = PlayTarget(id: TvDebug.sceneArg ?? "") }
        }
    }

    /// Opens what a Top Shelf link names: marquee://title/<id> shows the title's page,
    /// marquee://play/<id> starts it (from where it was left).
    private func follow(_ url: URL) {
        store.pendingLink = nil
        guard url.scheme == "marquee", let verb = url.host, verb == "play" || verb == "title" else { return }
        let last = url.lastPathComponent
        let id = last.removingPercentEncoding ?? last
        guard !id.isEmpty, id != "/" else { return }
        panel.dismiss()
        let open = {
            if verb == "play" { nav.playing = PlayTarget(id: id) } else { nav.path = [.detail(id)] }
        }
        if nav.playing != nil || nav.trailer != nil {
            // something is already on screen: close it first, then open what was asked for
            nav.playing = nil
            nav.trailer = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { open() }
        } else {
            open()
        }
    }

    @ViewBuilder private var root: some View {
        switch nav.route {
        case .home:            TvHomeScreen(kind: nil)
        case .library(let k):  TvLibraryScreen(kind: k).id(k)
        case .universes:       TvUniversesScreen()
        case .search:          TvSearchScreen()
        case .live:            TvLiveScreen()
        case .discover:        TvDiscoverScreen()
        case .mylist:          TvMyListScreen()
        case .stats:           TvStudioScreen()
        }
    }
}
#endif
