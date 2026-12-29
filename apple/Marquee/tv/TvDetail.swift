#if os(tvOS)
import SwiftUI
import UIKit

/// The Family Filter choices, in the words used everywhere they appear.
enum TvFilter {
    struct Level { let id: String; let title: String; let detail: String; let short: String }
    static let levels: [Level] = [
        Level(id: "", title: "This profile's setting", detail: "Whatever this profile is set to", short: "Profile"),
        Level(id: "family", title: "Family", detail: "Mutes language and skips scenes", short: "Family"),
        Level(id: "language", title: "Language only", detail: "Mutes language, keeps every scene", short: "Language"),
        Level(id: "off", title: "Off", detail: "Plays the title as it is", short: "Off"),
    ]
    static func short(_ id: String) -> String { levels.first(where: { $0.id == id })?.short ?? "Profile" }
}

// ─── A film or a series ──────────────────────────────────────────────────────
// The backdrop fills the screen with the logo, the story and Play on the left. A series shows its
// episodes on the first screen, one click down, starting at the one you are up to. Everything
// else you can do with a title lives in one More menu.
struct TvDetailScreen: View {
    let id: String
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @EnvironmentObject var panel: TvPanelModel

    @State private var item: Item?
    @State private var seasons: [SeasonBlock] = []
    @State private var season = 1
    @State private var info: PlayInfo?
    @State private var similar: [Item] = []
    @State private var loaded = false
    @State private var blocked = false          // the server refused: this profile may not open the title
    @State private var listed: Bool?
    @State private var favorite: Bool?
    @State private var watched: Bool?
    @State private var requested = false
    @State private var focusedEp: String?
    @State private var grid: ShowGrid?          // owner only: what Sonarr says is missing
    @State private var getNote: String?         // the answer after asking for missing episodes
    @AppStorage("tvFilterLevel") private var filterLvl = ""   // "" = this profile · family · language · off
    @AppStorage("tvQuality") private var quality = ""         // "" = Auto, else a fixed quality
    @State private var lower = false            // the remote is down in the cast or the suggestions
    @StateObject private var trailer = StageTrailer()
    @State private var asking = false           // Trailer was pressed and it is on its way
    @State private var loud = true              // a trailer you asked for has its sound, until Play/Pause
    @Environment(\.scenePhase) private var scenePhase
    @FocusState private var focus: Field?
    @FocusState private var epFocus: String?
    enum Field: Hashable { case play, trailer, list, more }

    private var tint: Color { Color(cssHex: item?.accent)?.opacity(0.45) ?? Color(hex: 0x1c1638) }

    var body: some View {
        ZStack(alignment: .top) {
            MXStage(tint: tint, anchor: UnitPoint(x: 0.2, y: 0.1))

            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6).frame(maxHeight: .infinity)
            } else if let it = item {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 44) {
                        top(it)
                        if it.isShow && !seasons.isEmpty { episodes }
                        if !cast(it).isEmpty { castRail(cast(it)) }
                        if !similar.isEmpty {
                            Rail(store: store,
                                 row: Row(id: "more-like-this", title: "More Like This", kind: nil, style: "poster", accent: nil, items: similar),
                                 onFocus: { _ in setLower(true) },
                                 onPlay: { nav.play($0) },
                                 onOpen: { nav.open($0) })
                        }
                        Color.clear.frame(height: 60)
                    }
                    .background(alignment: .top) { backdrop(it) }
                    .overlay(alignment: .topLeading) {
                        // the film page has room for it above the logo; a series page starts higher
                        if !(it.isShow && !seasons.isEmpty) { MXBackChip() }
                    }
                }
            } else {
                // a title this profile may not open (an old Continue Watching card, a Top Shelf
                // link from before a limit was set), or a server that did not answer
                VStack(spacing: 18) {
                    Text(blocked ? "This title isn't available on this profile" : "Couldn't open this title")
                        .font(MX.display(44, .bold)).foregroundStyle(MX.fog)
                    if !blocked {
                        Text("Check that the Marquee server is running, then go back and try again.")
                            .font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                    }
                }
                .frame(maxHeight: .infinity)
                MXBackChip()
            }
        }
        .ignoresSafeArea()
        // nothing but the music starts by itself here; a trailer the viewer asked for stops the
        // moment anything else needs the screen
        .onChange(of: trailerMayRun) { _, ok in if !ok { stopTrailer() } }
        .onDisappear { stopTrailer() }
        .overlay(alignment: .bottomTrailing) {
            if TvDebug.demo {
                // what the remote-control test reads: is it playing, and how often has it started
                Text("trailer=\(trailer.showing ? 1 : 0) runs=\(trailer.runs)")
                    .font(.system(size: 6)).foregroundStyle(.clear)
                    .accessibilityIdentifier("detail-trailer").allowsHitTesting(false)
            }
        }
        .modifier(ThemeMusic(kind: "item", id: id,
                             here: nav.path.last == .detail(id) && !blocked, quiet: (asking || trailer.player != nil) && loud))
        .onPlayPauseCommand {
            if trailer.player != nil { loud.toggle(); trailer.setSound(loud) }      // a trailer can be muted; the music has no mute
        }
        .onChange(of: focus) { _, f in if f != nil { setLower(false) } }
        .onChange(of: epFocus) { _, f in if f != nil { setLower(false) } }
        .task { await load() }
        .onChange(of: nav.playing) { _, now in
            if now == nil { Task { await refresh() } }       // back from the player: progress has moved
        }
        .onChange(of: nav.trailer) { _, now in
            if now == nil { focus = .trailer }                // back from the trailer: stay on its button
        }
    }

    private func setLower(_ l: Bool) { if lower != l { lower = l } }

    // ── What kind of title this is ──────────────────────────────────────────
    private var allEpisodes: [Episode] { seasons.flatMap { $0.episodes ?? [] } }
    private var upNext: Episode? { TvStore.upNext(allEpisodes) }
    private var realSeasons: Int {
        let n = seasons.filter { $0.season > 0 }.count
        return n > 0 ? n : seasons.count
    }
    private func inProgress(_ p: Double?) -> Bool { (p ?? 0) > 1 && (p ?? 0) < 95 }
    private func owned(_ it: Item) -> Bool { it.missing != true }

    /// What Play starts: a film plays itself, a series plays the episode it is up to.
    private func primaryId(_ it: Item) -> String { it.isShow ? (upNext?.id ?? it.id) : it.id }

    private func primaryTitle(_ it: Item) -> String {
        if !owned(it) { return requested ? "Requested" : "Request" }
        if it.isShow, let e = upNext {
            let tag = "S\(e.season ?? 1) · E\(e.episode ?? 1)"
            return (inProgress(e.progress) ? "Resume " : "Play ") + tag
        }
        return inProgress(it.progress) ? "Resume" : "Play"
    }
    private func primaryIcon(_ it: Item) -> String {
        if !owned(it) { return requested ? "checkmark" : "plus" }
        return "play.fill"
    }
    private func primary(_ it: Item) {
        if owned(it) {
            nav.playing = PlayTarget(id: primaryId(it), showId: it.isShow ? it.id : nil)
        } else if !requested, let tmdb = it.tmdb {
            requested = true
            Task { await store.request(tmdb, type: it.isShow ? "tv" : "movie") }
        }
    }
    /// Why a title you don't own can or can't be had yet, in the web app's words.
    private func releaseNote(_ it: Item) -> String? {
        guard !owned(it), let r = it.release else { return nil }
        switch r.status ?? "" {
        case "theaters": return "IN THEATERS"
        case "upcoming":
            let l = r.label ?? ""
            return l.isEmpty ? "COMING SOON" : "COMING " + l.uppercased()
        case "available": return "AVAILABLE TO REQUEST"
        default: return nil
        }
    }

    // ── Top of the page ─────────────────────────────────────────────────────
    private func top(_ it: Item) -> some View {
        let show = it.isShow && !seasons.isEmpty
        return VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 20) {
                MXLogo(url: store.logoURL(it, hero: true), title: it.name,
                       width: show ? 520 : 600, height: show ? 170 : 200,
                       font: MX.display(64, .heavy), maxPixel: 1400)
                metaRow(it)
            }
            // the story steps out while the trailer plays, and the logo comes down to the buttons
            .offset(y: trailer.showing && !(it.summary ?? "").isEmpty ? 100 : 0)
            .animation(.easeInOut(duration: 0.8), value: trailer.showing)
            if let s = it.summary, !s.isEmpty {
                Text(s)
                    .font(MX.body(show ? 25 : 26, .medium)).lineSpacing(7)
                    .foregroundStyle(Color(hex: 0xd2cee0))
                    .lineLimit(3)
                    .frame(width: 860, alignment: .topLeading)
                    .opacity(trailer.showing ? 0 : 1)
                    .animation(.easeInOut(duration: 0.8), value: trailer.showing)
            }
            buttons(it).padding(.top, 8)
            if !show && owned(it) { factsRow(it) }
        }
        .padding(.leading, MX.inset)
        .padding(.top, show ? 110 : 290)
        .frame(width: MX.screenW, alignment: .topLeading)
    }

    private func metaRow(_ it: Item) -> some View {
        HStack(spacing: 16) {
            if let note = releaseNote(it) { MXBadge(text: note, fg: MX.stage, bg: MX.warn) }
            if !owned(it) { MXBadge(text: "NOT IN YOUR LIBRARY") }
            if let r = it.rating, r > 0 {
                HStack(spacing: 6) {
                    Image(systemName: "star.fill").font(.system(size: 20, weight: .bold))
                    Text(String(format: "%.1f", r))
                }
                .foregroundStyle(MX.gold)
            }
            if let y = it.year { Text(String(y)) }
            if it.isShow {
                if realSeasons > 0 { Text(realSeasons == 1 ? "1 season" : "\(realSeasons) seasons") } else { Text("Series") }
            } else if let d = msToMinutes(it.duration) {
                Text(d)
            }
            if let cr = it.contentRating, !cr.isEmpty {
                Text(cr).font(MX.body(20, .bold))
                    .padding(.horizontal, 9).frame(height: 30)
                    .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(Color.white.opacity(0.45), lineWidth: 2) }
            }
            if let g = it.genres, !g.isEmpty { Text(g.prefix(3).joined(separator: " · ")) }
        }
        .font(MX.body(24, .bold))
        .foregroundStyle(Color(hex: 0xdcd8ea))
        .lineLimit(1)
        .frame(height: 32)
    }

    private func buttons(_ it: Item) -> some View {
        HStack(spacing: 16) {
            FocusButton(select: { primary(it) }) { f in
                MXActionLabel(title: primaryTitle(it), icon: primaryIcon(it), primary: true, focused: f)
            }
            .focused($focus, equals: .play)
            .padding(.trailing, 10)

            if let key = it.trailer, !key.isEmpty {
                FocusButton(select: { openTrailer(it, key) }) { f in
                    MXActionLabel(title: asking || trailer.player != nil ? "Stop" : "Trailer", focused: f)
                }
                .focused($focus, equals: .trailer)
            }
            if owned(it) {
                FocusButton(select: { toggleList(it) }) { f in
                    MXActionLabel(title: inList(it) ? "In My List" : "My List", icon: inList(it) ? "checkmark" : "plus", focused: f)
                }
                .focused($focus, equals: .list)

                FocusButton(select: { openMore(it) }) { f in
                    MXDropdownLabel(value: "More", focused: f, height: MX.heroH)
                }
                .focused($focus, equals: .more)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)   // the section spans the screen, so Up/Down find it from anywhere
        .focusSection()
    }

    private func factsRow(_ it: Item) -> some View {
        var facts: [(String, String)] = []
        if let d = it.directors?.first, !d.isEmpty { facts.append(("Director", d)) }
        // only when it was changed on this Apple TV; the usual setting needs no line of its own
        if !filterLvl.isEmpty { facts.append(("Family Filter", TvFilter.short(filterLvl))) }
        if let a = info?.audio?.first?.label, !a.isEmpty { facts.append(("Audio", a)) }
        return HStack(spacing: 40) {
            ForEach(Array(facts.enumerated()), id: \.offset) { _, f in
                HStack(spacing: 8) {
                    Text(f.0).foregroundStyle(MX.fog500)
                    Text(f.1).foregroundStyle(MX.fog)
                }
            }
        }
        .font(MX.body(22, .bold))
        .lineLimit(1)
    }

    private func backdrop(_ it: Item) -> some View {
        let show = it.isShow && !seasons.isEmpty
        return ZStack {
            RemoteImage(url: store.imageURL(it.art) ?? store.img(it.id, "art"), maxPixel: 3840) { Color.clear }
                .frame(width: MX.screenW, height: MX.screenH).clipped()
            StageTrailerPicture(trailer: trailer, box: CGSize(width: MX.screenW, height: MX.screenH))
            // a dark backing under the text, so bright artwork never fights the words
            LinearGradient(stops: [.init(color: MX.stage.opacity(0.97), location: 0),
                                   .init(color: MX.stage.opacity(0.82), location: 0.34),
                                   .init(color: MX.stage.opacity(0.1), location: 0.66),
                                   .init(color: MX.stage.opacity(0), location: 1)],
                           startPoint: .leading, endPoint: .trailing)
                .opacity(trailer.showing ? 0.72 : 1)
                .animation(.easeInOut(duration: 0.9), value: trailer.showing)
            StageSoundHint(trailer: trailer, sound: loud)
                .padding(.trailing, MX.inset).padding(.top, 60)
                .frame(width: MX.screenW, height: MX.screenH, alignment: .topTrailing)
        }
        .frame(width: MX.screenW, height: MX.screenH)
        // the picture melts into the page toward the bottom (sooner on a series, where the
        // episodes sit on the first screen), so no edge shows when the page scrolls
        .mask(LinearGradient(stops: [.init(color: .black, location: 0),
                                     .init(color: .black, location: show ? 0.28 : 0.4),
                                     .init(color: .black.opacity(0.1), location: show ? 0.6 : 0.72),
                                     .init(color: .black.opacity(0), location: 1)],
                             startPoint: .top, endPoint: .bottom))
    }

    // ── Episodes ────────────────────────────────────────────────────────────
    private func seasonName(_ n: Int) -> String { n == 0 ? "Specials" : "Season \(n)" }
    private var seasonEpisodes: [Episode] { seasons.first(where: { $0.season == season })?.episodes ?? [] }

    private var episodes: some View {
        let eps = seasonEpisodes
        let next = upNext?.id
        return VStack(alignment: .leading, spacing: 22) {
            HStack(spacing: 18) {
                if seasons.count > 1 {
                    MXDropdown(title: "Season",
                               options: seasons.map { s in
                                   MXOption(id: String(s.season), title: seasonName(s.season), detail: seasonDetail(s))
                               },
                               selected: String(season)) { season = Int($0) ?? season }
                    Text("of \(seasons.count) seasons").font(MX.body(23, .semibold)).foregroundStyle(MX.fog500)
                } else {
                    MXRowTitle(text: seasonName(season))
                }
                missingControl
            }
            .padding(.leading, MX.inset)
            .frame(maxWidth: .infinity, alignment: .leading)   // the section spans the screen, so Up/Down find it from anywhere
            .focusSection()

            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 28) {
                        ForEach(eps) { ep in
                            episodeCard(ep, isNext: ep.id == next)
                                .id(ep.id)
                                .focused($epFocus, equals: ep.id)
                        }
                    }
                    .padding(.horizontal, MX.inset)
                }
                .scrollClipDisabled()
                .onAppear { bringUpNext(proxy) }
                .onChange(of: season) { _, _ in bringUpNext(proxy) }
            }
            .focusSection()

            // the story of whichever episode the remote is on
            Text(eps.first(where: { $0.id == focusedEp })?.summary ?? "")
                .font(MX.body(22, .medium)).lineSpacing(5)
                .foregroundStyle(MX.fog500)
                .lineLimit(2)
                .frame(width: 1100, height: 64, alignment: .topLeading)
                .padding(.leading, MX.inset)
                .padding(.top, -6)
        }
    }

    // ── Missing episodes (owner only): download them from the couch ─────────
    private var isOwner: Bool { store.me?.studio == true && !store.isKid }
    private func gridSeason(_ n: Int) -> ShowGrid.Season? { grid?.seasons?.first(where: { $0.season == n }) }
    private var missingAll: Int { grid?.seasons?.filter { $0.season > 0 }.reduce(0) { $0 + ($1.missing ?? 0) } ?? 0 }
    private var missingHere: Int { gridSeason(season)?.missing ?? 0 }
    /// Seasons Sonarr knows about that are not on disk at all, so they have no place in the Season list.
    private var absentSeasons: [ShowGrid.Season] {
        (grid?.seasons ?? []).filter { s in s.season > 0 && (s.missing ?? 0) > 0 && !seasons.contains(where: { $0.season == s.season }) }
    }

    @ViewBuilder private var missingControl: some View {
        if let note = getNote {
            Text(note).font(MX.body(23, .semibold)).foregroundStyle(MX.brandSoft).lineLimit(1)
        } else if isOwner, missingAll > 0, let tmdb = item?.tmdb {
            FocusButton(select: { openMissing(tmdb) }) { f in
                MXDropdownLabel(value: missingHere > 0 ? "\(missingHere) missing" : "\(missingAll) missing", focused: f)
            }
        }
    }

    private func openMissing(_ tmdb: Int) {
        var opts: [MXOption] = []
        if missingHere > 0 {
            opts.append(MXOption(id: "s\(season)", title: "Download \(seasonName(season))", icon: "arrow.down.circle",
                                 detail: missingHere == 1 ? "1 episode" : "\(missingHere) episodes"))
        }
        for s in absentSeasons {
            let n = s.missing ?? 0
            opts.append(MXOption(id: "s\(s.season)", title: "Download \(seasonName(s.season))", icon: "arrow.down.circle",
                                 detail: n == 1 ? "1 episode · not in your library" : "\(n) episodes · not in your library"))
        }
        if missingAll > missingHere {
            opts.append(MXOption(id: "all", title: "Download everything missing", icon: "arrow.down.circle.fill",
                                 detail: missingAll == 1 ? "1 episode" : "\(missingAll) episodes"))
        }
        panel.present("Missing episodes", options: opts, pick: { pick in
            let s: Int? = pick == "all" ? nil : Int(pick.dropFirst())
            getNote = "Searching…"
            Task {
                let r = await store.getMissing(tmdb, season: s)
                if r?.ok == true {
                    let c = r?.count ?? 0
                    getNote = c > 0 ? (c == 1 ? "Downloading 1 episode" : "Downloading \(c) episodes")
                                    : (r?.message ?? "Nothing to download yet")
                } else {
                    getNote = r?.error ?? r?.message ?? "Couldn't start the download"
                }
                try? await Task.sleep(nanoseconds: 6_000_000_000)
                getNote = nil
                grid = await store.showGrid(tmdb)
            }
        })
    }

    private func seasonDetail(_ s: SeasonBlock) -> String {
        let n = s.count ?? (s.episodes?.count ?? 0)
        var t = n == 1 ? "1 episode" : "\(n) episodes"
        if let w = s.watched, w > 0 { t += w >= n ? " · Watched" : " · \(w) watched" }
        return t
    }

    /// Starts the row at the episode you are up to, so it is the first card the remote lands on.
    private func bringUpNext(_ proxy: ScrollViewProxy) {
        let eps = seasonEpisodes
        guard let n = upNext, let i = eps.firstIndex(where: { $0.id == n.id }), i > 0 else {
            if let first = eps.first { proxy.scrollTo(first.id, anchor: UnitPoint(x: 0.0526, y: 0)) }
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
            proxy.scrollTo(n.id, anchor: UnitPoint(x: 0.0526, y: 0))     // lands the card on the page margin
        }
    }

    private func episodeTag(_ ep: Episode, isNext: Bool) -> (String, Color)? {
        if isNext && !ep.isWatched { return (inProgress(ep.progress) ? "CONTINUE" : "UP NEXT", MX.brand) }
        if let x = ep.crossover {
            if let p = x.part, let of = x.of, of > 1 { return ("CROSSOVER · PART \(p) OF \(of)", MX.brand) }
            return ("CROSSOVER", MX.brand)
        }
        if ep.isWatched { return ("WATCHED", MX.stage.opacity(0.72)) }
        return nil
    }

    private func episodeMeta(_ ep: Episode) -> String {
        var parts = ["Episode \(ep.episode ?? 0)"]
        if let d = ep.duration, d > 0 { parts.append("\(max(1, Int((d / 60000).rounded()))) min") }
        return parts.joined(separator: " · ")
    }

    private func episodeCard(_ ep: Episode, isNext: Bool) -> some View {
        FocusCard(select: { play(ep) }, onFocus: { focusedEp = ep.id }, menu: { episodeMenu(ep) }) { f in
            VStack(alignment: .leading, spacing: 12) {
                ZStack(alignment: .topLeading) {
                    RemoteImage(url: store.imageURL(ep.still) ?? store.img(ep.id, "epstill"), maxPixel: 1000) { MX.ink }
                        .frame(width: 400, height: 225).clipped()
                    if let tag = episodeTag(ep, isNext: isNext) {
                        MXBadge(text: tag.0, fg: .white, bg: tag.1).padding(14)
                    }
                }
                .frame(width: 400, height: 225)
                .overlay(alignment: .bottom) {
                    if inProgress(ep.progress) {
                        MXProgress(pct: ep.progress ?? 0).padding(.horizontal, 16).padding(.bottom, 12)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: MX.cardRadius, style: .continuous))
                .mxFocus(f, radius: MX.cardRadius, scale: 1.05)
                .padding(.bottom, 6)

                Text(episodeMeta(ep)).font(MX.body(19, .bold)).foregroundStyle(MX.brandSoft).lineLimit(1)
                Text(ep.title ?? "").font(MX.body(25, .bold)).foregroundStyle(MX.fog).lineLimit(1)
            }
            .frame(width: 400, alignment: .leading)
        }
    }

    @ViewBuilder private func episodeMenu(_ ep: Episode) -> some View {
        Button { play(ep, restart: true) } label: { Label("Play from the beginning", systemImage: "arrow.counterclockwise") }
        Button { mark(ep, !ep.isWatched) } label: {
            Label(ep.isWatched ? "Mark as unwatched" : "Mark as watched", systemImage: ep.isWatched ? "circle" : "checkmark.circle")
        }
    }

    private func play(_ ep: Episode, restart: Bool = false) {
        nav.playing = PlayTarget(id: ep.id, startAt: restart ? 0 : nil, showId: id)
    }
    private func mark(_ ep: Episode, _ w: Bool) {
        Task {
            await store.setWatched(ep.id, w)
            if !w { await store.clearProgress(ep.id) }
            await refresh()
        }
    }

    // ── Cast ────────────────────────────────────────────────────────────────
    private func cast(_ it: Item) -> [CastMember] {
        Array((it.cast ?? []).filter { !($0.thumb ?? "").isEmpty && !($0.name ?? "").isEmpty }.prefix(14))
    }

    private func castRail(_ cast: [CastMember]) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            MXRowTitle(text: "Cast").padding(.leading, MX.inset)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 44) {
                    ForEach(Array(cast.enumerated()), id: \.offset) { _, c in
                        FocusButton(select: { nav.path.append(.person(c.name ?? "")) }, onFocus: { setLower(true) }) { f in
                            VStack(spacing: 14) {
                                RemoteImage(url: store.imageURL(c.thumb), maxPixel: 400) { Circle().fill(MX.ink) }
                                    .frame(width: 150, height: 150)
                                    .clipShape(Circle())
                                    .overlay { Circle().strokeBorder(Color.white, lineWidth: 5).padding(-5).opacity(f ? 1 : 0) }
                                    .scaleEffect(f ? 1.08 : 1)
                                    .shadow(color: .black.opacity(f ? 0.55 : 0), radius: f ? 24 : 0, y: f ? 12 : 0)
                                    .padding(.bottom, 4)
                                Text(c.name ?? "")
                                    .font(MX.body(21, .bold)).foregroundStyle(MX.fog)
                                    .lineLimit(2).multilineTextAlignment(.center)
                                if let r = c.role, !r.isEmpty {
                                    Text(r).font(MX.body(17, .semibold)).foregroundStyle(MX.fog500).lineLimit(1)
                                }
                            }
                            .frame(width: 170, alignment: .top)
                            .animation(.easeOut(duration: 0.18), value: f)
                        }
                    }
                }
                .padding(.horizontal, MX.inset)
                .padding(.vertical, 14)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }

    // ── Actions ─────────────────────────────────────────────────────────────
    private func inList(_ it: Item) -> Bool { listed ?? (it.inWatchlist ?? false) }
    private func isFav(_ it: Item) -> Bool { favorite ?? (it.favorite ?? false) }

    private func toggleList(_ it: Item) {
        let add = !inList(it)
        listed = add
        Task { await store.setWatchlist(it.id, add) }
    }

    private var trailerMayRun: Bool {
        !lower && nav.playing == nil && nav.trailer == nil && panel.sheet == nil
            && scenePhase == .active && nav.path.last == .detail(id)
    }

    private func stopTrailer() {
        asking = false
        trailer.stop()
    }

    /// The Trailer button: the trailer plays right here, in the page's own picture, with its sound.
    /// Pressing the button again stops it. (A server that cannot hand over the file falls back to
    /// the full-screen trailer player, which explains what is wrong.)
    private func openTrailer(_ it: Item, _ key: String) {
        if asking || trailer.player != nil { stopTrailer(); return }
        let full = TrailerTarget(key: key, title: it.name, art: it.art, tmdb: it.tmdb, isShow: it.isShow)
        guard let tmdb = it.tmdb else { nav.trailer = full; return }
        asking = true
        loud = true
        Task {
            let t = await store.titleTrailer(tmdb, show: it.isShow)
            guard asking else { return }                    // stopped, or the page was left, meanwhile
            asking = false
            guard trailerMayRun else { return }
            if let t { trailer.open(t, sound: true) } else { nav.trailer = full }
        }
    }

    private func openMore(_ it: Item) {
        let fav = isFav(it)
        let seen = watched ?? false
        var o: [MXOption] = [
            MXOption(id: "fav", title: fav ? "Remove from Favorites" : "Add to Favorites", icon: fav ? "heart.slash" : "heart"),
            MXOption(id: "watched",
                     title: seen ? "Mark as unwatched" : (it.isShow ? "Mark series as watched" : "Mark as watched"),
                     icon: seen ? "circle" : "checkmark.circle"),
        ]
        if !it.isShow && inProgress(it.progress) {
            o.append(MXOption(id: "restart", title: "Play from the beginning", icon: "arrow.counterclockwise"))
        }
        for l in TvFilter.levels {
            o.append(MXOption(id: "f:" + l.id, title: l.title, detail: l.detail, section: "Family Filter"))
        }
        o.append(MXOption(id: "q:", title: "Auto", detail: "Adjusts to your connection", section: "Quality"))
        for q in info?.qualities ?? [] {
            o.append(MXOption(id: "q:" + q.id, title: q.label ?? (q.id + "p"), section: "Quality"))
        }
        panel.present("More", options: o, checked: ["f:" + filterLvl, "q:" + quality], onClose: { focus = .more }) { pick in
            if pick == "fav" {
                favorite = !fav
                Task { await store.setFavorite(it.id, !fav) }
            } else if pick == "watched" {
                watched = !seen
                Task {
                    await store.setWatched(it.id, !seen)
                    if seen { await store.clearProgress(it.id) }
                    await refresh()
                }
            } else if pick == "restart" {
                nav.playing = PlayTarget(id: it.id, startAt: 0)
            } else if pick.hasPrefix("f:") {
                filterLvl = String(pick.dropFirst(2))
            } else if pick.hasPrefix("q:") {
                quality = String(pick.dropFirst(2))
            }
        }
    }

    // ── Data ────────────────────────────────────────────────────────────────
    private func load() async {
        let answer = await store.itemAnswer(id)
        let it = answer.item
        blocked = answer.blocked
        item = it
        if let it, it.isShow, owned(it) {
            seasons = await store.seasons(id)
            season = upNext?.season ?? seasons.first(where: { $0.season > 0 })?.season ?? seasons.first?.season ?? 1
            focusedEp = upNext?.id
        }
        loaded = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { focus = .play }
        if let key = it?.trailer, !key.isEmpty, !TvDebug.demo {
            // someone who stays on this page a moment may want the trailer: have it ready
            Task {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                if !Task.isCancelled, it?.tmdb == nil { _ = await store.trailer(key) }
            }
        }
        guard let it, owned(it) else { return }

        let pid = primaryId(it)
        store.prewarm(pid)                       // warm the transcoder so Play starts quickly
        async let pi = store.playInfo(pid)
        async let more = store.moreLike(it)
        info = await pi
        similar = await more
        if it.isShow, isOwner, let tmdb = it.tmdb, !TvDebug.demo { grid = await store.showGrid(tmdb) }

        // simulator build check
        if TvDebug.sceneIs("episodes") {
            try? await Task.sleep(nanoseconds: 1_200_000_000)
            epFocus = upNext?.id
        }
        if TvDebug.sceneIs("titlemenu") { openMore(it) }
        if TvDebug.sceneIs("trailer") { openTrailer(it, TvDebug.sceneArg ?? "demo") }
    }

    /// Quietly re-read what can have changed while the player was open.
    private func refresh() async {
        guard loaded, let cur = item, owned(cur) else { return }
        if let fresh = await store.item(id) { item = fresh }
        if cur.isShow {
            let s = await store.seasons(id)
            if !s.isEmpty { seasons = s }
        }
    }
}

// ─── A person ────────────────────────────────────────────────────────────────
// Choose anyone in a cast list: what of theirs is in the library, then what else they made.
struct TvPersonScreen: View {
    @FocusState private var firstTitle: String?
    let name: String
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @State private var data: PersonResp?
    @State private var loaded = false
    private let cols = MX.wallCols

    var body: some View {
        ZStack {
            MXStage(tint: Color(hex: 0x1c1638), anchor: UnitPoint(x: 0.16, y: 0))
            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6)
            } else if let p = data, p.found, !(p.owned.isEmpty && p.more.isEmpty) {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 48) {
                        header(p).padding(.horizontal, MX.inset)
                        if !p.owned.isEmpty {
                            VStack(alignment: .leading, spacing: 22) {
                                MXRowTitle(text: "In Your Library")
                                LazyVGrid(columns: cols, alignment: .leading, spacing: 44) {
                                    ForEach(p.owned) { it in
                                        PosterCard(store: store, item: it, caption: true, width: MX.wallW,
                                                   onFocus: {}, select: { nav.open(it) },
                                                   menu: { itemMenu(store, it, onPlay: { nav.play(it) }, onOpen: { nav.open(it) }) })
                                            .focused($firstTitle, equals: it.id)
                                    }
                                }
                            }
                            .padding(.horizontal, MX.inset)
                            .focusSection()
                        }
                        if !p.more.isEmpty {
                            Rail(store: store,
                                 row: Row(id: "person-more", title: "More From \(p.name ?? name)", kind: nil, style: "poster", accent: nil, items: p.more),
                                 badge: { $0.missing == true ? "REQUEST" : "IN LIBRARY" },
                                 onFocus: { _ in },
                                 onPlay: { nav.play($0) },
                                 onOpen: { nav.open($0) })
                        }
                    }
                    .padding(.top, 136)
                    .padding(.bottom, 70)
                    .overlay(alignment: .topLeading) { MXBackChip() }
                }
            } else {
                VStack(spacing: 18) {
                    Text(name).font(MX.display(44, .bold)).foregroundStyle(MX.fog)
                    Text("Nothing to show for this person yet.").font(MX.body(24, .medium)).foregroundStyle(MX.fog500)
                }
            }
        }
        .ignoresSafeArea()
        .task {
            data = await store.person(name)
            loaded = true
            // open on their first title rather than on the Back chip
            try? await Task.sleep(nanoseconds: 300_000_000)
            if let first = data?.owned.first { firstTitle = first.id }
        }
    }

    private func header(_ p: PersonResp) -> some View {
        HStack(alignment: .center, spacing: 44) {
            RemoteImage(url: store.imageURL(p.photo), maxPixel: 600) {
                ZStack {
                    Circle().fill(MX.ink)
                    Text(String((p.name ?? name).prefix(1))).font(MX.display(84, .heavy)).foregroundStyle(MX.fog500)
                }
            }
            .frame(width: 220, height: 220)
            .clipShape(Circle())

            VStack(alignment: .leading, spacing: 14) {
                if let d = p.department, !d.isEmpty {
                    Text(d.uppercased()).font(MX.display(18, .bold)).tracking(3.6).foregroundStyle(MX.brandSoft)
                }
                Text(p.name ?? name).font(MX.display(56, .heavy)).foregroundStyle(MX.fog).lineLimit(1)
                Text(p.owned.count == 1 ? "1 title in your library" : "\(p.owned.count) titles in your library")
                    .font(MX.body(24, .bold)).foregroundStyle(Color(hex: 0xdcd8ea))
                if let b = p.bio, !b.isEmpty {
                    Text(b.replacingOccurrences(of: "\n\n", with: " "))
                        .font(MX.body(23, .medium)).lineSpacing(6)
                        .foregroundStyle(MX.fog500)
                        .lineLimit(3)
                        .frame(width: 1180, alignment: .topLeading)
                }
            }
        }
    }
}
#endif
