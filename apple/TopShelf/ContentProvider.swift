import Foundation
import TVServices

// Marquee's Top Shelf: what the Apple TV home screen shows above the app row while Marquee is
// highlighted there. It asks the viewer's own server for a short list (what they are in the
// middle of, then what is new) and shows each as a full-width backdrop with Play and More Info.
//
// The server decides what is in the list and applies the profile's library and rating limits,
// so this file only draws what it is given.

private struct ShelfFeed: Decodable {
    struct Entry: Decodable {
        let id: String
        let open: String?
        let context: String?
        let title: String?
        let sub: String?
        let summary: String?
        let genre: String?
        let year: Int?
        let rating: String?
        let seconds: Int?
        let poster: String?
        let art: String?
        let shelf: String?          // the backdrop with the title's logo already on it
    }
    let style: String?
    let items: [Entry]
}

final class ContentProvider: TVTopShelfContentProvider {

    override init() {
        super.init()
        NSLog("MarqueeTopShelf: helper started")
    }

    override func loadTopShelfContent(completionHandler: @escaping (TVTopShelfContent?) -> Void) {
        Task {
            let content = await ContentProvider.build()
            completionHandler(content)
        }
    }

    private static func build() async -> TVTopShelfContent? {
        NSLog("MarqueeTopShelf: asked for content")
        guard let (feed, origin) = await fetch(), !feed.items.isEmpty else {
            NSLog("MarqueeTopShelf: nothing to show")
            return nil
        }
        NSLog("MarqueeTopShelf: showing %d titles (%@)", feed.items.count, feed.style ?? "carousel")
        if feed.style == "rows" { return rows(feed, origin) }
        return TVTopShelfCarouselContent(style: .details, items: feed.items.map { carousel($0, origin) })
    }

    // ── Loading ─────────────────────────────────────────────────────────────
    private static func fetch() async -> (ShelfFeed, String)? {
        #if targetEnvironment(simulator)
        // The build check has no server: it leaves a sample list where the simulator can read it.
        if let d = FileManager.default.contents(atPath: "/tmp/marquee-topshelf-demo.json"),
           let f = try? JSONDecoder().decode(ShelfFeed.self, from: d) {
            return (f, "https://demo.invalid")
        }
        #endif
        guard let link = ShelfLink.load() else {
            NSLog("MarqueeTopShelf: the app has not shared a server yet")
            return nil
        }
        guard
              let t = link.token.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
              let url = URL(string: link.origin + "/api/topshelf?t=" + t) else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 12
        req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let f = try? JSONDecoder().decode(ShelfFeed.self, from: data) else {
            NSLog("MarqueeTopShelf: the server did not answer with a list")
            return nil
        }
        return (f, link.origin)
    }

    private static func image(_ path: String?, _ origin: String) -> URL? {
        guard let p = path, !p.isEmpty else { return nil }
        if p.hasPrefix("http") { return URL(string: p) }
        return URL(string: origin + (p.hasPrefix("/") ? p : "/" + p))
    }

    private static func action(_ verb: String, _ id: String) -> TVTopShelfAction? {
        guard let safe = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
              let u = URL(string: "marquee://\(verb)/\(safe)") else { return nil }
        return TVTopShelfAction(url: u)
    }

    private static func line(_ e: ShelfFeed.Entry) -> String {
        var s = e.context ?? ""
        if let sub = e.sub, !sub.isEmpty { s += s.isEmpty ? sub : " · " + sub }
        return s
    }

    // ── The full-width look: one title at a time, with its details ──────────
    private static func carousel(_ e: ShelfFeed.Entry, _ origin: String) -> TVTopShelfCarouselItem {
        let item = TVTopShelfCarouselItem(identifier: e.id)
        item.title = e.title
        item.contextTitle = line(e)
        if let s = e.summary, !s.isEmpty { item.summary = s }
        if let g = e.genre, !g.isEmpty { item.genre = g }
        if let secs = e.seconds, secs > 0 { item.duration = TimeInterval(secs) }
        if let y = e.year, y > 1800 {
            item.creationDate = Calendar(identifier: .gregorian).date(from: DateComponents(year: y, month: 7, day: 1))
        }
        if let r = e.rating, !r.isEmpty {
            item.namedAttributes = [TVTopShelfNamedAttribute(name: "Rated", values: [r])]
        }
        // tvOS prints no title on this look, so the picture carries it
        if let u = image(e.shelf ?? e.art, origin) {
            item.setImageURL(u, for: .screenScale1x)
            item.setImageURL(u, for: .screenScale2x)
        }
        item.playAction = action("play", e.id)
        item.displayAction = action("title", e.open ?? e.id)
        return item
    }

    // ── The other look: rows of posters ─────────────────────────────────────
    private static func rows(_ feed: ShelfFeed, _ origin: String) -> TVTopShelfContent {
        var order: [String] = []
        var groups: [String: [TVTopShelfSectionedItem]] = [:]
        for e in feed.items {
            let item = TVTopShelfSectionedItem(identifier: e.id)
            item.title = e.title
            item.imageShape = .poster
            if let u = image(e.poster, origin) {
                item.setImageURL(u, for: .screenScale1x)
                item.setImageURL(u, for: .screenScale2x)
            }
            item.playAction = action("play", e.id)
            item.displayAction = action("title", e.open ?? e.id)
            let key = e.context ?? "Marquee"
            if groups[key] == nil { order.append(key) }
            groups[key, default: []].append(item)
        }
        let sections = order.map { name -> TVTopShelfItemCollection<TVTopShelfSectionedItem> in
            let c = TVTopShelfItemCollection(items: groups[name] ?? [])
            c.title = name
            return c
        }
        return TVTopShelfSectionedContent(sections: sections)
    }
}
