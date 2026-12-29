#if os(iOS)
import AVFoundation
import CarPlay
import UIKit

// Marquee on the car's own screen (CarPlay).
//
// What the car shows is built from Apple's fixed set of screens: an app cannot draw its own.
// Within that, this is the richest layout they allow:
//   • Home and each library are walls of picture rows: wide backdrop cards, a row per Home row.
//   • A title opens its own page: poster, facts, the story, Play / Start Over, then the episodes.
//   • Continue Watching plays on a tap; every other card opens the title's page first.
// Apple shows the picture only in cars that support video and only while parked; on the move
// the same title carries on as sound.
//
// Nothing here can be run in the build check (CarPlay needs a real phone and a car, or a Mac).

// ─── The car's screen ────────────────────────────────────────────────────────
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate, CPSessionConfigurationDelegate, CPTabBarTemplateDelegate, CPInterfaceControllerDelegate {
    private var screen: CPInterfaceController?
    private var car: CPSessionConfiguration?
    private var videoHere = false
    private var scale: CGFloat = 2
    private var home: Wall?
    private var walls: [Wall] = []
    private var lastRefresh = Date.distantPast
    /// iOS 26.4 and later: the car itself brings up its player (or the playing screen) when a
    /// title is chosen, so this app must not push one as well.
    private var carPresents = false
    /// The title page on screen: its top section and what its Play button plays.
    private var openHeader: AnyObject?
    private var openTarget: CarItem?
    /// Every id that page can play (a film's own, or all of a series' episodes).
    private var openIds: Set<String> = []
    /// True while one open or play is still fetching: a second tap is dropped, not queued.
    private var busy = false
    /// Go up with each build of the screens / refresh of Continue Watching, so one that
    /// finishes late (after a newer one, or after the car was unplugged) is thrown away.
    private var buildNo = 0
    private var refreshNo = 0

    private enum Press { case play, pause, replay }

    /// One page of picture rows (Home, or a library), kept so its rows can be redrawn.
    private final class Wall {
        let template: CPListTemplate
        var items: [any CPListTemplateItem]
        var reload: Task<Void, Never>?
        /// Fetches the pictures of the rows below the first two. Run once, when the wall is
        /// first looked at, so a library nobody opens costs no data and no memory.
        var rest: (() -> Void)?
        init(template: CPListTemplate, items: [any CPListTemplateItem]) {
            self.template = template
            self.items = items
        }
    }

    /// Set when a row's pictures have all arrived.
    private final class Flag: @unchecked Sendable {
        var done = false
        var picture: UIImage?
    }

    // ---- showing screens ----
    // Every one of these hands CarPlay a completion block. Without one, a screen change the
    // car refuses (two at once, too many deep, the car just unplugged) is an exception, which
    // ends the app; with one it is only a "no".

    private func root(_ t: CPTemplate, on s: CPInterfaceController) {
        s.setRootTemplate(t, animated: false) { _, _ in }
    }

    private func push(_ t: CPTemplate) {
        screen?.pushTemplate(t, animated: true) { _, _ in }
    }

    private func say(_ words: String) {
        guard let screen, screen.presentedTemplate == nil else { return }
        let ok = CPAlertAction(title: "OK", style: .cancel) { [weak self] _ in
            self?.screen?.dismissTemplate(animated: true) { _, _ in }
        }
        screen.presentTemplate(CPAlertTemplate(titleVariants: [words], actions: [ok]), animated: true) { _, _ in }
    }

    /// Runs one open or play. While it is still fetching, further taps are dropped.
    private func once(_ work: @escaping () async -> Void, then done: @escaping () -> Void = {}) {
        guard !busy else { return done() }
        busy = true
        Task {
            await work()
            self.busy = false
            done()
        }
    }

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene, didConnect interfaceController: CPInterfaceController) {
        screen = interfaceController
        scale = max(1, min(interfaceController.carTraitCollection.displayScale, 3))
        car = CPSessionConfiguration(delegate: self)
        #if compiler(>=6.3)
        if #available(iOS 26.4, *) {
            videoHere = car?.supportsVideoPlayback ?? false
            carPresents = true
        }
        #endif
        interfaceController.delegate = self
        busy = false
        root(note("Marquee", line: "Loading your library…"), on: interfaceController)
        CarPlayer.shared.onChange = { [weak self] in
            // paused, stopped or finished: where it was left has changed
            if !CarPlayer.shared.isPlaying { self?.refreshContinue(force: true) }
            self?.syncOpenPage()
        }
        CarPlayer.shared.onFail = { [weak self] in self?.say("Marquee could not play this.") }
        Task { await build() }
    }

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene, didDisconnectInterfaceController interfaceController: CPInterfaceController) {
        screen = nil
        car = nil
        walls.forEach { $0.reload?.cancel() }
        walls = []
        home = nil
        openHeader = nil
        openTarget = nil
        openIds = []
        buildNo += 1
        refreshNo += 1
        busy = false
        CarPlayer.shared.onChange = nil
        CarPlayer.shared.onFail = nil
        CarAPI.shared.forgetPictures()
    }

    // ---- building the screens ----

    private var listCap: Int { max(12, min(CPListTemplate.maximumItemCount, 60)) }

    private func build() async {
        guard let screen else { return }
        buildNo += 1
        let mine = buildNo
        // true while this is still the newest build and the same car is still plugged in
        func current() -> Bool { mine == self.buildNo && self.screen === screen }
        let api = CarAPI.shared
        guard await api.connect() else {
            guard current() else { return }
            let t = note("Marquee", line: "Can't reach Marquee. Open it on your iPhone, check you're signed in, then tap here.") { [weak self] in
                Task { await self?.build() }
            }
            root(t, on: screen)
            return
        }
        async let homeLater = api.home()
        async let moviesLater = api.libraryHome("movies")
        async let showsLater = api.libraryHome("shows")
        async let kidsLater = api.libraryHome("kids")
        let (homeRows, movies, shows, kids) = await (homeLater, moviesLater, showsLater, kidsLater)
        guard current() else { return }
        if homeRows.isEmpty && movies.isEmpty && shows.isEmpty && kids.isEmpty {
            // signed in, but nothing came back (often: the phone was between Wi-Fi and mobile
            // data as the car connected)
            let t = note("Marquee", line: "Your library didn't load. Tap to try again.") { [weak self] in
                Task { await self?.build() }
            }
            root(t, on: screen)
            return
        }

        var tabs: [CPTemplate] = []
        if #available(iOS 26.0, *) {
            // Walls of picture rows, all made at the same time.
            async let homeWall = wall("Home", rows: homeRows, all: nil)
            async let movieWall = wall("Movies", rows: movies, all: "movies")
            async let showWall = wall("Shows", rows: shows, all: "shows")
            async let kidWall = wall("Kids", rows: kids, all: "kids")
            let made = await [(homeWall, "house.fill", homeRows.count), (movieWall, "film.fill", movies.count),
                              (showWall, "tv.fill", shows.count), (kidWall, "teddybear.fill", kids.count)]
            guard current() else { return }
            for (i, (w, symbol, count)) in made.enumerated() where i == 0 || count > 0 {
                w.template.tabTitle = w.template.title
                w.template.tabImage = UIImage(systemName: symbol) ?? UIImage(systemName: "star.fill")
                tabs.append(w.template)
            }
            walls = made.map { $0.0 }
            home = made[0].0
            lastRefresh = Date()
            home?.rest?()
            home?.rest = nil
        } else {
            // Before iOS 26 the car has no picture rows: plain lists.
            let resume = homeRows.first(where: { $0.id == "continue" })?.items ?? []
            let first = CPListTemplate(title: "Continue Watching", sections: [section(Array(resume.prefix(listCap)), straightToPlay: true)])
            first.emptyViewTitleVariants = ["Nothing in progress"]
            first.emptyViewSubtitleVariants = ["Titles you start will show up here."]
            first.tabTitle = "Continue"
            first.tabImage = UIImage(systemName: "play.circle.fill")
            tabs.append(first)
            let others = homeRows.filter { $0.id != "continue" }.prefix(min(listCap, 24))
            if !others.isEmpty {
                let rows: [CPListItem] = others.map { row in
                    let item = CPListItem(text: row.title, detailText: "\(row.items.count) titles")
                    item.accessoryType = .disclosureIndicator
                    item.handler = { [weak self] _, done in
                        self?.openList(row.title, items: row.items, straightToPlay: false)
                        done()
                    }
                    return item
                }
                let t = CPListTemplate(title: "Home", sections: [CPListSection(items: rows)])
                t.tabTitle = "Home"
                t.tabImage = UIImage(systemName: "house.fill")
                tabs.append(t)
            }
            for (name, symbol, kind) in [("Movies", "film.fill", "movies"), ("Shows", "tv.fill", "shows")] {
                let items = await api.library(kind, size: listCap)
                guard current() else { return }
                guard !items.isEmpty else { continue }
                let t = CPListTemplate(title: name, sections: [section(items, straightToPlay: false)])
                t.tabTitle = name
                t.tabImage = UIImage(systemName: symbol)
                tabs.append(t)
            }
        }

        let bar = CPTabBarTemplate(templates: Array(tabs.prefix(CPTabBarTemplate.maximumTabCount)))
        bar.delegate = self
        root(bar, on: screen)
    }

    /// A one-line screen: loading, or what to do when the phone app is signed out.
    private func note(_ title: String, line: String, tap: (() -> Void)? = nil) -> CPListTemplate {
        let item = CPListItem(text: line, detailText: nil)
        item.handler = { _, done in
            tap?()
            done()
        }
        return CPListTemplate(title: title, sections: [CPListSection(items: [item])])
    }

    // ---- walls of picture rows (iOS 26 and later) ----

    /// How large the car draws a wide card, in pixels.
    @available(iOS 26.0, *)
    private var cardPixels: CGSize {
        var s = CPListImageRowItemCardElement.maximumFullHeightImageSize
        if s.width < 40 || s.height < 40 { s = CGSize(width: 320, height: 180) }
        // A card is a few centimetres wide on a car screen: 480 pixels across is sharp there,
        // and a wall holds close to a hundred of them in memory.
        let k = min(scale, 480 / s.width)
        return CGSize(width: (s.width * k).rounded(), height: (s.height * k).rounded())
    }

    /// What a card shows until its picture arrives: Marquee's own dark violet, not a grey box.
    private static let blank: UIImage = {
        let size = CGSize(width: 320, height: 180)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let colors = [UIColor(red: 0.13, green: 0.10, blue: 0.22, alpha: 1).cgColor, UIColor(red: 0.05, green: 0.05, blue: 0.09, alpha: 1).cgColor] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            }
        }
    }()

    /// A dark version of a picture's own colour, for the band behind a card's words.
    private static func tint(of image: UIImage) -> UIColor? {
        guard let cg = image.cgImage else { return nil }
        var px = [UInt8](repeating: 0, count: 4)
        guard let ctx = CGContext(data: &px, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.interpolationQuality = .medium
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        let r = CGFloat(px[0]) / 255, g = CGFloat(px[1]) / 255, b = CGFloat(px[2]) / 255
        // keep the hue, hold it dark enough for white words to read on
        let top = max(r, g, b, 0.001)
        let k = min(0.42 / top, 1.0)
        return UIColor(red: r * k, green: g * k, blue: b * k, alpha: 1)
    }

    /// Home, or one library: a row of cards for each of its rows. `all` adds a last line that
    /// opens the whole library, newest first.
    @available(iOS 26.0, *)
    private func wall(_ title: String, rows: [CarRow], all kind: String?) async -> Wall {
        // Some cars show only the first 12 lines of any list, so a wall is at most 12 lines,
        // the "All" line included.
        let room = max(4, min(CPListTemplate.maximumItemCount, 12)) - (kind == nil ? 0 : 1)
        var items: [any CPListTemplateItem] = []
        var fills: [(CPListImageRowItem, [CPListImageRowItemCardElement], [CarItem])] = []
        for row in rows.prefix(room) {
            let (item, cards, shown) = shelf(row)
            items.append(item)
            fills.append((item, cards, shown))
        }
        if let kind, !rows.isEmpty {
            let more = CPListItem(text: "All \(title)", detailText: "Newest first")
            more.accessoryType = .disclosureIndicator
            more.setImage(UIImage(systemName: "square.grid.2x2.fill"))
            more.handler = { [weak self] _, done in
                guard let self else { return done() }
                self.once({
                    let found = await CarAPI.shared.library(kind, size: self.listCap)
                    if !found.isEmpty { self.openList("All \(title)", items: found, straightToPlay: false) }
                }, then: done)
            }
            items.append(more)
        }
        let t = CPListTemplate(title: title, sections: [CPListSection(items: items)])
        t.emptyViewTitleVariants = ["Nothing here yet"]
        let w = Wall(template: t, items: items)
        // The first rows arrive with their pictures (a short wait); the rest fill in after.
        let size = cardPixels
        let early = Array(fills.prefix(2)), late = Array(fills.dropFirst(2))
        // A row whose pictures come in after the short wait is redrawn when they do.
        let after: () -> Void = { [weak self, weak w] in
            if let self, let w { self.redraw(w) }
        }
        let jobs = early.map { f in Task { await self.fill(f.0, f.1, f.2, size: size, limit: 3, late: after) } }
        for j in jobs { await j.value }
        w.rest = { [weak self, weak w] in
            Task {
                for (n, f) in late.enumerated() {
                    guard let self, let w, self.screen != nil else { return }
                    await self.fill(f.0, f.1, f.2, size: size, limit: nil, late: nil)
                    // one redraw for every three rows, and one at the end
                    if n % 3 == 2 || n == late.count - 1 { self.redraw(w) }
                }
            }
        }
        return w
    }

    /// One Home row as a row of wide cards. Tapping a card plays (Continue Watching) or opens
    /// the title's page; tapping the row's name opens the whole row as a list.
    @available(iOS 26.0, *)
    private func shelf(_ row: CarRow) -> (CPListImageRowItem, [CPListImageRowItemCardElement], [CarItem]) {
        let resuming = row.id == "continue"
        let most = max(3, min(Int(CPMaximumNumberOfGridImages), 8))
        let shown = Array(row.items.prefix(most))
        let cards: [CPListImageRowItemCardElement] = shown.map { it in
            let sub = it.detail.isEmpty ? nil : it.detail
            #if compiler(>=6.3)
            if #available(iOS 26.4, *), resuming {
                // Continue Watching: the card type that draws how far in a title is.
                let card = CPListImageRowItemCardElement(thumbnail: CPThumbnailImage(image: CarPlaySceneDelegate.blank), title: it.title, subtitle: sub, tintColor: nil)
                markPlayable(card, it)
                return card
            }
            #endif
            // Everywhere else: the picture fills the card, the name sits over its lower edge.
            return CPListImageRowItemCardElement(image: CarPlaySceneDelegate.blank, showsImageFullHeight: true, title: it.title, subtitle: sub, tintColor: nil)
        }
        let item = CPListImageRowItem(text: row.title, cardElements: cards, allowsMultipleLines: false)
        item.userInfo = row.id
        item.listImageRowHandler = { [weak self] _, index, done in
            guard let self, index >= 0, index < shown.count else { return done() }
            let it = shown[index]
            self.once({
                if resuming { await self.play(it) } else { await self.openTitle(it) }
            }, then: done)
        }
        item.handler = { [weak self] _, done in
            self?.openList(row.title, items: row.items, straightToPlay: resuming)
            done()
        }
        return (item, cards, shown)
    }

    /// Fetches a row's pictures (all at once) and puts them on its cards. `limit` is how many
    /// seconds to wait at most; pictures that arrive later are still used.
    @available(iOS 26.0, *)
    private func fill(_ item: CPListImageRowItem, _ cards: [CPListImageRowItemCardElement], _ shown: [CarItem], size: CGSize, limit: Double?, late: (() -> Void)?) async {
        let flag = Flag()
        let started = Date()
        let work = Task {
            await withTaskGroup(of: (Int, UIImage?).self) { group in
                for (i, it) in shown.enumerated() {
                    group.addTask {
                        // the wide picture; the poster if there is none or it will not load
                        if let wide = await CarAPI.shared.picture(it.art, fit: size) { return (i, wide) }
                        return (i, await CarAPI.shared.picture(it.poster, fit: size))
                    }
                }
                for await (i, pic) in group {
                    guard let pic, i < cards.count else { continue }
                    var placed = false
                    #if compiler(>=6.3)
                    if #available(iOS 26.4, *), cards[i].thumbnail != nil {
                        cards[i].thumbnail = CPThumbnailImage(image: pic)
                        placed = true
                    }
                    #endif
                    if !placed { cards[i].image = pic }
                    cards[i].tintColor = CarPlaySceneDelegate.tint(of: pic)
                }
            }
            item.elements = cards
            flag.done = true
            if let limit, Date().timeIntervalSince(started) > limit { late?() }
        }
        guard let limit else {
            await work.value
            return
        }
        let until = Date().addingTimeInterval(limit)
        while !flag.done && Date() < until {
            try? await Task.sleep(nanoseconds: 80_000_000)
        }
        item.elements = cards
    }

    /// Redraws a wall, shortly after the last change, so a burst of pictures costs one redraw.
    private func redraw(_ w: Wall) {
        w.reload?.cancel()
        w.reload = Task { [weak w] in
            try? await Task.sleep(nanoseconds: 450_000_000)
            guard let w, !Task.isCancelled else { return }
            w.template.updateSections([CPListSection(items: w.items)])
        }
    }

    // ---- lists ----

    private func section(_ items: [CarItem], straightToPlay: Bool) -> CPListSection {
        CPListSection(items: items.map { line($0, straightToPlay: straightToPlay) })
    }

    /// One title in a plain list. An episode plays; a film or a series opens its page, except
    /// in Continue Watching, where it plays from where it was left.
    private func line(_ it: CarItem, straightToPlay: Bool) -> CPListItem {
        let item = CPListItem(text: it.title, detailText: it.detail.isEmpty ? nil : it.detail)
        let plays = straightToPlay || it.kind == "episode"
        if !plays { item.accessoryType = .disclosureIndicator }
        if it.inProgress { item.playbackProgress = it.progress / 100 }
        if plays { markPlayable(item, it) }
        item.handler = { [weak self] _, done in
            guard let self else { return done() }
            self.once({
                if plays { await self.play(it) } else { await self.openTitle(it) }
            }, then: done)
        }
        let fit = CPListItem.maximumImageSize
        let px = CGSize(width: max(fit.width, 44) * scale, height: max(fit.height, 44) * scale)
        Task {
            if let pic = await CarAPI.shared.picture(it.poster, fit: px) { item.setImage(pic) }
        }
        return item
    }

    /// Tells the car this is something to watch, where it was left and how long it is, so it
    /// can show progress and bring up its own player with the picture. "Video" means: the
    /// picture where the car allows it, otherwise the usual playing screen.
    private func markPlayable(_ item: AnyObject, _ it: CarItem, from start: Double? = nil, press: Press = .play) {
        #if compiler(>=6.3)
        if #available(iOS 26.4, *) {
            guard let target = item as? any CPPlayableItem else { return }
            let elapsed = start ?? (it.inProgress ? it.seconds * it.progress / 100 : 0)
            target.playbackConfiguration = CPPlaybackConfiguration(
                preferredPresentation: .video,
                playbackAction: press == .pause ? .pause : press == .replay ? .replay : .play,
                elapsedTime: CMTime(seconds: max(elapsed, 0), preferredTimescale: 600),
                duration: CMTime(seconds: max(it.seconds, 0), preferredTimescale: 600))
        }
        #endif
    }

    private func openList(_ title: String, items: [CarItem], straightToPlay: Bool) {
        let t = CPListTemplate(title: title, sections: [section(Array(items.prefix(listCap)), straightToPlay: straightToPlay)])
        push(t)
    }

    // ---- a title's own page ----

    private func seasonsIfSeries(_ it: CarItem) async -> [(season: Int, items: [CarItem])] {
        it.isShow ? await CarAPI.shared.seasons(it.id) : []
    }

    /// A film or a series: poster, facts and story at the top with Play, then (for a series)
    /// its episodes.
    private func openTitle(_ it: CarItem) async {
        guard let screen else { return }
        let api = CarAPI.shared
        async let factsLater = api.details(it.id)
        async let seasonsLater = seasonsIfSeries(it)
        let (facts, seasons) = await (factsLater, seasonsLater)
        guard self.screen === screen else { return }       // the car was unplugged meanwhile
        let d = facts ?? CarAPI.Details()
        let name = d.title.isEmpty ? it.title : d.title

        var sections: [CPListSection] = []
        var upNext: CarItem?
        if it.isShow {
            guard !seasons.isEmpty else {
                await self.play(it)
                return
            }
            let regular = seasons.filter { $0.season > 0 }.flatMap { $0.items }
            upNext = CarPlayer.upNext(regular.isEmpty ? seasons.flatMap { $0.items } : regular)
            let cap = max(12, min(CPListTemplate.maximumItemCount, 200)) - 2
            let total = seasons.reduce(0) { $0 + $1.items.count }
            if total <= cap && seasons.count < min(CPListTemplate.maximumSectionCount, 9) {
                // few enough to show every episode on the page, a heading per season
                for s in seasons {
                    let head = seasons.count == 1 ? "Episodes" : (s.season == 0 ? "Specials" : "Season \(s.season)")
                    sections.append(CPListSection(items: s.items.map { line($0, straightToPlay: true) }, header: head, sectionIndexTitle: nil))
                }
            } else {
                let rows: [CPListItem] = seasons.map { s in
                    let head = s.season == 0 ? "Specials" : "Season \(s.season)"
                    let seen = s.items.filter { $0.watched || $0.progress >= 95 }.count
                    let item = CPListItem(text: head, detailText: seen > 0 ? "\(s.items.count) episodes · \(seen) watched" : "\(s.items.count) episodes")
                    item.accessoryType = .disclosureIndicator
                    item.handler = { [weak self] _, done in
                        guard let self else { return done() }
                        let t = CPListTemplate(title: "\(name) · \(head)", sections: [self.section(Array(s.items.prefix(cap)), straightToPlay: true)])
                        self.push(t)
                        done()
                    }
                    return item
                }
                sections.append(CPListSection(items: rows, header: "Seasons", sectionIndexTitle: nil))
            }
        }

        // The line of facts under the name, and what Play will do.
        var bits: [String] = []
        if !d.year.isEmpty { bits.append(d.year) }
        if !d.rated.isEmpty { bits.append(d.rated) }
        if !it.isShow, d.seconds > 60 { bits.append(CarPlaySceneDelegate.minutes(d.seconds)) }
        let regularSeasons = seasons.filter { $0.season > 0 }.count
        if it.isShow, regularSeasons > 0 { bits.append(regularSeasons == 1 ? "1 season" : "\(regularSeasons) seasons") }
        if d.rating > 0 { bits.append(String(format: "★ %.1f", d.rating)) }
        if let g = d.genres.first { bits.append(g) }
        let target = upNext ?? it
        // everything this page can play: pressing Play while one of them is playing pauses it,
        // it does not start the page's first choice over
        let ids: Set<String> = it.isShow ? Set(seasons.flatMap { $0.items.map { $0.id } }) : [it.id]
        let inProgress = target.inProgress || (!it.isShow && d.progress > 1 && d.progress < 95)
        var playWord = inProgress ? "Resume" : "Play"
        if it.isShow, let up = upNext {
            let tag = CarPlaySceneDelegate.episodeTag(up, in: seasons)
            if !tag.isEmpty { playWord += " " + tag }
        }

        // The same actions as plain lines too: they are the whole page before iOS 26.4, and a
        // second way in when the top of the page is scrolled away.
        let playLine = CPListItem(text: playWord, detailText: upNext.map { $0.title } ?? (d.tagline.isEmpty ? nil : d.tagline))
        playLine.setImage(UIImage(systemName: "play.fill"))
        markPlayable(playLine, target)
        playLine.handler = { [weak self] _, done in
            guard let self else { return done() }
            self.once({ await self.play(target) }, then: done)
        }
        var actions: [CPListItem] = [playLine]
        if inProgress {
            let again = CPListItem(text: "Start Over", detailText: nil)
            again.setImage(UIImage(systemName: "arrow.counterclockwise"))
            markPlayable(again, target, from: 0, press: .replay)
            again.handler = { [weak self] _, done in
                guard let self else { return done() }
                self.once({ await self.play(target, from: 0) }, then: done)
            }
            actions.append(again)
        }
        sections.insert(CPListSection(items: actions), at: 0)

        var page: CPListTemplate?
        #if compiler(>=6.3)
        if #available(iOS 26.4, *) {
            // The poster: waited for briefly, so the page does not hang on a slow connection. If
            // it comes later it is put in then.
            let side = min(360 * scale, 600)
            let box = Flag()
            let fetch = Task {
                box.picture = await api.picture(d.poster ?? it.poster, fit: CGSize(width: side, height: side * 1.5))
                box.done = true
            }
            let until = Date().addingTimeInterval(1.5)
            while !box.done && Date() < until {
                try? await Task.sleep(nanoseconds: 60_000_000)
            }
            guard self.screen === screen else { return }
            let poster = box.picture
            // One button. The car turns it into its own play/pause control (see markPlayable)
            // and calls this when it is pressed.
            let play = CPButton(image: UIImage(systemName: "play.fill") ?? CarPlaySceneDelegate.blank) { [weak self] _ in
                guard let self else { return }
                let now = CarPlayer.shared.playingId
                if !now.isEmpty, ids.contains(now) {
                    CarPlayer.shared.toggle()
                } else {
                    self.once({ await self.play(target) })
                }
            }
            play.title = playWord
            let buttons: [CPButton] = [play]
            let header = CPListTemplateDetailsHeader(
                thumbnail: CPThumbnailImage(image: poster ?? CarPlaySceneDelegate.blank),
                title: name,
                subtitle: bits.isEmpty ? nil : bits.joined(separator: " · "),
                bodyVariants: CarPlaySceneDelegate.story(d.summary.isEmpty ? d.tagline : d.summary),
                actionButtons: Array(buttons.prefix(max(1, CPListTemplateDetailsHeader.maximumActionButtonCount))))
            header.wantsAdaptiveBackgroundStyle = true        // the page takes its colour from the poster
            markPlayable(header, target)
            openHeader = header
            openTarget = target
            openIds = ids
            if !box.done {
                Task { [weak header] in
                    await fetch.value
                    if let late = box.picture, let header { header.thumbnail = CPThumbnailImage(image: late) }
                }
            }
            page = CPListTemplate(title: name, listHeader: header, sections: sections, assistantCellConfiguration: nil)
        }
        #endif
        push(page ?? CPListTemplate(title: name, sections: sections))
    }

    private static func minutes(_ seconds: Double) -> String {
        let m = Int((min(max(seconds, 0), 6_000_000) / 60).rounded())
        return m >= 60 ? "\(m / 60) hr \(m % 60) min" : "\(max(m, 1)) min"
    }

    /// "S2 · E5" for an episode, found by where it sits in the series.
    private static func episodeTag(_ ep: CarItem, in seasons: [(season: Int, items: [CarItem])]) -> String {
        for s in seasons {
            if let i = s.items.firstIndex(where: { $0.id == ep.id }) {
                let n = Int(ep.title.prefix(while: { $0.isNumber })) ?? (i + 1)
                return s.season > 0 ? "S\(s.season) · E\(n)" : "Special \(n)"
            }
        }
        return ""
    }

    /// The story in three lengths; the car picks the longest that fits its screen.
    private static func story(_ text: String) -> [NSAttributedString] {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return [] }
        func cut(_ n: Int) -> String {
            guard t.count > n else { return t }
            let head = t.prefix(n)
            if let stop = head.lastIndex(where: { ".!?".contains($0) }), head.distance(from: head.startIndex, to: stop) > n / 2 {
                return String(head[...stop])
            }
            return head.split(separator: " ").dropLast().joined(separator: " ") + "…"
        }
        var seen = Set<String>()
        return [cut(420), cut(240), cut(120)].filter { seen.insert($0).inserted }.map { NSAttributedString(string: $0) }
    }

    // ---- playing ----

    private func play(_ it: CarItem, from start: Double? = nil) async {
        let ok: Bool
        if let start, !it.isShow {
            ok = await CarPlayer.shared.play(id: it.id, title: it.title, poster: it.poster, at: start)
        } else {
            ok = await CarPlayer.shared.play(it)
        }
        guard ok else {
            say("Marquee could not play this.")
            return
        }
        // iOS 26.4 and later: the car brings up its own full-screen player where it has video
        // (parked), and its playing screen where it has not. Before that, show the playing
        // screen from here.
        if !carPresents, let screen, !(screen.topTemplate is CPNowPlayingTemplate) {
            screen.pushTemplate(CPNowPlayingTemplate.shared, animated: true) { _, _ in }
        }
    }

    /// Keeps the open title page's play/pause control in step with what is playing.
    private func syncOpenPage() {
        guard let header = openHeader, let target = openTarget else { return }
        let now = CarPlayer.shared.playingId
        let mine = !now.isEmpty && openIds.contains(now)
        markPlayable(header, target, from: mine ? CarPlayer.shared.now : nil, press: mine && CarPlayer.shared.isPlaying ? .pause : .play)
    }

    // ---- keeping Continue Watching current ----

    func tabBarTemplate(_ tabBarTemplate: CPTabBarTemplate, didSelect selectedTemplate: CPTemplate) {
        if selectedTemplate === home?.template { refreshContinue(force: true) }
        if let w = walls.first(where: { $0.template === selectedTemplate }), let rest = w.rest {
            w.rest = nil
            rest()
        }
    }

    /// Redraws the first row of Home (Continue Watching) from the server: after something was
    /// played, and when Home is opened again.
    private func refreshContinue(force: Bool) {
        guard let w = home, force || Date().timeIntervalSince(lastRefresh) > 60 else { return }
        guard #available(iOS 26.0, *) else { return }
        lastRefresh = Date()
        refreshNo += 1
        let mine = refreshNo
        Task { [weak self, weak w] in
            // a moment first, so the server has heard where playback stopped
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            let rows = await CarAPI.shared.home()
            // nothing back at all means the server was not reached: leave the row as it is
            guard let self, let w, self.screen != nil, mine == self.refreshNo, !rows.isEmpty else { return }
            let at = w.items.firstIndex(where: { (($0 as? CPListImageRowItem)?.userInfo as? String) == "continue" })
            guard let row = rows.first(where: { $0.id == "continue" }) else {
                // everything in progress has been finished: the row goes
                if let at {
                    w.items.remove(at: at)
                    self.redraw(w)
                }
                return
            }
            let (item, cards, shown) = self.shelf(row)
            await self.fill(item, cards, shown, size: self.cardPixels, limit: 4, late: { [weak self, weak w] in
                if let self, let w { self.redraw(w) }
            })
            guard mine == self.refreshNo, self.screen != nil else { return }
            // looked up again: the wall may have changed while the pictures were fetched
            let place = w.items.firstIndex(where: { (($0 as? CPListImageRowItem)?.userInfo as? String) == "continue" })
            if let place { w.items[place] = item } else { w.items.insert(item, at: 0) }
            self.redraw(w)
        }
    }

    /// The first screen came back into view (the player was closed, or Back was pressed).
    func templateDidAppear(_ aTemplate: CPTemplate, animated: Bool) {
        guard aTemplate is CPTabBarTemplate || aTemplate === home?.template else { return }
        refreshContinue(force: false)
    }
}
#endif
