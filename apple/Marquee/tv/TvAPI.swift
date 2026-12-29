#if os(tvOS)
import SwiftUI
import Foundation
import TVServices

// ─── Models (match the server JSON; all optional-tolerant) ───────────────────
struct Rating: Codable, Hashable { let source: String?; let icon: String?; let value: String? }

struct CastMember: Codable, Hashable, Identifiable {
    var id: String { (name ?? "") + (role ?? "") }
    let name: String?; let role: String?; let thumb: String?
}

struct ReleaseStatus: Codable, Hashable {
    let status: String?; let label: String?; let date: String?
}

struct Item: Codable, Hashable, Identifiable {
    let id: String
    let title: String?
    let sub: String?
    let epTitle: String?
    let show: String?
    let showRk: String?
    let year: Int?
    let kind: String?
    let summary: String?
    let tagline: String?
    let rating: Double?
    let ratings: [Rating]?
    let contentRating: String?
    let duration: Double?            // milliseconds
    let genres: [String]?
    let directors: [String]?
    let writers: [String]?
    let poster: String?
    let art: String?
    let artMobile: String?
    let logo: String?
    let still: String?
    let progress: Double?            // percent 0–100
    let isCollection: Bool?
    let isUniverse: Bool?
    let count: Int?
    let missing: Bool?
    let tmdb: Int?
    let trailer: String?
    let cast: [CastMember]?
    let inWatchlist: Bool?
    let favorite: Bool?
    let release: ReleaseStatus?
    let accent: String?
    var crossover: String? = nil     // name of the crossover event this episode is a part of
    var cardArt: String? = nil       // a backdrop chosen for cards, when the title has one
    var newCount: Int? = nil         // "14 new episodes"
    // A universe timeline entry is a film, a whole season of a series, or one crossover episode.
    var season: Int? = nil
    var isSeason: Bool? = nil
    var isFilm: Bool? = nil
    var epCount: Int? = nil
    var air: String? = nil
    var yearTo: Int? = nil
    // The server numbers the watch path and anchors the chapters, so every client shows the
    // same order. `step` is nil for anything you can't press play on (a gap, something unaired).
    var step: Int? = nil
    var era: Int? = nil
    var isEvent: Bool? = nil         // a crossover event's own row
    var event: String? = nil         // that event's id, to find it in SetDetail.crossovers
    var seen: Bool? = nil            // this profile has played it
    var unaired: Bool? = nil
    // A season that hands episodes to a crossover is cut into stretches, and the server writes
    // the words for each one, so this screen says exactly what the phone and /tv say.
    var wholeSeason: Bool? = nil
    var badge: String? = nil         // "Up to E18" / "Finish the season" / "Full Season"
    var headline: String? = nil      // the heading, in place of "Season N"
    var note: String? = nil          // where this stretch stops, or where it resumes
    var fromEp: Int? = nil
    var toEp: Int? = nil

    var name: String { title ?? show ?? "Untitled" }
    var isShow: Bool { (kind ?? "") == "show" }
}

// Lenient decoding: the server mixes types (ids are int OR string, tmdb int OR string,
// numbers int OR double). Strict Codable would fail the whole response on one mismatch,
// blanking a screen. Decode every field independently and tolerantly instead.
extension Item {
    private enum K: String, CodingKey {
        case id, title, sub, epTitle, show, showRk, year, kind, summary, tagline, rating, ratings,
             contentRating, duration, genres, directors, writers, poster, art, artMobile, logo,
             still, progress, isCollection, isUniverse, count, missing, tmdb, trailer, cast,
             inWatchlist, favorite, release, accent, crossover, cardArt, newCount,
             season, isSeason, isFilm, epCount, air, yearTo,
             step, era, isEvent, event, seen, unaired,
             wholeSeason, badge, headline, note, fromEp, toEp
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        func str(_ k: K) -> String? { try? c.decode(String.self, forKey: k) }
        func sid(_ k: K) -> String? {              // id-like: accept string OR int
            if let v = try? c.decode(String.self, forKey: k) { return v }
            if let v = try? c.decode(Int.self, forKey: k) { return String(v) }
            return nil
        }
        func int(_ k: K) -> Int? {
            if let v = try? c.decode(Int.self, forKey: k) { return v }
            if let v = try? c.decode(Double.self, forKey: k) { return Int(v) }
            if let v = try? c.decode(String.self, forKey: k) { return Int(v) }
            return nil
        }
        func dbl(_ k: K) -> Double? {
            if let v = try? c.decode(Double.self, forKey: k) { return v }
            if let v = try? c.decode(Int.self, forKey: k) { return Double(v) }
            if let v = try? c.decode(String.self, forKey: k) { return Double(v) }
            return nil
        }
        func bool(_ k: K) -> Bool? { try? c.decode(Bool.self, forKey: k) }
        func sarr(_ k: K) -> [String]? { try? c.decode([String].self, forKey: k) }

        id = sid(.id) ?? ""
        title = str(.title); sub = str(.sub); epTitle = str(.epTitle); show = str(.show); showRk = sid(.showRk)
        year = int(.year); kind = str(.kind); summary = str(.summary); tagline = str(.tagline)
        rating = dbl(.rating); ratings = try? c.decode([Rating].self, forKey: .ratings)
        contentRating = str(.contentRating); duration = dbl(.duration)
        genres = sarr(.genres); directors = sarr(.directors); writers = sarr(.writers)
        poster = str(.poster); art = str(.art); artMobile = str(.artMobile); logo = str(.logo); still = str(.still)
        progress = dbl(.progress); isCollection = bool(.isCollection); isUniverse = bool(.isUniverse)
        count = int(.count); missing = bool(.missing); tmdb = int(.tmdb); trailer = str(.trailer)
        cast = try? c.decode([CastMember].self, forKey: .cast)
        inWatchlist = bool(.inWatchlist); favorite = bool(.favorite)
        release = try? c.decode(ReleaseStatus.self, forKey: .release); accent = str(.accent)
        crossover = str(.crossover)
        cardArt = str(.cardArt); newCount = int(.newCount)
        season = int(.season); isSeason = bool(.isSeason); isFilm = bool(.isFilm)
        epCount = int(.epCount); air = str(.air); yearTo = int(.yearTo)
        step = int(.step); era = int(.era); isEvent = bool(.isEvent); event = str(.event)
        seen = bool(.seen); unaired = bool(.unaired)
        wholeSeason = bool(.wholeSeason); badge = str(.badge); headline = str(.headline)
        note = str(.note); fromEp = int(.fromEp); toEp = int(.toEp)
    }
}

struct Row: Codable, Identifiable {
    let id: String
    let title: String?
    let kind: String?
    let style: String?
    let accent: String?
    let items: [Item]?
}

/// A series as Sonarr sees it: what is on disk, missing, or already on its way.
struct ShowGrid: Decodable {
    struct Ep: Decodable { let episode: Int; let title: String?; let hasFile: Bool?; let aired: Bool?; let queued: Bool? }
    struct Season: Decodable {
        let season: Int; let owned: Int?; let total: Int?; let missing: Int?; let queued: Int?; let upcoming: Int?
        let episodes: [Ep]?
    }
    let ok: Bool?; let inArr: Bool?; let missing: Int?
    let seasons: [Season]?
}
struct GetMissingResp: Decodable { let ok: Bool?; let count: Int?; let upcoming: Int?; let message: String?; let error: String? }

/// A title's details, or the news that this profile may not open it (the server refuses those).
struct ItemAnswer { let item: Item?; let blocked: Bool }

struct Home: Codable { let hero: [Item]?; let rows: [Row]? }
struct LibHome: Codable { let hero: [Item]?; let rows: [Row]? }

struct AudioTrack: Codable, Hashable { let index: Int; let label: String?; let lang: String?; let codec: String? }
struct SubTrack: Codable, Hashable { let index: Int; let label: String?; let lang: String?; let url: String?; let bitmap: Bool? }
struct Chapter: Codable, Hashable { let start: Double; let title: String? }
struct Marker: Codable, Hashable { let start: Double; let end: Double; let final: Bool? }
struct Markers: Codable, Hashable { let intro: Marker?; let credits: Marker? }
struct TvQuality: Codable, Hashable { let id: String; let label: String?; let h: Int? }
/// The scrubber's preview pictures: one wide image made of small frames, `interval` seconds apart.
struct TvTrickplay: Codable, Hashable { let url: String?; let interval: Double?; let cols: Int?; let tw: Int?; let th: Int? }

// Decoded field by field: one odd value must never stop a title from playing.
struct PlayInfo: Decodable {
    let duration: Double?
    let resume: Double?
    let show: String?; let season: Int?; let episode: Int?; let epTitle: String?
    let showRk: String?
    let audio: [AudioTrack]?
    let subs: [SubTrack]?
    let chapters: [Chapter]?
    let markers: Markers?
    let qualities: [TvQuality]?
    let trickplay: TvTrickplay?

    private enum K: String, CodingKey {
        case duration, resume, show, season, episode, epTitle, showRk, audio, subs, chapters, markers, qualities, trickplay
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        duration = try? c.decode(Double.self, forKey: .duration)
        resume = try? c.decode(Double.self, forKey: .resume)
        show = try? c.decode(String.self, forKey: .show)
        season = try? c.decode(Int.self, forKey: .season)
        episode = try? c.decode(Int.self, forKey: .episode)
        epTitle = try? c.decode(String.self, forKey: .epTitle)
        if let v = try? c.decode(String.self, forKey: .showRk) { showRk = v }
        else if let v = try? c.decode(Int.self, forKey: .showRk) { showRk = String(v) }
        else { showRk = nil }
        audio = try? c.decode([AudioTrack].self, forKey: .audio)
        subs = try? c.decode([SubTrack].self, forKey: .subs)
        chapters = try? c.decode([Chapter].self, forKey: .chapters)
        markers = try? c.decode(Markers.self, forKey: .markers)
        qualities = try? c.decode([TvQuality].self, forKey: .qualities)
        trickplay = try? c.decode(TvTrickplay.self, forKey: .trickplay)
    }
}

/// The episode that follows the one playing.
struct NextEp: Decodable, Hashable {
    let id: String?
    let title: String?
    let episodeTitle: String?
    let sub: String?
    let still: String?
    let art: String?
    private enum K: String, CodingKey { case id, title, episodeTitle, sub, still, art }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        if let v = try? c.decode(String.self, forKey: .id) { id = v }
        else if let v = try? c.decode(Int.self, forKey: .id) { id = String(v) }
        else { id = nil }
        title = try? c.decode(String.self, forKey: .title)
        episodeTitle = try? c.decode(String.self, forKey: .episodeTitle)
        sub = try? c.decode(String.self, forKey: .sub)
        still = try? c.decode(String.self, forKey: .still)
        art = try? c.decode(String.self, forKey: .art)
    }
}

/// Which crossover event an episode belongs to ("Part 1 of 2").
struct EpisodeCrossover: Codable, Hashable { let name: String?; let part: Int?; let of: Int? }

/// An actor, director or writer: who they are, what of theirs you own, and what else they made.
struct PersonResp: Decodable {
    let found: Bool
    let name: String?
    let photo: String?
    let department: String?
    let bio: String?
    let owned: [Item]
    let more: [Item]
    private enum K: String, CodingKey { case found, name, photo, department, bio, owned, more }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        found = (try? c.decode(Bool.self, forKey: .found)) ?? false
        name = try? c.decode(String.self, forKey: .name)
        photo = try? c.decode(String.self, forKey: .photo)
        department = try? c.decode(String.self, forKey: .department)
        bio = try? c.decode(String.self, forKey: .bio)
        func unique(_ k: K) -> [Item] {
            var seen = Set<String>()
            return ((try? c.decode([Item].self, forKey: k)) ?? []).filter { !$0.id.isEmpty && seen.insert($0.id).inserted }
        }
        owned = unique(.owned)
        more = unique(.more)
    }
}

struct Episode: Codable, Hashable, Identifiable {
    let id: String
    let season: Int?; let episode: Int?
    let title: String?; let summary: String?
    let air: String?; let duration: Double?
    let rating: Double?; let still: String?
    let progress: Double?; let watched: Bool?
    let crossover: EpisodeCrossover?

    private enum K: String, CodingKey { case id, season, episode, title, summary, air, duration, rating, still, progress, watched, crossover }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        if let v = try? c.decode(String.self, forKey: .id) { id = v }
        else if let v = try? c.decode(Int.self, forKey: .id) { id = String(v) } else { id = "" }
        season = try? c.decode(Int.self, forKey: .season)
        episode = try? c.decode(Int.self, forKey: .episode)
        title = try? c.decode(String.self, forKey: .title)
        summary = try? c.decode(String.self, forKey: .summary)
        air = try? c.decode(String.self, forKey: .air)
        duration = try? c.decode(Double.self, forKey: .duration)
        rating = try? c.decode(Double.self, forKey: .rating)
        still = try? c.decode(String.self, forKey: .still)
        progress = try? c.decode(Double.self, forKey: .progress)
        watched = try? c.decode(Bool.self, forKey: .watched)
        crossover = try? c.decode(EpisodeCrossover.self, forKey: .crossover)
    }
    /// Seen to the end (by anyone in the house), or near enough on this profile.
    var isWatched: Bool { watched == true || (progress ?? 0) >= 95 }
}
struct SeasonBlock: Codable, Identifiable {
    var id: Int { season }
    let season: Int; let count: Int?; let watched: Int?; let episodes: [Episode]?
}
struct SeasonsResp: Codable { let seasons: [SeasonBlock]? }

struct UniverseCard: Codable, Hashable, Identifiable {
    let id: String
    let name: String?
    let accent: String?
    let count: Int?; let movieCount: Int?; let showCount: Int?
    let avgRating: Double?; let yearFrom: Int?; let yearTo: Int?
    let art: String?; let logo: String?; let poster: String?
    var lastWatched: Double? = nil      // when this profile last played anything in it
    var crossovers: Int? = nil          // how many crossover events it lists
    var logoInvert: Bool? = nil         // a dark logo that has to be shown in white
}
struct UniversesResp: Codable { let items: [UniverseCard]? }

// A crossover EVENT (e.g. "Crisis on Earth-X") and its parts in watch order. Decoded leniently,
// field by field, so one odd value can never blank the whole universe screen.
struct CrossoverPart: Codable, Hashable {
    let id: String?          // episode ratingKey; nil when the part isn't in the library
    let show: String?
    let showRk: String?
    let poster: String?      // the SHOW's poster
    let sub: String?         // "S4 · E8"
    let epTitle: String?
    let missing: Bool?
    let season: Int?
    let kind: String?        // "episode" | "season" | "film"
    let title: String?       // a film part's own title
    let onPath: Bool?        // it also has its own row on the timeline
    let step: Int?           // ...and this is that row's step number
    let epCount: Int?

    private enum K: String, CodingKey {
        case id, show, showRk, poster, sub, epTitle, missing, season, kind, title, onPath, step, epCount
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        func sid(_ k: K) -> String? {
            if let v = try? c.decode(String.self, forKey: k) { return v }
            if let v = try? c.decode(Int.self, forKey: k) { return String(v) }
            return nil
        }
        id = sid(.id); showRk = sid(.showRk)
        show = try? c.decode(String.self, forKey: .show)
        poster = try? c.decode(String.self, forKey: .poster)
        sub = try? c.decode(String.self, forKey: .sub)
        epTitle = try? c.decode(String.self, forKey: .epTitle)
        missing = try? c.decode(Bool.self, forKey: .missing)
        season = try? c.decode(Int.self, forKey: .season)
        kind = try? c.decode(String.self, forKey: .kind)
        title = try? c.decode(String.self, forKey: .title)
        onPath = try? c.decode(Bool.self, forKey: .onPath)
        step = try? c.decode(Int.self, forKey: .step)
        epCount = try? c.decode(Int.self, forKey: .epCount)
    }
}

struct Crossover: Codable, Hashable, Identifiable {
    let name: String?
    let parts: [CrossoverPart]?
    let year: Int?
    let yearFrom: Int?
    let air: String?
    let after: String?            // the title this event follows, for "Where this sits"
    let note: String?             // why, in a sentence, from the manifest
    let crossFranchise: Bool?
    let count: Int?
    let ownedCount: Int?
    let duration: Double?
    private let eid: String?
    var id: String { eid ?? name ?? "" }

    private enum K: String, CodingKey {
        case id, name, parts, year, yearFrom, air, after, note, crossFranchise, count, ownedCount, duration
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        func int(_ k: K) -> Int? {
            if let v = try? c.decode(Int.self, forKey: k) { return v }
            if let v = try? c.decode(String.self, forKey: k) { return Int(v) }
            return nil
        }
        eid = try? c.decode(String.self, forKey: .id)
        name = try? c.decode(String.self, forKey: .name)
        air = try? c.decode(String.self, forKey: .air)
        after = try? c.decode(String.self, forKey: .after)
        note = try? c.decode(String.self, forKey: .note)
        crossFranchise = try? c.decode(Bool.self, forKey: .crossFranchise)
        parts = try? c.decode([CrossoverPart].self, forKey: .parts)
        year = int(.year); yearFrom = int(.yearFrom)
        count = int(.count); ownedCount = int(.ownedCount)
        if let d = try? c.decode(Double.self, forKey: .duration) { duration = d }
        else if let d = int(.duration) { duration = Double(d) }
        else { duration = nil }
    }
}

/// A chapter of a universe's timeline: a name, a strapline, where it starts and how big it is.
struct Era: Codable, Hashable, Identifiable {
    let name: String?
    let sub: String?
    let at: Int?
    let count: Int?
    let films: Int?
    let shows: Int?
    var id: String { (name ?? "") + "@" + String(at ?? 0) }
}

/// A browse entry in a universe's Collections view: a sub-collection (which carries the films
/// inside it) or a single title that isn't in one.
struct SetGridEntry: Codable, Hashable, Identifiable {
    let type: String?
    let id: String
    let title: String?
    let count: Int?
    let have: Int?
    let poster: String?
    let art: String?
    let year: Int?
    let kind: String?
    let items: [Item]?

    private enum K: String, CodingKey { case type, id, title, count, have, poster, art, year, kind, items }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        func int(_ k: K) -> Int? {
            if let v = try? c.decode(Int.self, forKey: k) { return v }
            if let v = try? c.decode(String.self, forKey: k) { return Int(v) }
            return nil
        }
        if let v = try? c.decode(String.self, forKey: .id) { id = v }
        else if let v = try? c.decode(Int.self, forKey: .id) { id = String(v) }
        else { id = "" }
        type = try? c.decode(String.self, forKey: .type)
        title = try? c.decode(String.self, forKey: .title)
        poster = try? c.decode(String.self, forKey: .poster)
        art = try? c.decode(String.self, forKey: .art)
        kind = try? c.decode(String.self, forKey: .kind)
        count = int(.count); have = int(.have); year = int(.year)
        items = try? c.decode([Item].self, forKey: .items)
    }
}

/// A universe or a collection page. Decoded field by field (ids and years arrive as numbers or
/// text depending on where they came from), so one odd value never blanks the page.
struct SetDetail: Decodable {
    let id: String?
    let name: String?; let title: String?
    let accent: String?; let summary: String?
    let logo: String?; let art: String?; let poster: String?
    let logoInvert: Bool?
    let count: Int?; let movieCount: Int?; let showCount: Int?; let missingCount: Int?
    let yearFrom: Int?; let yearTo: Int?
    let hasChrono: Bool?; let order: String?
    let upNext: Item?
    let items: [Item]?
    let episodes: [Item]?
    let crossovers: [Crossover]?
    let eras: [Era]?
    let grid: [SetGridEntry]?
    let pathLength: Int?

    private enum K: String, CodingKey {
        case id, name, title, accent, summary, logo, art, poster, logoInvert, count, movieCount, showCount,
             missingCount, yearFrom, yearTo, hasChrono, order, upNext, items, episodes, crossovers,
             eras, grid, pathLength
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        func str(_ k: K) -> String? {
            if let v = try? c.decode(String.self, forKey: k) { return v }
            if let v = try? c.decode(Int.self, forKey: k) { return String(v) }
            return nil
        }
        func int(_ k: K) -> Int? {
            if let v = try? c.decode(Int.self, forKey: k) { return v }
            if let v = try? c.decode(Double.self, forKey: k) { return Int(v) }
            if let v = try? c.decode(String.self, forKey: k) { return Int(v) }
            return nil
        }
        id = str(.id); name = str(.name); title = str(.title); accent = str(.accent); summary = str(.summary)
        logo = str(.logo); art = str(.art); poster = str(.poster)
        logoInvert = try? c.decode(Bool.self, forKey: .logoInvert)
        count = int(.count); movieCount = int(.movieCount); showCount = int(.showCount); missingCount = int(.missingCount)
        yearFrom = int(.yearFrom); yearTo = int(.yearTo)
        hasChrono = try? c.decode(Bool.self, forKey: .hasChrono)
        order = str(.order)
        upNext = try? c.decode(Item.self, forKey: .upNext)
        items = try? c.decode([Item].self, forKey: .items)
        episodes = try? c.decode([Item].self, forKey: .episodes)
        crossovers = try? c.decode([Crossover].self, forKey: .crossovers)
        eras = try? c.decode([Era].self, forKey: .eras)
        grid = try? c.decode([SetGridEntry].self, forKey: .grid)
        pathLength = int(.pathLength)
    }
}
struct GenresResp: Codable { let genres: [String]? }

struct LiveProgram: Codable, Hashable { let rk: String?; let title: String?; let art: String?; let poster: String?; let year: Int?; let start: Double?; let end: Double?; let offset: Double? }
struct NextStub: Codable, Hashable { let title: String?; let start: Double? }
struct LiveChannel: Codable, Hashable, Identifiable {
    let id: String; let name: String?; let num: Int?; let accent: String?; let tagline: String?
    let now: LiveProgram?; let next: NextStub?
}
struct LiveResp: Codable { let channels: [LiveChannel]?; let serverNow: Double? }
/// A channel with what it shows over the next few hours.
struct LiveGuideChannel: Codable, Hashable, Identifiable {
    let id: String; let name: String?; let num: Int?; let accent: String?; let tagline: String?
    let programs: [LiveProgram]?
}
struct LiveGuideResp: Codable { let channels: [LiveGuideChannel]?; let serverNow: Double? }
struct LiveNowResp: Codable { let now: LiveProgram?; let serverNow: Double? }

// A viewer profile. The lock PIN never leaves the server; `locked` only says one is set.
struct TvProfile: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let color: String?
    let kid: Bool
    let locked: Bool

    private enum K: String, CodingKey { case id, name, color, kid, locked }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        if let v = try? c.decode(String.self, forKey: .id) { id = v }
        else if let v = try? c.decode(Int.self, forKey: .id) { id = String(v) } else { id = "" }
        name = (try? c.decode(String.self, forKey: .name)) ?? "Profile"
        color = try? c.decode(String.self, forKey: .color)
        kid = (try? c.decode(Bool.self, forKey: .kid)) ?? false
        locked = (try? c.decode(Bool.self, forKey: .locked)) ?? false
    }
    var tint: Color { Color(cssHex: color) ?? MX.brand }
}
struct TvProfilesResp: Decodable {
    let profiles: [TvProfile]
    let current: String?
    private enum K: String, CodingKey { case profiles, current }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        profiles = (try? c.decode([TvProfile].self, forKey: .profiles)) ?? []
        current = try? c.decode(String.self, forKey: .current)
    }
}
/// Who is signed in and what they may see (kids mode, guest members, Studio access).
struct TvMe: Decodable {
    let profile: TvProfile?
    let kid: Bool
    let guest: Bool
    let studio: Bool
    let allowedKinds: [String]
    let sid: String?                 // which server this is
    let lan: [String]                // its home-network addresses
    let edgeImages: Bool             // it answers /img.jpg (links Cloudflare keeps at its edge)
    private enum K: String, CodingKey { case profile, kid, guest, studio, allowedKinds, sid, lan, edgeImages }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        profile = try? c.decode(TvProfile.self, forKey: .profile)
        kid = (try? c.decode(Bool.self, forKey: .kid)) ?? false
        guest = (try? c.decode(Bool.self, forKey: .guest)) ?? false
        studio = (try? c.decode(Bool.self, forKey: .studio)) ?? false
        allowedKinds = (try? c.decode([String].self, forKey: .allowedKinds)) ?? []
        sid = try? c.decode(String.self, forKey: .sid)
        lan = (try? c.decode([String].self, forKey: .lan)) ?? []
        edgeImages = (try? c.decode(Bool.self, forKey: .edgeImages)) ?? false
    }
}
struct SelectResp: Codable { let ok: Bool?; let locked: Bool? }
struct TvList: Decodable, Identifiable {
    let id: String
    let name: String?
    let items: [Item]?
    private enum K: String, CodingKey { case id, name, items }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        if let v = try? c.decode(String.self, forKey: .id) { id = v }
        else if let v = try? c.decode(Int.self, forKey: .id) { id = String(v) } else { id = UUID().uuidString }
        name = try? c.decode(String.self, forKey: .name)
        items = try? c.decode([Item].self, forKey: .items)
    }
}
struct MyListResp: Decodable {
    let watchlist: [Item]
    let favorites: [Item]
    let lists: [TvList]
    private enum K: String, CodingKey { case watchlist, favorites, lists }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        watchlist = (try? c.decode([Item].self, forKey: .watchlist)) ?? []
        favorites = (try? c.decode([Item].self, forKey: .favorites)) ?? []
        lists = (try? c.decode([TvList].self, forKey: .lists)) ?? []
    }
}
struct DiscoverSection: Codable, Identifiable {
    let label: String?
    let items: [Item]?
    var id: String { label ?? "" }
}
struct DiscoverResp: Codable { let sections: [DiscoverSection]? }

struct SearchResp: Codable { let items: [Item]?; let total: Int? }
struct LibraryResp: Codable { let items: [Item]?; let total: Int?; let kind: String? }
struct SessionResp: Codable { let authed: Bool? }
struct OkResp: Codable { let ok: Bool? }
struct TvCut: Codable { let start: Double; let end: Double; let action: String?; let category: String? }
struct FilterResp: Codable { let on: Bool?; let level: String?; let cuts: [TvCut]? }
struct TvStats: Codable {
    let period: String?; let empty: Bool?; let plays: Int?; let watchHours: Double?; let activeUsers: Int?
    let filmPlays: Int?; let episodePlays: Int?
    /// `full` is the bucket spelled out ("Sat, Dec 5"); `label` is the short axis tick.
    struct Point: Codable { let label: String?; let full: String?; let plays: Int?; let hours: Double? }
    struct Lib: Codable { let name: String?; let plays: Int? }
    struct User: Codable { let name: String?; let plays: Int?; let hours: Double?; let last: String? }
    struct Title: Codable { let title: String?; let plays: Int?; let type: String?; let poster: String?; let rk: String? }
    struct Prev: Codable { let plays: Int?; let watchHours: Double? }
    struct Peak: Codable { let streams: Int? }
    let series: [Point]?; let byLibrary: [Lib]?; let topUsers: [User]?; let topTitles: [Title]?
    /// The same-length stretch before this one, and the most streams at once.
    let prev: Prev?; let peak: Peak?
    /// Plays by weekday (Sunday first) and hour of day: 7 rows of 24.
    let heat: [[Int]]?
}
struct TopColorResp: Codable { let r: Int?; let g: Int?; let b: Int? }

// ─── Networking store ────────────────────────────────────────────────────────
@MainActor
final class TvStore: ObservableObject {
    @Published var baseURL = UserDefaults.standard.string(forKey: "tvBaseURL") ?? ""
    @Published var authed = false
    @Published var connecting = false
    @Published var error: String?
    @Published var profiles: [TvProfile] = []
    @Published var me: TvMe?
    /// True once this launch has a viewer: a picked profile, or a member who has no picker.
    @Published var profileChosen = false
    /// A title the Top Shelf asked for (marquee://title/<id> or marquee://play/<id>), waiting
    /// until someone is signed in and a profile is chosen.
    @Published var pendingLink: URL?

    var profile: TvProfile? { me?.profile }
    var isKid: Bool { me?.kid ?? false }

    private var tunes: [String: ThemeTune] = [:]        // music already brought here (see warmTheme)
    private var tuneChecked: [String: Date] = [:]       // when the server last said each of those is still the page's tune
    private var tuneFiles: [URL] = []
    private static let tuneFresh: TimeInterval = 600    // a copy checked this recently is not asked about again

    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.httpCookieStorage = HTTPCookieStorage.shared
        c.httpCookieAcceptPolicy = .always
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.timeoutIntervalForRequest = 25
        return URLSession(configuration: c)
    }()

    /// The server's address on the home network, once it has been found and proven to be the
    /// same server (see useHomeNetworkIfHere). Everything is asked for there while it is set:
    /// pictures and video stay inside the house instead of going out to the internet and back.
    @Published private(set) var localOrigin: String?
    private var localFailures = 0

    /// Where requests go: the home-network address when there is one, else the address signed in with.
    var origin: String { localOrigin ?? publicOrigin }

    /// The address that was typed at sign-in.
    var publicOrigin: String {
        var b = baseURL.trimmingCharacters(in: .whitespaces)
        if b.isEmpty { return "" }
        if !b.hasPrefix("http") {
            let host = String(b.split(separator: "/").first ?? Substring(b))
            let hostOnly = String(host.split(separator: ":").first ?? Substring(host))
            let parts = hostOnly.split(separator: ".")
            let isIP = parts.count == 4 && parts.allSatisfy { Int($0) != nil }
            b = (isIP ? "http://" : "https://") + b
        }
        if b.hasSuffix("/") { b.removeLast() }
        return b
    }

    /// Away from home, pictures come through Cloudflare, which only keeps a copy near the viewer
    /// for links that end like a picture file. "/img.jpg" is the same picture as "/img".
    private var imgPath: String {
        (localOrigin == nil && (me?.edgeImages ?? false) && publicOrigin.hasPrefix("https://")) ? "/img.jpg" : "/img"
    }

    func img(_ rk: String, _ t: String, w: Int? = nil) -> URL? {
        var s = "\(origin)\(imgPath)?rk=\(rk)&t=\(t)"
        if let w { s += "&w=\(w)" }
        return URL(string: s)
    }

    /// Prefer a server-provided absolute-ish path; else build from rk+type.
    func imageURL(_ path: String?) -> URL? {
        guard var p = path, !p.isEmpty else { return nil }
        if p.hasPrefix("http") { return URL(string: p) }
        if !p.hasPrefix("/") { p = "/" + p }
        if p.hasPrefix("/img?") { p = imgPath + String(p.dropFirst(4)) }
        return URL(string: origin + p)
    }

    private func req(_ path: String, method: String = "GET", json: [String: Any]? = nil) -> URLRequest? {
        guard let u = URL(string: origin + path) else { return nil }
        var r = URLRequest(url: u)
        r.httpMethod = method
        if let json {
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: json)
        }
        return r
    }

    /// Simulator build check: answer from canned JSON files instead of a server.
    private func demoData(_ path: String) -> Data? {
        guard let dir = TvDebug.demoDir else { return nil }
        let slug = String(path.map { $0.isLetter || $0.isNumber ? $0 : "_" }).trimmingCharacters(in: CharacterSet(charactersIn: "_"))
        // demo/live holds a real, full-size Movies page; anything it lacks comes from demo/data
        return FileManager.default.contents(atPath: dir + "/" + slug + ".json")
            ?? FileManager.default.contents(atPath: (dir as NSString).deletingLastPathComponent + "/data/" + slug + ".json")
    }

    private func get<T: Decodable>(_ path: String, _ type: T.Type) async -> T? {
        if TvDebug.demo {
            // the full-size copy also answers as slowly as a real server can
            if TvDebug.demoDir?.hasSuffix("/live") == true { try? await Task.sleep(nanoseconds: 900_000_000) }
            guard let d = demoData(path) else { return nil }
            return try? JSONDecoder().decode(T.self, from: d)
        }
        guard let r = req(path) else { return nil }
        let data: Data
        do {
            data = try await session.data(for: r).0
            localFailures = 0
        } catch {
            // moving on to another page cancels what the last one was still asking for; that says
            // nothing about whether the server can be reached
            if !Task.isCancelled, (error as? URLError)?.code != .cancelled { noteUnreachable() }
            return nil
        }
        guard let v = try? JSONDecoder().decode(T.self, from: data) else { return nil }
        if let u = cacheURL(path) { try? data.write(to: u, options: .atomic) }
        return v
    }

    /// The home-network address stopped answering (the TV moved, or the server's address changed):
    /// go back to the address that was signed in with, and ask who is watching again, because
    /// the profile was chosen on the other address.
    private func noteUnreachable() {
        guard localOrigin != nil else { return }
        localFailures += 1
        if localFailures >= 3 {
            localOrigin = nil
            localFailures = 0
            profileChosen = false
        }
    }

    /// If this TV is on the same network as the server, talk to it directly. The server lists its
    /// home-network addresses; each is asked for a one-time proof that only the real server can
    /// make, and the proof is checked over the address that was signed in with. Another machine
    /// that merely sits at the same address on some other network cannot pass.
    private func useHomeNetworkIfHere() async {
        guard !TvDebug.demo, localOrigin == nil, let me, me.sid != nil else { return }
        let candidates = me.lan.filter { $0 != publicOrigin && $0.hasPrefix("http://") }
        guard !candidates.isEmpty else { return }
        let nonce = (0..<32).map { _ in String("0123456789abcdef".randomElement()!) }.joined()
        struct Proof: Codable { let proof: String? }
        struct Ok: Codable { let ok: Bool? }

        let found: (String, String)? = await withTaskGroup(of: (String, String)?.self) { group in
            for c in candidates {
                group.addTask {
                    guard let u = URL(string: c + "/api/lan/proof?n=" + nonce) else { return nil }
                    let cfg = URLSessionConfiguration.ephemeral
                    cfg.timeoutIntervalForRequest = 1.5
                    cfg.httpShouldSetCookies = false
                    guard let (d, resp) = try? await URLSession(configuration: cfg).data(from: u),
                          (resp as? HTTPURLResponse)?.statusCode == 200,
                          let p = (try? JSONDecoder().decode(Proof.self, from: d))?.proof, !p.isEmpty else { return nil }
                    return (c, p)
                }
            }
            for await r in group { if let r { group.cancelAll(); return r } }
            return nil
        }
        guard let (addr, proof) = found,
              let ok = await get("/api/lan/check?n=\(nonce)&p=\(enc(proof))", Ok.self), ok.ok == true,
              let pub = URL(string: publicOrigin), let host = URL(string: addr)?.host else { return }
        // the same sign-in on the home-network address (the profile is chosen after this)
        for c in HTTPCookieStorage.shared.cookies(for: pub) ?? [] where c.name == "mgx" || c.name == "mgxs" {
            let props: [HTTPCookiePropertyKey: Any] = [
                .name: c.name, .value: c.value, .domain: host, .path: "/",
                .expires: c.expiresDate ?? Date().addingTimeInterval(365 * 86400),
            ]
            if let n = HTTPCookie(properties: props) { HTTPCookieStorage.shared.setCookie(n) }
        }
        localFailures = 0
        localOrigin = addr
    }

    // Last-known copies of the big pages, kept per profile, so a screen draws at once from the
    // previous visit and then refreshes in place.
    private static let keep: Set<String> = ["/api/home", "/api/universes", "/api/mylist", "/api/discover"]
    private func cacheURL(_ path: String) -> URL? {
        guard TvStore.keep.contains(path) || path.hasPrefix("/api/library/home") else { return nil }
        guard let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let slug = String(path.map { $0.isLetter || $0.isNumber ? $0 : "_" })
        return dir.appendingPathComponent("page_\(profile?.id ?? "member")\(slug).json")
    }
    func cached<T: Decodable>(_ path: String, _ type: T.Type) -> T? {
        if TvDebug.demo { return nil }
        guard let u = cacheURL(path), let d = try? Data(contentsOf: u) else { return nil }
        return try? JSONDecoder().decode(T.self, from: d)
    }

    @discardableResult
    private func post(_ path: String, _ json: [String: Any]) async -> Data? {
        if TvDebug.demo { return Data("{\"ok\":true}".utf8) }
        guard let r = req(path, method: "POST", json: json) else { return nil }
        return try? await session.data(for: r).0
    }

    // Auth
    func setBase(_ s: String) { baseURL = s.trimmingCharacters(in: .whitespaces); UserDefaults.standard.set(baseURL, forKey: "tvBaseURL") }
    func clearBase() { baseURL = ""; authed = false; UserDefaults.standard.removeObject(forKey: "tvBaseURL") }

    func login(pin: String) async {
        connecting = true; error = nil
        defer { connecting = false }
        guard let r = req("/api/login", method: "POST", json: ["pin": pin]) else { error = "Bad server address"; return }
        do {
            let (data, _) = try await session.data(for: r)
            let ok = (try? JSONDecoder().decode(OkResp.self, from: data))?.ok ?? false
            if ok {
                UserDefaults.standard.set(pin, forKey: "tvPin")
                authed = true
            } else { error = "Incorrect PIN" }
        } catch { self.error = "Couldn't reach the server" }
    }

    func restore() async {
        if TvDebug.demo { baseURL = "https://demo.invalid"; authed = true; return }
        guard !authed, !baseURL.isEmpty else { return }
        if let s = await get("/api/session", SessionResp.self), s.authed == true { authed = true; return }
        if let pin = UserDefaults.standard.string(forKey: "tvPin"), !pin.isEmpty { await login(pin: pin) }
    }

    // Profiles
    /// Loads who can watch here. A member signed in with their own PIN has no picker: the
    /// server refuses the profile list, so they go straight in.
    func loadViewer() async {
        me = await get("/api/me", TvMe.self)
        await loadLibraries()
        await useHomeNetworkIfHere()
        let list = (await get("/api/profiles", TvProfilesResp.self))?.profiles ?? []
        profiles = list
        if (me?.guest ?? false) || list.isEmpty { profileChosen = true }
    }

    /// Bumped when the library list changes, so the top bar draws itself again.
    @Published var libsStamp = 0
    private struct LibsResp: Decodable {
        struct Lib: Decodable { let kind: String; let name: String; let custom: Bool?; let empty: Bool? }
        let items: [Lib]
    }
    /// The server's own list of libraries: the usual ones under the names their owner chose, then
    /// any library the owner added. A server that runs on its own folders also marks the usual
    /// ones that have no folder yet (`empty`), and those are left out. A server with Plex behind
    /// it marks none, so nothing is hidden there. Left as it is when the server is older or silent.
    func loadLibraries() async {
        guard let r = await get("/api/libraries", LibsResp.self), !r.items.isEmpty else { return }
        var seen = Set<String>()
        var usual: [TvLib] = []
        var added: [TvLib] = []
        var empty = Set<String>()
        for l in r.items {
            let id = l.kind == "kidsmovies" ? "kids" : l.kind      // the app calls the kids film library "kids"
            let name = (id == "kids" && l.name == "Kids Movies") ? "Kids" : l.name
            guard seen.insert(id).inserted else { continue }
            if l.empty == true { empty.insert(id); continue }
            if l.custom == true { added.append(TvLib(id: id, name: name)) } else { usual.append(TvLib(id: id, name: name)) }
        }
        if usual.isEmpty && added.isEmpty {
            // no library has a folder yet: the usual list, as on a server that did not answer
            TV_LIBS = TvLib.usual
            TV_LIBS_EMPTY = []
        } else {
            TV_LIBS = usual + added
            TV_LIBS_EMPTY = empty
        }
        libsStamp += 1
    }

    enum SelectResult { case ok, needsPin, failed }
    func selectProfile(_ p: TvProfile, pin: String? = nil) async -> SelectResult {
        var body: [String: Any] = ["id": p.id]
        if let pin { body["pin"] = pin }
        guard let data = await post("/api/profiles/select", body),
              let r = try? JSONDecoder().decode(SelectResp.self, from: data) else { return .failed }
        if r.ok == true {
            UserDefaults.standard.set(p.id, forKey: "tvLastProfile")
            me = await get("/api/me", TvMe.self)
            // what this profile may open, and anything the owner has added or set up since
            if !TvDebug.demo { await loadLibraries() }
            profileChosen = true
            return .ok
        }
        return r.locked == true ? .needsPin : .failed
    }
    var lastProfileId: String? { UserDefaults.standard.string(forKey: "tvLastProfile") }

    /// Back to "Who's watching?".
    func switchProfile() async {
        await post("/api/profiles/switch", [:])
        profileChosen = false
    }

    func signOut() {
        HTTPCookieStorage.shared.cookies?.forEach { HTTPCookieStorage.shared.deleteCookie($0) }
        UserDefaults.standard.removeObject(forKey: "tvPin")
        me = nil; profiles = []; profileChosen = false; authed = false
        localOrigin = nil
        TV_LIBS = TvLib.usual; TV_LIBS_EMPTY = []       // the next server may be another one
        tunes = [:]; tuneChecked = [:]
        ShelfLink.save(nil)
        TVTopShelfContentProvider.topShelfContentDidChange()
    }

    // Top Shelf
    /// Hands the Top Shelf helper the server address and a pass for this viewer's shelf, then
    /// asks the Apple TV home screen to redraw it. Called when a profile starts watching.
    func linkTopShelf() async {
        guard !TvDebug.demo else { return }
        struct Tok: Codable { let token: String? }
        guard let t = (await get("/api/topshelf/token", Tok.self))?.token, !t.isEmpty else { return }
        let link = ShelfLink.Link(origin: publicOrigin, token: t)
        if ShelfLink.load() != link { ShelfLink.save(link) }
        TVTopShelfContentProvider.topShelfContentDidChange()
    }

    // Trailers
    enum TrailerState: Equatable { case ready(URL), working, unavailable, failed }
    /// Where a trailer stands on the server. Asking starts the fetch, so this is also how a
    /// title page gets its trailer ready before the button is pressed.
    func trailer(_ key: String) async -> TrailerState {
        if TvDebug.demo {
            if key == "wait" { return .working }
            if key == "none" { return .unavailable }
            return URL(string: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8").map { TrailerState.ready($0) } ?? .failed
        }
        struct Resp: Codable { let state: String?; let url: String? }
        guard let r = await get("/api/trailer/prepare?key=\(enc(key))", Resp.self) else { return .failed }
        switch r.state ?? "" {
        case "ready":
            if let u = r.url, let full = URL(string: u.hasPrefix("http") ? u : origin + u) { return .ready(full) }
            return .failed
        case "working": return .working
        case "failed": return .failed
        default: return .unavailable            // a server from before trailers played in the app
        }
    }

    /// One question to the server about a page's music.
    private enum TuneReply { case ready(ThemeTune), working, silent, unknown }
    private func askTune(_ kind: String, _ id: String, warm: Bool) async -> TuneReply {
        struct Resp: Codable { let state: String?; let key: String?; let v: String?; let url: String? }
        let ident = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? id
        guard let r = req("/api/theme?type=\(kind)&id=\(ident)&\(warm ? "warm=1" : "wait=15")"),
              let data = try? await session.data(for: r).0,
              let a = try? JSONDecoder().decode(Resp.self, from: data) else { return .unknown }
        if a.state == "ready", let u = a.url, let k = a.key, let full = URL(string: u.hasPrefix("http") ? u : origin + u) {
            return .ready(ThemeTune(key: "\(k).\(a.v ?? "")", url: full))
        }
        if a.state == "working" { return .working }
        return a.state == "none" ? .silent : .unknown       // "none": no tune, or the owner chose silence
    }

    /// The music for a page, or nil when there is none. The server fetches a new one in a few seconds.
    func themeTune(_ kind: String, _ id: String, warm: Bool = false) async -> ThemeTune? {
        if TvDebug.demo {
            guard TvDebug.sceneIs("runmusic") else { return nil }
            return URL(string: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8").map { ThemeTune(key: "demo", url: $0) }
        }
        if let t = tunes["\(kind)|\(id)"] { return t }
        for _ in 0..<(warm ? 1 : 3) {
            guard !Task.isCancelled else { return nil }
            switch await askTune(kind, id, warm: warm) {
            case .ready(let t): return t
            case .working: continue
            case .silent, .unknown: return nil
            }
        }
        return nil
    }

    /// A page's music was already on this Apple TV (`old`), so it could start at once. The owner
    /// can give a page another tune, another starting point or none at any time, so a copy last
    /// checked more than ten minutes ago is checked again with one quick question. Answers nil
    /// when nothing changed, or when the server could not say.
    func themeChange(_ kind: String, _ id: String, from old: ThemeTune) async -> ThemeChange? {
        guard !TvDebug.demo else { return nil }
        let k = "\(kind)|\(id)"
        if tunes[k]?.key == old.key, let at = tuneChecked[k], Date().timeIntervalSince(at) < TvStore.tuneFresh { return nil }
        switch await askTune(kind, id, warm: true) {
        case .ready(let now):
            if now.key == old.key {
                if tunes[k]?.key == old.key { tuneChecked[k] = Date() }
                return nil
            }
            if let here = tunes[k], here.key == now.key { return .tune(here) }       // it was brought here meanwhile
            tunes[k] = nil
            tuneChecked[k] = nil
            Task { [weak self] in                                                    // so that next time it starts at once
                guard let self else { return }
                await self.keepTune(k, now)
            }
            return .tune(now)
        case .silent:
            if tunes[k]?.key == old.key { tunes[k] = nil; tuneChecked[k] = nil }
            return .silent
        case .working, .unknown:
            return nil                      // keep what is here, and ask again next time
        }
    }

    /// The remote is resting on this card: bring its music here now, so that it starts with the
    /// page instead of after a download. A copy that is already here is checked instead (the
    /// owner may have changed the tune), so the page opens knowing.
    func warmTheme(_ kind: String, _ id: String) async {
        guard !TvDebug.demo, TvThemes.current != "off" else { return }
        let k = "\(kind)|\(id)"
        if let have = tunes[k] {
            _ = await themeChange(kind, id, from: have)
            return
        }
        guard let t = await themeTune(kind, id, warm: true), !t.url.isFileURL, !Task.isCancelled else { return }
        await keepTune(k, t)
    }

    /// Brings a tune's file here and notes it for its page. About a megabyte; the last dozen are kept.
    private func keepTune(_ k: String, _ t: ThemeTune) async {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("themes", isDirectory: true)
        let file = dir.appendingPathComponent(t.key + ".mp3")
        if !FileManager.default.fileExists(atPath: file.path) {
            guard let (data, resp) = try? await session.data(from: t.url),
                  (resp as? HTTPURLResponse)?.statusCode == 200, !data.isEmpty else { return }
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            guard (try? data.write(to: file, options: .atomic)) != nil else { return }
        }
        tunes[k] = ThemeTune(key: t.key, url: file)
        tuneChecked[k] = Date()
        tuneFiles.removeAll { $0 == file }
        tuneFiles.append(file)
        while tuneFiles.count > 12 {
            let old = tuneFiles.removeFirst()
            tunes = tunes.filter { $0.value.url != old }
            try? FileManager.default.removeItem(at: old)
        }
        tuneChecked = tuneChecked.filter { tunes[$0.key] != nil }
    }

    /// "Play me this title's trailer": the server picks the best one, fetches it when it is new
    /// (about three seconds), and says where the film part and the picture are.
    func titleTrailer(_ tmdb: Int, show: Bool) async -> TitleTrailer? {
        if TvDebug.demo {
            guard TvDebug.sceneIs("stage") || TvDebug.sceneIs("runonce") else { return nil }
            // the "once" test joins near the end, so it can watch the trailer finish
            return URL(string: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8").map { TitleTrailer(url: $0, start: TvDebug.sceneIs("runonce") ? 580 : 0) }
        }
        struct Resp: Codable {
            let state: String?; let url: String?
            let w: Double?; let h: Double?; let dur: Double?; let start: Double?
            let crop: [Double]?
        }
        for _ in 0..<3 {
            guard !Task.isCancelled,
                  let r = req("/api/trailer/play?tmdb=\(tmdb)&type=\(show ? "tv" : "movie")&wait=12"),
                  let data = try? await session.data(for: r).0,
                  let a = try? JSONDecoder().decode(Resp.self, from: data) else { return nil }
            if a.state == "ready", let u = a.url, let full = URL(string: u.hasPrefix("http") ? u : origin + u) {
                return TitleTrailer(url: full, start: a.start ?? 0, crop: a.crop ?? [],
                                    width: a.w ?? 1920, height: a.h ?? 1080, duration: a.dur ?? 0)
            }
            if a.state != "working" { return nil }
        }
        return nil
    }

    // Data
    func myList() async -> MyListResp? { await get("/api/mylist", MyListResp.self) }
    func discover() async -> [DiscoverSection] { (await get("/api/discover", DiscoverResp.self))?.sections ?? [] }

    /// What Play starts for a title: a film plays itself; a series plays the episode in
    /// progress, or its first one.
    func playableId(_ it: Item) async -> String {
        guard it.isShow, it.showRk == nil else { return it.id }
        let all = (await seasons(it.id)).flatMap { $0.episodes ?? [] }
        return TvStore.upNext(all)?.id ?? it.id
    }

    /// The episode a series is up to: the one in progress, else the one after the last watched,
    /// else the first.
    nonisolated static func upNext(_ all: [Episode]) -> Episode? {
        if let p = all.first(where: { ($0.progress ?? 0) > 1 && ($0.progress ?? 0) < 95 }) { return p }
        if let last = all.lastIndex(where: { $0.isWatched }), last + 1 < all.count { return all[last + 1] }
        return all.first(where: { ($0.season ?? 0) > 0 }) ?? all.first
    }

    /// A backdrop for a CARD. Cards are at most ~420 points wide, so they use the 1280-wide copy
    /// (approved for cards on Nov 16 2026). Heroes and title pages keep the full-size original.
    func cardArtURL(_ it: Item) -> URL? {
        let raw = it.cardArt ?? it.art
        guard var p = raw, !p.isEmpty else { return img(it.showRk ?? it.id, "artmed") }
        if p.hasPrefix("/img?") {
            if p.contains("fx=") { if !p.contains("&w=") { p += "&w=1280" } }
            else { p = p.replacingOccurrences(of: "t=art&", with: "t=artmed&") }
            if p.hasSuffix("t=art") { p = String(p.dropLast(5)) + "t=artmed" }
        } else if p.hasPrefix("https://image.tmdb.org/t/p/original/") {
            p = p.replacingOccurrences(of: "/t/p/original/", with: "/t/p/w1280/")
        }
        return imageURL(p)
    }

    /// The title's logo, sized for a card or for the hero.
    func logoURL(_ it: Item, hero: Bool = false) -> URL? {
        if let l = it.logo, !l.isEmpty { return imageURL(l) }
        return hero ? img(it.showRk ?? it.id, "logo", w: 1400) : img(it.showRk ?? it.id, "cardlogo", w: 640)
    }

    func home() async -> Home? { await get("/api/home", Home.self) }
    func libraryHome(_ kind: String) async -> LibHome? { await get("/api/library/home?kind=\(kind)", LibHome.self) }
    func item(_ id: String) async -> Item? { await itemAnswer(id).item }
    /// A title's details. The server answers 403 for a title this profile may not open (its
    /// rating, its library or a blocked genre); that is told apart from a server that is away.
    func itemAnswer(_ id: String) async -> ItemAnswer {
        let path = "/api/item?id=\(enc(id))"
        if TvDebug.demo {
            let canned = await get(path, Item.self)
            return ItemAnswer(item: canned, blocked: false)
        }
        guard let r = req(path) else { return ItemAnswer(item: nil, blocked: false) }
        do {
            let (data, resp) = try await session.data(for: r)
            localFailures = 0
            if (resp as? HTTPURLResponse)?.statusCode == 403 { return ItemAnswer(item: nil, blocked: true) }
            let found = try? JSONDecoder().decode(Item.self, from: data)
            return ItemAnswer(item: found, blocked: false)
        } catch {
            if !Task.isCancelled, (error as? URLError)?.code != .cancelled { noteUnreachable() }
            return ItemAnswer(item: nil, blocked: false)
        }
    }
    func seasons(_ id: String) async -> [SeasonBlock] { (await get("/api/seasons?id=\(enc(id))", SeasonsResp.self))?.seasons ?? [] }
    func playInfo(_ id: String) async -> PlayInfo? { await get("/api/playinfo?id=\(enc(id))", PlayInfo.self) }
    func contentFilter(_ id: String, lvl: String?) async -> FilterResp? {
        let q = (lvl != nil && !(lvl ?? "").isEmpty) ? "&lvl=\(enc(lvl!))" : ""
        return await get("/api/filter?id=\(enc(id))" + q, FilterResp.self)
    }
    func stats(_ period: String) async -> TvStats? { await get("/api/studio/stats?period=\(enc(period))", TvStats.self) }
    func nextEpisode(_ id: String) async -> NextEp? {
        guard let n = await get("/api/next?id=\(enc(id))", NextEp.self), !(n.id ?? "").isEmpty else { return nil }
        return n
    }
    func person(_ name: String) async -> PersonResp? { await get("/api/person?name=\(encQ(name))", PersonResp.self) }
    /// Other well-rated titles of the same kind and first genre (the web app's "More Like This").
    func moreLike(_ it: Item) async -> [Item] {
        guard let g = it.genres?.first, !g.isEmpty else { return [] }
        let kind = it.isShow ? "shows" : "movies"
        let r = await get("/api/library?kind=\(kind)&sort=rating&genre=\(encQ(g))&start=0&size=18", LibraryResp.self)
        return (r?.items ?? []).filter { $0.id != it.id }
    }
    /// Asks the server to build the scrubber's preview pictures; true once they exist.
    func trickplayReady(_ id: String) async -> Bool {
        struct T: Codable { let status: String? }
        return (await get("/api/trickplay?id=\(enc(id))", T.self))?.status == "ready"
    }
    /// A file from the server as it is (subtitles, the scrubber picture).
    func raw(_ path: String) async -> Data? {
        if TvDebug.demo, !path.hasPrefix("http") { return demoData(path) }
        guard let u = path.hasPrefix("http") ? URL(string: path) : URL(string: origin + path) else { return nil }
        guard let (d, resp) = try? await session.data(from: u), (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return d
    }
    func search(_ q: String) async -> [Item] { (await get("/api/search?q=\(enc(q))", SearchResp.self))?.items ?? [] }
    func universes() async -> [UniverseCard] { (await get("/api/universes", UniversesResp.self))?.items ?? [] }
    func universe(_ id: String, order: String? = nil) async -> SetDetail? {
        await get("/api/universe?id=\(enc(id))" + (order != nil ? "&order=\(order!)" : ""), SetDetail.self)
    }
    func collection(_ id: String) async -> SetDetail? { await get("/api/collection?id=\(enc(id))", SetDetail.self) }
    /// One page of a library's wall.
    func library(_ kind: String, sort: String, genre: String, unwatched: Bool, start: Int, size: Int = 60) async -> LibraryResp? {
        await get("/api/library?kind=\(kind)&sort=\(sort)&genre=\(encQ(genre))&unwatched=\(unwatched ? 1 : 0)&start=\(start)&size=\(size)", LibraryResp.self)
    }
    func genres(_ kind: String) async -> [String] { (await get("/api/genres?kind=\(kind)", GenresResp.self))?.genres ?? [] }
    func collections(_ kind: String) async -> [Item] {
        ((await get("/api/collections?kind=\(kind)", LibraryResp.self))?.items ?? []).filter { !$0.id.isEmpty }
    }
    func liveChannels() async -> LiveResp? { await get("/api/live/channels", LiveResp.self) }
    func liveGuide(from: Double, to: Double) async -> LiveGuideResp? {
        // the canned guide is one frozen moment, whatever the clock says
        if TvDebug.demo { return await get("/api/live/guide", LiveGuideResp.self) }
        return await get("/api/live/guide?from=\(Int(from))&to=\(Int(to))", LiveGuideResp.self)
    }
    func liveNow(_ channel: String) async -> LiveNowResp? { await get("/api/live/now?channel=\(enc(channel))", LiveNowResp.self) }
    /// What is popular this week, owned or not ("movie" or "show").
    func trending(_ kind: String) async -> [Item] { (await get("/api/trending?kind=\(kind)", SearchResp.self))?.items ?? [] }
    func topColor(_ rk: String) async -> Color? {
        guard let c = await get("/api/topcolor?rk=\(enc(rk))", TopColorResp.self), let r = c.r, let g = c.g, let b = c.b else { return nil }
        return Color(red: Double(r)/255, green: Double(g)/255, blue: Double(b)/255)
    }

    // Prewarm: warm the probe + kick the first HLS segment so playback starts near-instantly
    // when the user actually presses Play (ffmpeg is already spinning).
    func prewarm(_ id: String) {
        Task { [weak self] in
            guard let self else { return }
            _ = await self.playInfo(id)
            if let m = URL(string: "\(self.origin)/hls/\(id)/master_a0.m3u8") { _ = try? await self.session.data(from: m) }
            if let seg = URL(string: "\(self.origin)/hls/\(id)/q720_a0/seg00000.ts") { _ = try? await self.session.data(from: seg) }
        }
    }

    // Stream. "tvQuality" == "2160" streams the 4K variant directly (the ABR master caps at
    // 1080 on purpose); anything else uses the adaptive master.
    /// Auto quality plays the adaptive stream. A fixed quality, or a picture-based subtitle that
    /// has to be drawn into the video, plays that one variant.
    /// noOriginal: leave the file's own picture out of the adaptive stream (it failed to play here).
    func streamURL(_ id: String, quality: String = "", audio: Int = 0, burnSub: Int? = nil, noOriginal: Bool = false) async -> URL? {
        if TvDebug.demo {
            return URL(string: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8")
        }
        let path: String
        if quality.isEmpty && burnSub == nil {
            path = "/hls/\(id)/master_a\(audio).m3u8" + (noOriginal ? "?o=0" : "")
        } else {
            let q = quality.isEmpty ? "1080" : quality
            let s = burnSub.map { "_s\($0)" } ?? ""
            path = "/hls/\(id)/q\(q)_a\(audio)\(s)/index.m3u8"
        }
        struct Tok: Codable { let token: String? }
        guard let t = await get("/api/casttoken?id=\(enc(id))", Tok.self), let tok = t.token else {
            return URL(string: "\(origin)\(path)")
        }
        return URL(string: "\(origin)\(path)\(path.contains("?") ? "&" : "?")st=\(tok)")
    }

    /// For screens that keep their own models in their own file.
    func fetch<T: Decodable>(_ path: String, _ type: T.Type) async -> T? { await get(path, type) }

    // Studio
    /// Starts one of the maintenance jobs and says, in a sentence, what happened.
    func studioRun(_ job: String) async -> String {
        struct R: Decodable { let total: Int?; let fixed: Int?; let checked: Int?; let added: Int? }
        func read(_ d: Data?) -> R? { d.flatMap { try? JSONDecoder().decode(R.self, from: $0) } }
        switch job {
        case "rescan":
            return await post("/api/library/rescan", [:]) != nil ? "Library refresh started." : "Could not reach the server."
        case "warm":
            if TvDebug.demo { return "Warming artwork." }
            guard let r = await get("/api/imgcache/warm", R.self) else { return "Could not reach the server." }
            return (r.total ?? 0) > 0 ? "Warming \(r.total ?? 0) pictures." : "Artwork is already warm."
        case "recover":
            guard let d = await post("/api/studio/downloads/recover", [:]) else { return "Could not reach the server." }
            let r = read(d)
            return "Checked \(r?.checked ?? 0) downloads, replaced \(r?.fixed ?? 0)."
        case "scan":
            return await post("/api/catalog/scan", [:]) != nil ? "File scan started." : "Could not reach the server."
        default:
            return ""
        }
    }
    func studioRequest(_ id: Int, _ action: String) async -> Bool {
        guard let d = await post("/api/studio/request/action", ["id": id, "action": action]) else { return false }
        return (try? JSONDecoder().decode(OkResp.self, from: d))?.ok ?? false
    }
    func studioStop(_ sessionId: String) async -> Bool {
        guard let d = await post("/api/studio/stop", ["sessionId": sessionId]) else { return false }
        return (try? JSONDecoder().decode(OkResp.self, from: d))?.ok ?? false
    }

    // Actions
    func reportProgress(_ id: String, time: Double, duration: Double, state: String) async {
        await post("/api/progress", ["id": id, "time": time, "duration": duration, "state": state])
    }
    func setWatched(_ id: String, _ w: Bool) async { await post("/api/item/watched", ["id": id, "watched": w]) }
    func setWatchlist(_ id: String, _ add: Bool) async { await post("/api/watchlist/set", ["id": id, "add": add]) }
    func setFavorite(_ id: String, _ add: Bool) async { await post("/api/favorite/set", ["id": id, "add": add]) }
    func clearProgress(_ id: String) async { await post("/api/progress/clear", ["id": id]) }
    func request(_ tmdb: Int, type: String) async { await post("/api/studio/request", ["id": tmdb, "type": type, "is4k": false]) }

    /// Which episodes of a series are missing from disk (owner only; Sonarr's view).
    func showGrid(_ tmdb: Int) async -> ShowGrid? { await get("/api/studio/show-grid?tmdb=\(tmdb)", ShowGrid.self) }
    /// Download a series' missing episodes: one episode, one season, or all (season nil).
    func getMissing(_ tmdb: Int, season: Int?, episode: Int? = nil) async -> GetMissingResp? {
        var body: [String: Any] = ["tmdb": tmdb]
        if let season { body["season"] = season }
        if let episode { body["episode"] = episode }
        guard let d = await post("/api/studio/show/get", body) else { return nil }
        return try? JSONDecoder().decode(GetMissingResp.self, from: d)
    }

    private func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? s }
    /// For free text inside a query (names, genres): also escapes & + = and the like.
    private func encQ(_ s: String) -> String {
        var ok = CharacterSet.alphanumerics
        ok.insert(charactersIn: "-._~")
        return s.addingPercentEncoding(withAllowedCharacters: ok) ?? s
    }
}
#endif
