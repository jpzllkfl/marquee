import XCTest

// Drives the Apple TV app with the remote's own buttons, in the simulator, against canned data.
// Screenshots can show a layout; only this can show that pressing things does what it should.
// Each check writes PASS or FAIL to report.txt (next to the screenshots) instead of stopping at
// the first failure, so one run reports on everything.
final class RemoteTests: XCTestCase {
    private var app: XCUIApplication!
    private let remote = XCUIRemote.shared
    private static var counter = 0
    private var outDir: String { ProcessInfo.processInfo.environment["SHOT_DIR"] ?? NSTemporaryDirectory() }
    private var demoDir: String { ProcessInfo.processInfo.environment["MARQUEE_DEMO_DIR"] ?? "" }

    override func setUp() {
        continueAfterFailure = true
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
    }

    // ── Helpers ─────────────────────────────────────────────────────────────
    private func launch(_ scene: String, wait: Double = 7, links: String = "", live: Bool = false) {
        app = XCUIApplication()
        app.launchEnvironment = ["MARQUEE_DEMO_DIR": live ? (demoDir as NSString).deletingLastPathComponent + "/live" : demoDir, "MARQUEE_SCENE": scene, "MARQUEE_LINK": links]
        app.launch()
        log("")
        log("=== \(name.replacingOccurrences(of: "-[RemoteTests ", with: "").replacingOccurrences(of: "]", with: ""))  (scene \(scene))")
        pause(wait)
    }

    private func pause(_ s: Double) { Thread.sleep(forTimeInterval: s) }

    private func press(_ b: XCUIRemote.Button, _ n: Int = 1, gap: Double = 0.7) {
        for _ in 0..<n { remote.press(b); pause(gap) }
    }

    private func log(_ line: String) {
        let path = outDir + "/report.txt"
        let data = (line + "\n").data(using: .utf8)!
        if let h = FileHandle(forWritingAtPath: path) { h.seekToEndOfFile(); h.write(data); h.closeFile() }
        else { FileManager.default.createFile(atPath: path, contents: data) }
        print("REPORT " + line)
    }

    private func shot(_ label: String) {
        RemoteTests.counter += 1
        let file = String(format: "%@/ui%02d-%@.png", outDir, RemoteTests.counter, label)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: file))
    }

    /// What the remote is on: its spoken label and where it sits on the 1920×1080 screen.
    private func focused() -> String {
        let el = app.descendants(matching: .any).matching(NSPredicate(format: "hasFocus == true")).firstMatch
        guard el.exists else { return "(nothing)" }
        let f = el.frame
        let label = el.label.isEmpty ? (el.identifier.isEmpty ? "(unnamed)" : "#" + el.identifier) : el.label
        return "\(label) @\(Int(f.minX)),\(Int(f.minY)) \(Int(f.width))x\(Int(f.height))"
    }

    @discardableResult
    private func check(_ what: String, _ ok: Bool, _ detail: String = "") -> Bool {
        log((ok ? "PASS  " : "FAIL  ") + what + (detail.isEmpty ? "" : "   [" + detail + "]"))
        return ok
    }

    private func expectFocus(_ what: String, contains needle: String) {
        let f = focused()
        check(what, f.lowercased().contains(needle.lowercased()), "focus: " + f)
    }

    private func note(_ what: String) { log("      " + what + ": " + focused()) }

    // The player publishes its state for this test: "state=playing time=12 …"
    private func player() -> [String: String] {
        let el = app.staticTexts["player-state"]
        guard el.exists else { return [:] }
        var out: [String: String] = [:]
        for pair in el.label.split(separator: " ") {
            let kv = pair.split(separator: "=", maxSplits: 1)
            if kv.count == 2 { out[String(kv[0])] = String(kv[1]) }
        }
        return out
    }
    private func ptime() -> Int { Int(player()["time"] ?? "") ?? -1 }

    // The trailer player publishes its state the same way.
    private func trailer() -> [String: String] {
        let el = app.staticTexts["trailer-state"]
        guard el.exists else { return [:] }
        var out: [String: String] = [:]
        for pair in el.label.split(separator: " ") {
            let kv = pair.split(separator: "=", maxSplits: 1)
            if kv.count == 2 { out[String(kv[0])] = String(kv[1]) }
        }
        return out
    }
    private func ttime() -> Int { Int(trailer()["time"] ?? "") ?? -1 }

    private func waitPlayer(_ what: String, timeout: Double = 45, _ cond: ([String: String]) -> Bool) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        var last: [String: String] = [:]
        while Date() < end {
            last = player()
            if cond(last) { return true }
            pause(0.5)
        }
        log("      (timed out waiting for \(what); last state \(last))")
        return false
    }

    // ── Home ────────────────────────────────────────────────────────────────
    func test01_HomeFocusTravel() {
        launch("home")
        shot("home-start")
        note("on launch")
        check("Home starts with the remote on a hero button", app.buttons.matching(NSPredicate(format: "hasFocus == true")).count > 0, focused())
        let first = focused()
        press(.down)
        let row1 = focused()
        check("Down goes into the first row", row1 != first && !row1.contains("(nothing)"), row1)
        shot("home-row1")
        press(.right, 2)
        check("Right moves along the row", focused() != row1, focused())
        press(.down)
        note("second row")
        press(.down)
        note("third row")
        shot("home-row3")
        press(.menu)
        pause(1.2)
        check("Back from the rows returns to the top of Home", focused() == first, focused())
        shot("home-back-to-top")
        press(.up)
        note("top bar")
        let bar = focused()
        check("Up from the hero reaches the top bar", bar.contains("Home") || bar.contains("Movies") || bar.contains("My List") || bar.contains("Shows") || bar.contains("Universes"), bar)
        shot("home-topbar")
        // walk the bar to Movies and open it
        for _ in 0..<8 where !focused().hasPrefix("Movies") { press(focused().hasPrefix("Home") ? .right : .left) }
        expectFocus("The top bar can be walked to Movies", contains: "Movies")
        press(.select)
        pause(4)
        shot("movies-featured")
        note("after choosing Movies")
        press(.down)
        pause(1)
        expectFocus("Down from the top bar lands on the hero's first button", contains: "Play")
        shot("movies-down")
    }

    // ── Library wall ────────────────────────────────────────────────────────
    func test02_LibraryWall() {
        launch("library:movies")
        expectFocus("A library opens on its hero", contains: "Play")
        for _ in 0..<4 where !focused().hasPrefix("Show") { press(.right) }
        expectFocus("Right along the hero reaches the Show dropdown", contains: "Show, Featured")
        press(.select)
        pause(1.5)
        press(.down)
        expectFocus("The Show list offers All titles", contains: "All titles")
        press(.select)
        pause(3.5)
        shot("library-switched-to-wall")
        expectFocus("Choosing it turns the page into the wall, still on Show", contains: "Show, All titles")
        press(.up)
        let bar = focused()
        check("Up from the dropdowns reaches the top bar, on the current tab", bar.hasPrefix("Movies"), bar)
        app.terminate()

        launch("wall:movies")
        shot("wall-start")
        expectFocus("The wall starts on the Show dropdown", contains: "Show")
        press(.right)
        expectFocus("Right reaches Genre", contains: "Genre")
        press(.select)
        pause(1.5)
        shot("wall-genre-panel")
        expectFocus("Select opens the Genre list on the current choice", contains: "All genres")
        press(.down, 2)
        note("two down in the list")
        press(.menu)
        pause(1.2)
        expectFocus("Back closes the list and returns to Genre", contains: "Genre")
        press(.right)
        expectFocus("Right reaches Sort", contains: "Sort")
        press(.down)
        let p1 = focused()
        check("Down goes into the wall", !p1.contains("Sort") && !p1.contains("(nothing)"), p1)
        press(.right, 3)
        let p2 = focused()
        check("Right moves across the wall", p2 != p1, p2)
        press(.down, 2)
        note("two rows down")
        shot("wall-deep")
        press(.up, 3)
        let top = focused()
        check("Up from the wall returns to the dropdowns", top.contains("Show") || top.contains("Genre") || top.contains("Sort"), top)
        shot("wall-back-at-dropdowns")
    }

    // ── Universes and a universe ────────────────────────────────────────────
    func test03_Universe() {
        launch("universes")
        shot("universes-start")
        note("on launch")
        press(.down)
        note("down")
        press(.right)
        note("right")
        shot("universes-card")
        press(.select)
        pause(5)
        shot("universe-opened")
        note("after opening a universe")
        app.terminate()

        launch("universe:arrowverse", wait: 8)
        expectFocus("A universe starts on its Play button", contains: "Continue")
        press(.right)
        expectFocus("Right reaches Shuffle", contains: "Shuffle")
        press(.left)
        press(.down)
        let r1 = focused()
        check("Down goes into the timeline", !r1.contains("Continue") && !r1.contains("(nothing)"), r1)
        shot("universe-row1")
        press(.down)
        note("next row")
        press(.down)
        note("next row")
        shot("universe-row3")
        press(.right, 2)
        note("two right")
        press(.up, 3)
        note("back up")
        press(.up)
        note("up again")
        shot("universe-top")
        // the Back chip, then the remote's own Back
        for _ in 0..<3 where !focused().hasPrefix("Universes") { press(.up) }
        expectFocus("Up from the buttons reaches the Back chip", contains: "Universes @")
        guard focused().hasPrefix("Universes") else { return }
        press(.select)
        pause(2.5)
        shot("universe-back")
        check("The Back chip returns to the Universes wall", app.staticTexts["12 universes"].exists, focused())
    }

    // ── Title pages ─────────────────────────────────────────────────────────
    func test04_TitlePages() {
        launch("title:movie1")
        expectFocus("A film page starts on Play", contains: "Play")
        press(.right)
        note("right of Play")
        press(.right)
        note("right again")
        for _ in 0..<3 where !focused().hasPrefix("More") { press(.right) }
        expectFocus("Right reaches More", contains: "More")
        press(.select)
        pause(1.5)
        shot("title-more")
        note("More menu")
        press(.menu)
        pause(1.2)
        expectFocus("Back closes the More menu and returns to More", contains: "More")
        press(.up)
        expectFocus("Up from the buttons reaches the Back chip", contains: "Home @")
        shot("title-up")
        press(.down)
        let btn = focused()
        check("Down returns to the buttons", btn.hasPrefix("Play") || btn.hasPrefix("More") || btn.hasPrefix("My List") || btn.hasPrefix("Trailer"), btn)
        press(.down)
        note("down (cast)")
        for _ in 0..<6 { press(.left, 1, gap: 0.4) }
        shot("title-cast")
        press(.select)
        pause(5)
        shot("title-person")
        check("A cast member opens their page", app.staticTexts["In Your Library"].exists, focused())
        let pf = focused()
        check("…with the remote on their first title", !pf.hasPrefix("Home") && !pf.hasPrefix("Back") && !pf.contains("(nothing)"), pf)
        press(.menu)
        pause(2)
        check("Back returns to the film", app.staticTexts["Cast"].exists, focused())
        app.terminate()

        launch("title:show1")
        expectFocus("A series page starts on Play", contains: "Play")
        press(.down)
        note("down from Play")
        press(.down)
        let ep = focused()
        note("down again (episodes)")
        press(.right, 2)
        check("Right moves along the episodes", focused() != ep, focused())
        shot("series-episodes")
        press(.up)
        expectFocus("Up from any episode reaches the Season dropdown", contains: "Season")
        press(.up)
        let b = focused()
        check("Up again returns to the buttons", b.hasPrefix("Play") || b.contains("My List") || b.hasPrefix("More") || b.hasPrefix("Trailer"), b)
    }

    // ── The player ──────────────────────────────────────────────────────────
    func test05_PlayerControls() {
        launch("playertest:ep7", wait: 3)
        guard check("The player starts playing", waitPlayer("playback") { $0["ready"] == "1" && $0["state"] == "playing" && (Int($0["time"] ?? "") ?? 0) >= 1 }, "\(player())") else {
            shot("player-not-started")
            return
        }
        shot("player-playing")

        press(.select)
        check("Select pauses", player()["state"] == "paused", "\(player())")
        shot("player-paused")
        press(.select)
        check("Select plays again", player()["state"] == "playing", "\(player())")
        press(.playPause)
        check("The Play/Pause button pauses", player()["state"] == "paused", "\(player())")
        press(.playPause)
        check("The Play/Pause button plays again", player()["state"] == "playing", "\(player())")

        // intro runs 5–85s in the canned data: Select skips it
        if check("Skip Intro appears during the intro", waitPlayer("skip intro", timeout: 20) { $0["skip"] == "1" }, "\(player())") {
            pause(6)                                   // let the controls hide, as they would
            shot("player-skip-intro")
            press(.select)
            pause(2.5)
            check("Select skips the intro", ptime() >= 84, "time \(ptime())")
        }

        // scrubbing: Right previews, and the picture jumps when the remote rests
        let t0 = ptime()
        press(.right, 1, gap: 0.3)
        let mid = player()
        check("Right starts a preview without jumping yet", mid["scrub"] != "-" && mid["scrub"] != nil, "\(mid)")
        shot("player-scrub")
        pause(2.5)
        check("The picture jumps a moment after the remote rests", player()["scrub"] == "-" && ptime() >= t0 + 8, "from \(t0) to \(ptime())")

        let t1 = ptime()
        press(.right, 6, gap: 0.12)
        let fast = Int(player()["scrub"] ?? "") ?? -1
        check("Quick presses take bigger steps", fast >= t1 + 90, "six presses: \(t1) → preview \(fast)")
        press(.select)
        pause(2)
        check("Select jumps to the preview at once", player()["scrub"] == "-" && ptime() >= fast - 2, "time \(ptime())")

        let t2 = ptime()
        press(.left, 1, gap: 0.3)
        let back = Int(player()["scrub"] ?? "") ?? -1
        check("Left previews backwards", back >= 0 && back < t2, "\(t2) → preview \(back)")
        press(.menu)
        pause(1)
        check("Back cancels a preview without leaving", player()["scrub"] == "-" && abs(ptime() - t2) <= 4 && !player().isEmpty, "\(player())")

        // the control row
        press(.select)                                  // pause, so the controls stay
        pause(0.5)
        press(.down)
        expectFocus("Down reaches Audio & Subtitles", contains: "Audio")
        press(.select)
        pause(1.5)
        shot("player-audio-panel")
        check("Select opens Audio & Subtitles", player()["panel"] == "1", focused())
        press(.down, 2)
        note("two down in the panel")
        press(.select)
        pause(2.5)
        check("Choosing an option closes the panel", player()["panel"] == "0", "\(player())")
        shot("player-after-choice")
        note("after choosing")
        press(.right)
        expectFocus("Right reaches Episodes", contains: "Episodes")
        press(.right)
        expectFocus("Right reaches Settings", contains: "Settings")
        press(.select)
        pause(1.5)
        shot("player-settings-panel")
        press(.menu)
        pause(1.2)
        check("Back closes the Settings panel", player()["panel"] == "0", "\(player())")
        expectFocus("…and returns to Settings", contains: "Settings")
        press(.up)
        check("Up returns to the timeline", (player()["focus"] ?? "").contains("timeline"), "\(player())")

        // leaving
        press(.select)                                  // play
        pause(1)
        check("Playing again after the menus", player()["state"] == "playing", "\(player())")
        check("The controls hide by themselves", waitPlayer("controls to hide", timeout: 12) { $0["chrome"] == "0" }, "\(player())")
        shot("player-clean")
        press(.down)
        pause(0.6)
        check("Any press brings the controls back", player()["chrome"] == "1", "\(player())")
        press(.menu)
        pause(1)
        check("Back hides the controls first", player()["chrome"] == "0" && !player().isEmpty, "\(player())")
        press(.menu)
        pause(2.5)
        check("Back again leaves the player", player().isEmpty, focused())
        shot("player-left")
    }

    /// Runs the timeline to just short of the credits (540s of 600 in the canned data): quick
    /// presses most of the way, then single steps. The offer then arrives by itself.
    private func runToCredits() -> Bool {
        var n = 0
        while (Int(player()["scrub"] ?? "") ?? ptime()) < 400 && n < 40 { press(.right, 1, gap: 0.1); n += 1 }
        pause(2.2)                                      // the remote rests: the picture jumps
        n = 0
        while ptime() < 516 && n < 20 { press(.right, 1, gap: 1.6); n += 1 }
        let t = ptime()
        return t >= 505 && t < 540
    }

    func test06_PlayerNextEpisode() {
        launch("playertest:ep7", wait: 3)
        guard waitPlayer("playback", { $0["ready"] == "1" && (Int($0["time"] ?? "") ?? 0) >= 1 }) else {
            check("The player starts playing", false, "\(player())")
            return
        }
        check("The timeline can be run to just before the credits", runToCredits(), "time \(ptime())")
        guard check("The next episode is offered when the credits start", waitPlayer("next card", timeout: 45) { $0["next"] == "1" }, "\(player())") else { return }
        shot("player-next")
        press(.menu)
        pause(1)
        check("Back dismisses the offer and keeps watching", player()["next"] == "0" && player()["id"] == "ep7", "\(player())")
        check("At the end it moves on to the next episode by itself", waitPlayer("ep8", timeout: 90) { $0["id"] == "ep8" && $0["ready"] == "1" }, "\(player())")
        shot("player-next-started")
        pause(3)
        check("…and again in the next episode", runToCredits(), "time \(ptime())")
        if check("The offer shows there too", waitPlayer("next card", timeout: 45) { $0["next"] == "1" }, "\(player())") {
            press(.select)
            check("Select on the offer starts that episode at once", waitPlayer("ep7", timeout: 30) { $0["id"] == "ep7" }, "\(player())")
        }
    }

    // ── Who's watching, the PIN pad, sign-in ────────────────────────────────
    func test07_ProfilesAndPin() {
        launch("profiles")
        shot("profiles")
        note("on launch")
        let a = focused()
        press(.right)
        check("Right moves between profiles", focused() != a, "\(a) → \(focused())")
        press(.right)
        note("third profile (locked in the canned data)")
        press(.select)
        pause(2)
        shot("pin-pad")
        note("PIN pad")
        let k = focused()
        press(.right)
        check("The remote moves around the number pad", focused() != k, "\(k) → \(focused())")
        press(.select, 4, gap: 0.5)
        pause(4)
        shot("pin-entered")
        note("after four digits")
        check("Four digits sign the profile in", !app.staticTexts["Who's watching?"].exists, focused())
    }

    func test08_SignIn() {
        launch("onboarding")
        shot("signin")
        note("on launch")
        press(.select)
        pause(2.5)
        shot("signin-keyboard")
        check("Select on the address box opens the keyboard", app.keyboards.count > 0 || app.keys.count > 0, "keyboards \(app.keyboards.count), keys \(app.keys.count)")
        press(.menu)
        pause(1.5)
        press(.down)
        note("down from the address box")
        shot("signin-pin")
    }

    // ── Search ──────────────────────────────────────────────────────────────
    /// Walks the letter grid (six across, A to Z then 0 to 9) from one key to another.
    private func walk(from a: Int, to b: Int) {
        let (r0, c0) = (a / 6, a % 6), (r1, c1) = (b / 6, b % 6)
        if r1 != r0 { press(r1 > r0 ? .down : .up, abs(r1 - r0), gap: 0.35) }
        if c1 != c0 { press(c1 > c0 ? .right : .left, abs(c1 - c0), gap: 0.35) }
    }

    func test09_Search() {
        launch("search")
        shot("search-empty")
        expectFocus("Search starts on the letter A", contains: "A @")
        check("With nothing typed it shows what is popular", app.staticTexts["Popular Movies"].exists, focused())
        let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
        var at = 0
        for ch in "THE" {
            let to = letters.firstIndex(of: ch) ?? 0
            walk(from: at, to: to)
            press(.select, 1, gap: 0.4)
            at = to
        }
        pause(4)
        shot("search-the")
        check("Typing T, H, E on the grid searches for it", app.staticTexts["the"].exists, focused())
        check("Results are grouped: Movies", app.staticTexts["Movies"].exists)
        check("Results are grouped: Shows", app.staticTexts["Shows"].exists)
        check("Results are grouped: Not in your library", app.staticTexts["Not in your library"].exists)
        press(.right, 2, gap: 0.5)
        let r = focused()
        check("Right from the letters reaches the results", !r.hasPrefix("E @") && !r.hasPrefix("F @") && !r.contains("(nothing)"), r)
        press(.down)
        note("down in the results")
        press(.right)
        note("right in the results")
        shot("search-results-focus")
        press(.up, 2)
        note("up twice")
        for _ in 0..<3 where !focused().hasPrefix("Show") { press(.up) }
        expectFocus("Up reaches the Show dropdown", contains: "Show, Everything")
        press(.select)
        pause(1.5)
        press(.down, 2)
        press(.select)
        pause(2)
        shot("search-shows-only")
        check("Show: Shows hides the film results", !app.staticTexts["Movies"].exists && app.staticTexts["Shows"].exists, focused())
        press(.menu)
        pause(2.5)
        shot("search-left")
        check("Back leaves Search for the page it was opened from", app.buttons["Home"].exists && !app.staticTexts["SEARCH"].exists, focused())
    }

    // ── Live ────────────────────────────────────────────────────────────────
    func test10_Live() {
        launch("live")
        shot("live-start")
        expectFocus("Live starts on Watch Live", contains: "Watch Live")
        press(.down)
        let r1 = focused()
        check("Down goes into the guide", !r1.contains("Watch Live") && !r1.contains("(nothing)"), r1)
        press(.down, 2)
        let r3 = focused()
        check("Down moves through the channels", r3 != r1, r3)
        shot("live-third-channel")
        press(.down, 4)
        note("bottom of the guide")
        shot("live-bottom")
        press(.up, 7)
        expectFocus("Up returns to Watch Live", contains: "Watch Live")
        press(.up)
        let bar = focused()
        check("Up again reaches the top bar on Live", bar.hasPrefix("Live"), bar)
        press(.down)
        press(.select)
        let tuned = waitPlayer("the channel to open", timeout: 15) { !$0.isEmpty }
        check("Select on Watch Live opens the player", tuned, "\(player())")
        shot("live-tuned")
    }

    // ── Studio ──────────────────────────────────────────────────────────────
    func test11_Studio() {
        launch("studio")
        shot("studio-start")
        expectFocus("Studio starts on Actions", contains: "Actions")
        press(.select)
        pause(1.5)
        expectFocus("Select opens the Actions menu", contains: "Refresh Library")
        press(.menu)
        pause(1.2)
        expectFocus("Back closes it and returns to Actions", contains: "Actions")

        // the Period dropdown sits beside Actions
        press(.left)
        expectFocus("Left of Actions is the Period dropdown", contains: "Last 30 days")
        press(.select)
        pause(1.5)
        shot("studio-period-panel")
        expectFocus("It opens on the period in use", contains: "Last 30 days")
        press(.up)
        expectFocus("Up is Last 7 days", contains: "Last 7 days")
        press(.select)
        pause(2.5)
        expectFocus("Choosing it returns to the dropdown, now saying so", contains: "Last 7 days")
        check("The page says Last 7 days", app.staticTexts["Last 7 days"].exists || focused().contains("Last 7 days"), focused())
        shot("studio-7-days")
        press(.select); pause(1.5); press(.down); press(.select); pause(2.5)
        expectFocus("…and back to Last 30 days", contains: "Last 30 days")

        // headline tiles
        press(.down)
        note("down from the header")
        check("Down from the header reaches the tiles", focused().lowercased().contains("playing now") || focused().lowercased().contains("plays")
              || focused().lowercased().contains("free space") || focused().lowercased().contains("requests waiting")
              || focused().lowercased().contains("downloads") || focused().lowercased().contains("watch time"), focused())
        for _ in 0..<6 where !focused().lowercased().contains("playing now") { press(.left) }
        expectFocus("Left runs to the first tile", contains: "PLAYING NOW")
        press(.right, 5)
        expectFocus("Right runs to the last tile", contains: "FREE SPACE")
        press(.select)
        pause(1.5)
        shot("studio-drives-panel")
        expectFocus("Select on Free space lists the drives", contains: "Drive 1")
        press(.menu)
        pause(1.2)
        expectFocus("Back returns to the Free space tile", contains: "FREE SPACE")

        // streams, then what needs you
        press(.down)
        expectFocus("Down from the tiles reaches a stream", contains: "NOW PLAYING")
        press(.select)
        pause(1.5)
        let f = focused()
        check("A stream offers to leave it playing first, Stop second", f.contains("Leave it playing"), f)
        shot("studio-stream-panel")
        press(.menu)
        pause(1.2)
        press(.down)
        expectFocus("Down again reaches Needs attention", contains: "need a look")
        press(.down)
        expectFocus("The waiting request can be reached", contains: "waiting for you")
        shot("studio-request-focused")
        press(.select)
        pause(1.5)
        shot("studio-request-panel")
        expectFocus("Select on it offers Approve first", contains: "Approve")
        press(.down)
        expectFocus("…then Decline", contains: "Decline")
        press(.down)
        expectFocus("…then Leave it for now", contains: "Leave it")
        press(.up, 2)
        press(.select)
        pause(2.5)
        shot("studio-approved")
        check("Approving says so on the page", app.staticTexts["Approved. Looking for it now."].exists, focused())

        // the chart: Left and Right read a day, Select switches the measure, Up and Down leave
        for _ in 0..<4 where !focused().contains("LEFT / RIGHT") { press(.down) }
        note("down to the chart")
        shot("studio-chart-focused")
        expectFocus("Down reaches the viewing chart", contains: "LEFT / RIGHT")
        check("It starts by naming the best day", focused().contains("Best day"), focused())
        press(.left, 3)
        check("Left reads a day instead of the best one", !focused().contains("Best day") && focused().contains("plays"), focused())
        expectFocus("…and focus stays on the chart", contains: "LEFT / RIGHT")
        shot("studio-chart-reading")
        press(.select)
        pause(1.0)
        expectFocus("Select switches it to hours", contains: "Hours watched")
        shot("studio-chart-hours")
        press(.select)
        pause(1.0)
        expectFocus("…and back to plays", contains: "SWITCHES TO HOURS")
        press(.down)
        note("down from the chart")
        check("Down from the chart reaches Most watched", focused().contains("plays") && !focused().contains("LEFT / RIGHT"), focused())
        shot("studio-most-watched")
        press(.select)
        pause(4)
        shot("studio-opened-title")
        check("Select on the first title opens its page", focused().contains("Play") || app.buttons["back-chip"].exists, focused())
        press(.menu)
        pause(2.5)
        note("back from the title")
        for _ in 0..<4 where !focused().contains("in the queue") { press(.down) }
        note("down to the last row")
        expectFocus("Down reaches Downloads", contains: "Downloads")
        shot("studio-bottom")
        press(.select)
        pause(1.5)
        expectFocus("Select on Downloads offers to recover the stalled ones", contains: "Recover them")
        press(.menu)
        pause(1.2)
        press(.up, 2)
        check("Up climbs back out of the bottom row", !focused().contains("in the queue"), focused())
    }

    // ── The stage: rest on a card and it takes over the top of the page ─────
    private func stage() -> [String: String] {
        let el = app.staticTexts["stage-state"]
        guard el.exists else { return [:] }
        var out: [String: String] = [:]
        for pair in el.label.split(separator: " ") {
            let kv = pair.split(separator: "=", maxSplits: 1)
            if kv.count == 2 { out[String(kv[0])] = String(kv[1]) }
        }
        return out
    }
    private func waitTrailer(_ on: Bool, _ timeout: Double = 40) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end { if stage()["trailer"] == (on ? "1" : "0") { return true }; pause(0.4) }
        return false
    }
    func test15_Stage() {
        launch("stage")
        let heroTitle = stage()["title"] ?? ""
        check("The hero has the stage at first", stage()["card"] == "0", "\(stage())")
        press(.down, 2)
        pause(1.5)
        let a = stage()
        check("Resting on a card puts that title on stage", a["card"] == "1" && a["title"] != heroTitle, "\(a)")
        shot("stage-card")
        check("Its trailer then plays", waitTrailer(true), "\(stage())")
        pause(1.5)
        shot("stage-trailer")
        press(.right)
        pause(1.5)
        let b = stage()
        check("Moving on changes the stage and stops the trailer", b["title"] != a["title"] && b["trailer"] == "0", "\(b)")
        press(.down, 2)
        pause(1.5)
        shot("stage-deeper")
        press(.up, 4)
        pause(1.2)
        let f = focused()
        check("Up from the rows comes back to the hero", stage()["card"] == "0", "\(stage()) focus: \(f)")
        check("…with the remote on the hero's buttons", ["Play", "Resume", "Explore", "Request", "Info", "List"].contains { f.contains($0) }, f)
        shot("stage-back")
    }

    // ── A real, full-size Movies library: every press has to do something ───
    private func walk(_ what: String, _ b: XCUIRemote.Button, _ n: Int) {
        var moved = 0, slowest = 0.0
        for _ in 0..<n {
            let was = focused(), t = Date()
            remote.press(b)
            pause(0.45)
            if focused() != was { moved += 1 }
            slowest = max(slowest, Date().timeIntervalSince(t))
        }
        check("\(what): \(moved) of \(n) presses moved the remote", moved >= n - 1, String(format: "slowest %.1fs  now on ", slowest) + focused())
    }
    func test16_FullSizeMovies() {
        launch("home", wait: 9, live: true)
        press(.up)
        for _ in 0..<8 where !focused().hasPrefix("Movies") { press(focused().hasPrefix("Home") ? .right : .left) }
        expectFocus("The top bar reaches Movies", contains: "Movies")
        press(.select)
        pause(0.4)
        press(.down, 2, gap: 0.4)          // an impatient viewer, before the page has loaded
        pause(5)
        note("after pressing Down while it loaded")
        shot("live-movies")
        walk("Featured, down", .down, 5)
        shot("live-movies-down")
        walk("Featured, right", .right, 8)
        walk("Featured, down again", .down, 4)
        press(.menu)
        pause(1.5)
        note("Back")
        for _ in 0..<5 where !focused().hasPrefix("Show") { press(.right) }
        expectFocus("Show can be reached", contains: "Show, Featured")
        press(.select); pause(1.2); press(.down); press(.select)
        pause(5)
        shot("live-wall")
        note("on the wall")
        walk("Wall, down", .down, 14)
        walk("Wall, right", .right, 4)
        shot("live-wall-deep")
        walk("Wall, up", .up, 8)
        let place = focused()
        for _ in 0..<8 where focused().contains("TITLES") { press(.right); if focused().contains("TITLES") { press(.down) } }
        let film = focused()
        press(.select); pause(4)
        press(.menu); pause(3)
        check("Back from a title returns to the same place on the wall", focused() == film, "\(place) → \(film) → \(focused())")
        press(.menu)
        pause(1.8)
        expectFocus("Back from deep in the wall returns to its top", contains: "Show, All titles")
        shot("live-wall-back")
        press(.down)
        check("…and Down goes into the first row", focused().contains("@") && !focused().contains("Show,"), focused())
    }

    // ── Trailer (plays inside Marquee) ──────────────────────────────────────
    func test12_Trailer() {
        launch("runtitle:movie1")
        expectFocus("The film page starts on Play", contains: "Play")
        press(.right)
        expectFocus("Right of Play is Trailer", contains: "Trailer")
        press(.select)
        var up = false
        let end = Date().addingTimeInterval(45)
        while Date() < end {
            let t = trailer()
            if t["ready"] == "1", (Int(t["time"] ?? "") ?? 0) >= 2 { up = true; break }
            pause(0.5)
        }
        check("Select on Trailer plays it inside Marquee", up, "\(trailer())")
        shot("trailer-playing")
        press(.select)
        pause(1)
        check("Select pauses the trailer", trailer()["state"] == "paused", "\(trailer())")
        let t0 = ttime()
        press(.right)
        pause(2)
        check("Right moves the trailer ten seconds on", ttime() >= t0 + 8, "from \(t0) to \(ttime())")
        press(.left)
        pause(2)
        check("Left moves it back", ttime() <= t0 + 3, "now \(ttime())")
        shot("trailer-paused")
        press(.playPause)
        pause(1.5)
        check("Play/Pause carries on", trailer()["state"] == "playing", "\(trailer())")
        press(.menu)
        pause(2.5)
        check("Back closes the trailer", !app.staticTexts["trailer-state"].exists, focused())
        expectFocus("…and the remote is back on the Trailer button", contains: "Trailer")
    }

    // ── A title's page: nothing but the music starts by itself; Trailer plays it right there ──
    private func detailTrailer() -> (on: Bool, runs: Int) {
        let el = app.staticTexts["detail-trailer"]
        let l = el.exists ? el.label : ""
        return (l.contains("trailer=1"), Int(l.components(separatedBy: "runs=").last ?? "") ?? -1)
    }
    private func waitDetailTrailer(_ on: Bool, _ timeout: Double) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end { if detailTrailer().on == on { return true }; pause(0.4) }
        return false
    }
    func test16_TrailerOnThePage() {
        launch("runonce:movie1")
        pause(9)
        check("Resting on a title's page starts no trailer", detailTrailer() == (false, 0), "\(detailTrailer())")
        press(.right)
        expectFocus("Right of Play is Trailer", contains: "Trailer")
        press(.select)
        check("Select on Trailer plays it right there on the page", waitDetailTrailer(true, 40) && detailTrailer().runs == 1, "\(detailTrailer())")
        check("…not in the full-screen player", !app.staticTexts["trailer-state"].exists, focused())
        expectFocus("The button now stops it", contains: "Stop")
        shot("once-playing")
        check("The trailer ends and the artwork is back", waitDetailTrailer(false, 60), "\(detailTrailer())")
        pause(8)
        check("…and it does not start again by itself", detailTrailer() == (false, 1), "\(detailTrailer())")
        expectFocus("The button says Trailer again", contains: "Trailer")
        shot("once-after")
        press(.select)
        check("Select plays it again", waitDetailTrailer(true, 40) && detailTrailer().runs == 2, "\(detailTrailer())")
        press(.select)
        check("Select once more stops it", waitDetailTrailer(false, 6), "\(detailTrailer())")
    }

    // ── Top Shelf links (what Play and More Info on the Top Shelf send the app) ──
    func test13_TopShelfLinks() {
        launch("home", wait: 3, links: "marquee://title/movie1 marquee://play/ep7")
        pause(8)
        check("A More Info link opens the title's page", app.staticTexts["Cast"].exists, focused())
        expectFocus("…with the remote on Play", contains: "Play")
        shot("link-title")
        let playing = waitPlayer("the linked episode to start", timeout: 40) { $0["ready"] == "1" && $0["id"] == "ep7" }
        check("A Play link starts that title", playing, "\(player())")
        shot("link-play")
        press(.menu, 2, gap: 1.2)
        pause(2)
        check("Back from the player returns to the app", !app.staticTexts["player-state"].exists, focused())
    }

    // ── Theme music ─────────────────────────────────────────────────────────
    func test17_ThemeMusic() {
        func music(_ want: String, _ timeout: Double) -> Bool {
            let end = Date().addingTimeInterval(timeout)
            while Date() < end {
                if app.staticTexts.matching(identifier: "music-state").allElementsBoundByIndex.contains(where: { $0.label == "music=" + want }) { return true }
                pause(0.5)
            }
            return false
        }
        launch("runmusic:c1")
        check("Opening a collection starts its theme music", music("1", 30), focused())
        shot("music-collection")
        press(.playPause)
        pause(4)
        check("Play/Pause does not mute it: the music has no mute", music("1", 2), focused())
        press(.menu)
        pause(2.5)
        check("Back leaves the page", !app.staticTexts["music-state"].exists, focused())
    }

    // ── The Top Shelf itself, on the Apple TV home screen ───────────────────
    // The simulator's home screen has one row: Settings, then Marquee. The home screen does not
    // describe itself to a test, so this walks it by position and the screenshots are the record;
    // what can be checked is the end: Select on the Top Shelf must open that title in Marquee.
    func test14_TopShelfOnHomeScreen() {
        launch("home", wait: 5)
        remote.press(.home)
        pause(5)
        shot("homescreen")
        press(.left, 3, gap: 0.6)
        press(.right, 1, gap: 0.6)
        pause(12)                      // the helper asks for its list and the pictures load
        shot("topshelf")
        press(.up)
        pause(4)
        shot("topshelf-full")
        press(.select)                 // the first press brings up Play and More Info
        pause(3)
        shot("topshelf-buttons")
        press(.select)                 // the second presses Play
        pause(10)
        shot("topshelf-play")
        let p = player()
        let opened = !p.isEmpty || app.staticTexts["Cast"].exists
        check("Play on the Top Shelf opens that title in Marquee", opened, p.isEmpty ? focused() : "player id=\(p["id"] ?? "?")")
    }
}
