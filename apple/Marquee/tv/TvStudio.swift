#if os(tvOS)
import SwiftUI

// ─── Studio (owner only) ─────────────────────────────────────────────────────
// The dashboard: how the house is doing, on one screen. Headline numbers, what is playing, what
// needs you, viewing over time, when people watch, who and what, downloads, requests, storage
// and system health. One Period dropdown drives every statistic. Maintenance jobs live in a
// single Actions menu. A request that is waiting can be approved or declined here.
//
// Everything that can be acted on takes focus; rows are full-width focus sections so Up and
// Down always find the next row.

struct StudioSession: Decodable, Identifiable {
    let id: String
    let sessionId: String?
    let title: String?; let sub: String?
    let watcher: String?; let device: String?; let quality: String?
    let transcode: Bool?
    let pct: Double?; let duration: Double?
    private enum K: String, CodingKey { case id, sessionId, title, sub, watcher, device, quality, transcode, pct, duration }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        func str(_ k: K) -> String? {
            if let v = try? c.decode(String.self, forKey: k) { return v }
            if let v = try? c.decode(Int.self, forKey: k) { return String(v) }
            return nil
        }
        sessionId = str(.sessionId)
        id = sessionId ?? str(.id) ?? UUID().uuidString
        title = str(.title); sub = str(.sub); watcher = str(.watcher); device = str(.device); quality = str(.quality)
        transcode = try? c.decode(Bool.self, forKey: .transcode)
        pct = try? c.decode(Double.self, forKey: .pct)
        duration = try? c.decode(Double.self, forKey: .duration)
    }
}
struct StudioDrive: Decodable {
    struct Forecast: Decodable { let trend: String?; let weeks: Double? }
    let label: String?; let used: Double?; let total: Double?; let free: Double?
    let offline: Bool?; let forecast: Forecast?
    /// The same rule the web Studio uses for "needs attention".
    var trouble: String? {
        guard offline != true, let t = total, t > 0 else { return nil }
        let pct = (used ?? 0) / t * 100
        if pct >= 97 { return "full" }
        if forecast?.trend == "filling", let w = forecast?.weeks, w <= 6 { return "full in ~\(max(1, Int(w.rounded()))) wk" }
        if pct >= 92 { return "nearly full" }
        return nil
    }
}
struct StudioVitals: Decodable {
    struct GPU: Decodable { let util: Double? }
    let cpu: Double?; let ram: Double?; let gpu: GPU?
}
struct StudioService: Decodable { let name: String?; let ok: Bool? }
struct StudioDownload: Decodable {
    let title: String?; let warn: Bool?; let msg: String?
    let pct: Double?; let size: String?; let instance: String?
    private enum K: String, CodingKey { case title, warn, msg, pct, size, instance }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        title = try? c.decode(String.self, forKey: .title)
        warn = try? c.decode(Bool.self, forKey: .warn)
        msg = try? c.decode(String.self, forKey: .msg)
        pct = try? c.decode(Double.self, forKey: .pct)
        size = try? c.decode(String.self, forKey: .size)
        instance = try? c.decode(String.self, forKey: .instance)
    }
}
struct StudioRequest: Decodable, Identifiable {
    let id: Int
    let pending: Bool
    let title: String?; let year: String?; let type: String?; let by: String?
    let seasons: Int?
    private enum K: String, CodingKey { case id, pending, title, year, type, by, seasons }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = (try? c.decode(Int.self, forKey: .id)) ?? Int((try? c.decode(String.self, forKey: .id)) ?? "") ?? 0
        pending = (try? c.decode(Bool.self, forKey: .pending)) ?? false
        title = try? c.decode(String.self, forKey: .title)
        if let y = try? c.decode(String.self, forKey: .year) { year = y }
        else if let y = try? c.decode(Int.self, forKey: .year) { year = String(y) } else { year = nil }
        type = try? c.decode(String.self, forKey: .type)
        by = try? c.decode(String.self, forKey: .by)
        seasons = try? c.decode(Int.self, forKey: .seasons)
    }
}
private struct Listed<T: Decodable>: Decodable {
    let items: [T]
    private enum K: String, CodingKey { case items }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        items = (try? c.decode([T].self, forKey: .items)) ?? []
    }
}
private struct RequestsResp: Decodable {
    let items: [StudioRequest]
    let counts: [String: Int]
    private enum K: String, CodingKey { case items, counts }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        items = (try? c.decode([StudioRequest].self, forKey: .items)) ?? []
        counts = (try? c.decode([String: Int].self, forKey: .counts)) ?? [:]
    }
}
private struct DownloadsResp: Decodable {
    let arr: [StudioDownload]
    private enum K: String, CodingKey { case arr }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        arr = (try? c.decode([StudioDownload].self, forKey: .arr)) ?? []
    }
}

struct TvStudioData {
    var sessions: [StudioSession] = []
    var drives: [StudioDrive] = []
    var vitals: StudioVitals?
    var services: [StudioService] = []
    var downloads: [StudioDownload] = []
    var requests: [StudioRequest] = []
    var requestCounts: [String: Int] = [:]
}

extension TvStore {
    func studio() async -> TvStudioData {
        async let a = fetch("/api/studio/sessions", Listed<StudioSession>.self)
        async let b = fetch("/api/studio/storage", Listed<StudioDrive>.self)
        async let c = fetch("/api/studio/vitals", StudioVitals.self)
        async let d = fetch("/api/studio/services", Listed<StudioService>.self)
        async let e = fetch("/api/studio/downloads", DownloadsResp.self)
        async let f = fetch("/api/studio/requests", RequestsResp.self)
        let (s, dr, v, sv, dl, rq) = await (a, b, c, d, e, f)
        return TvStudioData(sessions: s?.items ?? [], drives: dr?.items ?? [], vitals: v, services: sv?.items ?? [],
                            downloads: dl?.arr ?? [], requests: rq?.items ?? [], requestCounts: rq?.counts ?? [:])
    }
}

/// A line (or, closed, the area under it) through evenly spaced values, drawn to one scale.
private struct SeriesShape: Shape {
    let values: [Double]
    let top: Double
    var closed = false
    func path(in r: CGRect) -> Path {
        var p = Path()
        guard values.count > 1, top > 0 else { return p }
        for (i, v) in values.enumerated() {
            let x = r.minX + r.width * CGFloat(i) / CGFloat(values.count - 1)
            let y = r.maxY - r.height * CGFloat(min(max(v, 0) / top, 1))
            if i == 0 { p.move(to: CGPoint(x: x, y: y)) } else { p.addLine(to: CGPoint(x: x, y: y)) }
        }
        if closed {
            p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
            p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
            p.closeSubpath()
        }
        return p
    }
}

private struct StudioTile: Identifiable {
    let id: String
    let label: String
    let value: String
    var unit: String = ""
    let sub: String
    let color: Color
    var delta: String = ""
    var spark: [Double] = []
    var meter: Double? = nil
}

private struct DownloadGroup: Identifiable {
    let id: Int
    let title: String
    let state: String
    let detail: String
    let pct: Double
    let color: Color
    let count: Int
}

struct TvStudioScreen: View {
    @EnvironmentObject var store: TvStore
    @EnvironmentObject var nav: TvNavModel
    @EnvironmentObject var panel: TvPanelModel

    @State private var data = TvStudioData()
    @State private var stats: TvStats?
    @State private var loaded = false
    @State private var note: String?
    @State private var cursor: Int?                 // the day the chart is reading, if any
    @AppStorage("tvStudioPeriod") private var period = "30d"
    @AppStorage("tvStudioMeasure") private var measure = "plays"
    @FocusState private var focus: Field?
    enum Field: Hashable { case period, actions, tile(String), stream(String), downloads, request(Int), chart, title(Int), queue }

    private let gap: CGFloat = 24
    private var fullW: CGFloat { MX.screenW - 2 * MX.inset }
    private var thirdW: CGFloat { (fullW - 2 * gap) / 3 }
    private var wideW: CGFloat { fullW - thirdW - gap }
    private let blue = Color(hex: 0x5bb4ff)
    private let pink = Color(hex: 0xd16bff)

    private static let periods: [(id: String, title: String, prior: String)] = [
        ("24h", "Last 24 hours", "the day before"), ("7d", "Last 7 days", "the week before"),
        ("30d", "Last 30 days", "the 30 days before"), ("90d", "Last 90 days", "the 90 days before"),
        ("1y", "Last year", "the year before"), ("all", "All time", ""),
    ]
    private var periodInfo: (id: String, title: String, prior: String) {
        Self.periods.first(where: { $0.id == period }) ?? Self.periods[2]
    }

    private var pending: [StudioRequest] { data.requests.filter(\.pending) }
    private var stuck: [StudioDownload] { data.downloads.filter { $0.warn == true } }
    private var badDrives: [StudioDrive] { data.drives.filter { $0.trouble != nil } }
    private var down: [StudioService] { data.services.filter { $0.ok == false } }
    private var allClear: Bool { pending.isEmpty && stuck.isEmpty && badDrives.isEmpty && down.isEmpty }

    private var liveDrives: [StudioDrive] { data.drives.filter { $0.offline != true && ($0.total ?? 0) > 0 } }
    private var totalTB: Double { liveDrives.reduce(0) { $0 + ($1.total ?? 0) } }
    private var usedTB: Double { liveDrives.reduce(0) { $0 + ($1.used ?? 0) } }
    private var usedShare: Double { totalTB > 0 ? usedTB / totalTB : 0 }

    private var series: [TvStats.Point] { stats?.series ?? [] }
    private var hoursMode: Bool { measure == "hours" }
    private var values: [Double] { series.map { hoursMode ? ($0.hours ?? 0) : Double($0.plays ?? 0) } }
    private var titles: [TvStats.Title] { Array((stats?.topTitles ?? []).prefix(6)) }

    var body: some View {
        ZStack(alignment: .topLeading) {
            MXStage(tint: Color(hex: 0x191335), anchor: UnitPoint(x: 0.12, y: 0))
            if !loaded {
                ProgressView().tint(.white).scaleEffect(1.6).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 28) {
                        header
                        tileRow
                        if !data.sessions.isEmpty { streams }
                        attention
                        HStack(alignment: .top, spacing: gap) {
                            chartCard.frame(width: wideW)
                            heatCard.frame(width: thirdW)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .focusSection()
                        HStack(alignment: .top, spacing: gap) {
                            viewersCard.frame(width: thirdW)
                            watchedCard.frame(width: wideW)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .focusSection()
                        HStack(alignment: .top, spacing: gap) {
                            downloadsCard.frame(width: thirdW)
                            requestsCard.frame(width: thirdW)
                            VStack(spacing: gap) { storage; system }.frame(width: thirdW)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .focusSection()
                    }
                    .padding(.horizontal, MX.inset)
                    .padding(.top, MX.pageTop)
                    .padding(.bottom, 90)
                }
            }
        }
        .ignoresSafeArea()
        .task {
            async let d = store.studio()
            async let s = store.stats(period)
            data = await d
            stats = await s
            loaded = true
            if nav.claimFocus { focus = .actions }
            await debugScene()
            while !Task.isCancelled {                   // what is playing changes by the second
                try? await Task.sleep(nanoseconds: 12_000_000_000)
                if panel.sheet == nil, nav.playing == nil, !TvDebug.demo { data = await store.studio() }
            }
        }
        .onChange(of: period) { _, p in
            cursor = nil
            Task { stats = await store.stats(p) }
        }
    }

    // ── Header ──────────────────────────────────────────────────────────────
    private var summary: String {
        let n = data.sessions.count
        var parts = [n == 0 ? "Nothing is playing" : (n == 1 ? "1 stream is playing" : "\(n) streams are playing")]
        parts.append(data.downloads.isEmpty ? "the download queue is empty" : "\(data.downloads.count) in the download queue")
        parts.append(pending.isEmpty ? "no requests are waiting" : (pending.count == 1 ? "1 request is waiting on you" : "\(pending.count) requests are waiting on you"))
        return parts.joined(separator: ", ") + "."
    }

    private var header: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 6) {
                Text("STUDIO · OWNER ONLY").font(MX.display(18, .bold)).tracking(4.3).foregroundStyle(MX.brandSoft)
                Text("Dashboard").font(MX.display(56, .heavy)).foregroundStyle(MX.fog)
                Text(note ?? summary).font(MX.body(24, .semibold)).foregroundStyle(note == nil ? MX.fog400 : MX.ok).lineLimit(1)
            }
            Spacer()
            HStack(spacing: 16) {
                FocusButton(select: openPeriod) { f in MXDropdownLabel(label: "Period", value: periodInfo.title, focused: f) }
                    .focused($focus, equals: .period)
                FocusButton(select: openActions) { f in MXDropdownLabel(value: "Actions", focused: f) }
                    .focused($focus, equals: .actions)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .focusSection()
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 14) { content() }
            .padding(.horizontal, 28).padding(.vertical, 26)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(MX.fillLow))
            .overlay { RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Color.white.opacity(0.08), lineWidth: 1) }
    }

    private func heading(_ title: String, _ sub: String = "") -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(MX.display(30, .bold)).foregroundStyle(MX.fog)
            if !sub.isEmpty { Text(sub).font(MX.body(21, .medium)).foregroundStyle(MX.fog500).lineLimit(1) }
        }
    }

    private func bar(_ share: Double, _ color: Color, height: CGFloat = 10) -> some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.14))
                Capsule().fill(color).frame(width: max(height, g.size.width * CGFloat(min(max(share, 0), 1))))
            }
        }
        .frame(height: height)
    }

    // ── Headline numbers ────────────────────────────────────────────────────
    private func change(_ now: Double?, _ before: Double?) -> String {
        guard let now, let before, before > 0, !periodInfo.prior.isEmpty else { return "" }
        let pct = (now - before) / before * 100
        let size = abs(pct) >= 10 ? String(Int(abs(pct).rounded())) : String(format: "%.1f", abs(pct))
        return (pct > 0 ? "Up " : (pct < 0 ? "Down " : "Level, ")) + size + "% on " + periodInfo.prior
    }

    private var tiles: [StudioTile] {
        let n = data.sessions.count
        let peak = stats?.peak?.streams ?? 0
        let queue = data.downloads.count
        let done = data.downloads.filter { ($0.pct ?? 0) >= 100 }.count
        let counts = data.requestCounts
        let free = max(totalTB - usedTB, 0)
        let plays = stats?.plays ?? 0
        let hours = stats?.watchHours ?? 0
        let people = stats?.activeUsers ?? 0
        let prevPlays: Double? = stats?.prev?.plays.map { Double($0) }
        let playSub = "\(stats?.filmPlays ?? 0) films · \(stats?.episodePlays ?? 0) episodes"
        let peopleSub = people == 1 ? "1 person watching" : "\(people) people watching"
        var queueSub = queue == 0 ? "Queue is empty" : "\(done) of \(queue) finished"
        if !stuck.isEmpty { queueSub = "\(stuck.count) need a look" }
        let requestSub = "\(counts["approved"] ?? 0) on the way · \(counts["available"] ?? 0) ready"
        let onBooks = (counts["pending"] ?? pending.count) + (counts["approved"] ?? 0) + (counts["available"] ?? 0)
        let requestShare = Double(pending.count) / Double(max(1, onBooks))
        let freeText = free >= 100 ? "\(Int(free.rounded()))" : String(format: "%.1f", free)
        let freeSub = totalTB > 0 ? "\(Int((usedShare * 100).rounded()))% of \(Int(totalTB.rounded())) TB used" : "No drives found"
        let freeColor: Color = usedShare >= 0.92 ? MX.bad : (usedShare >= 0.8 ? MX.warn : MX.ok)
        let playSpark: [Double] = series.map { Double($0.plays ?? 0) }
        let hourSpark: [Double] = series.map { $0.hours ?? 0 }

        var out: [StudioTile] = []
        out.append(StudioTile(id: "streams", label: "Playing now", value: "\(n)", sub: peak > 0 ? "Most at once: \(peak)" : "Live streams",
                              color: MX.ok, meter: peak > 0 ? Double(n) / Double(peak) : 0))
        out.append(StudioTile(id: "plays", label: "Plays", value: "\(plays)", sub: playSub, color: MX.brand,
                              delta: change(Double(plays), prevPlays), spark: playSpark))
        out.append(StudioTile(id: "hours", label: "Watch time", value: "\(Int(hours.rounded()))", unit: "hrs", sub: peopleSub, color: blue,
                              delta: change(hours, stats?.prev?.watchHours), spark: hourSpark))
        out.append(StudioTile(id: "downloads", label: "Downloads", value: "\(queue)", sub: queueSub,
                              color: stuck.isEmpty ? pink : MX.bad, meter: queue > 0 ? Double(done) / Double(queue) : 0))
        out.append(StudioTile(id: "requests", label: "Requests waiting", value: "\(pending.count)", sub: requestSub, color: MX.warn, meter: requestShare))
        out.append(StudioTile(id: "free", label: "Free space", value: freeText, unit: "TB", sub: freeSub, color: freeColor, meter: usedShare))
        return out
    }

    private var tileRow: some View {
        HStack(alignment: .top, spacing: 20) {
            ForEach(tiles) { t in
                FocusButton(select: { tapTile(t.id) }) { f in tileBody(t).mxFocus(f, radius: 24, scale: 1.04) }
                    .focused($focus, equals: .tile(t.id))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .focusSection()
    }

    private func tileBody(_ t: StudioTile) -> some View {
        let top = max(t.spark.max() ?? 0, 0.0001)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Circle().fill(t.color).frame(width: 12, height: 12)
                Text(t.label.uppercased()).font(MX.body(16, .heavy)).tracking(1.4).foregroundStyle(MX.fog500).lineLimit(1)
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(t.value).font(MX.display(52, .heavy)).monospacedDigit().foregroundStyle(MX.fog).lineLimit(1)
                if !t.unit.isEmpty { Text(t.unit).font(MX.body(22, .bold)).foregroundStyle(MX.fog500) }
            }
            Text(t.sub).font(MX.body(19, .semibold)).foregroundStyle(MX.fog400).lineLimit(1)
            Spacer(minLength: 0)
            if !t.delta.isEmpty { Text(t.delta).font(MX.body(16, .bold)).foregroundStyle(MX.fog500).lineLimit(1).minimumScaleFactor(0.7) }
            if t.spark.count > 1 {
                ZStack {
                    SeriesShape(values: t.spark, top: top, closed: true).fill(t.color.opacity(0.18))
                    SeriesShape(values: t.spark, top: top).stroke(t.color, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                }
                .frame(height: 34)
            } else if let m = t.meter {
                bar(m, t.color, height: 8)
            }
        }
        .padding(.horizontal, 22).padding(.vertical, 20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: 228)
        .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(MX.fillLow))
        .overlay { RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Color.white.opacity(0.08), lineWidth: 1) }
    }

    /// Select on a tile does the most useful thing for that number.
    private func tapTile(_ id: String) {
        switch id {
        case "plays": measure = "plays"; cursor = nil; focus = .chart
        case "hours": measure = "hours"; cursor = nil; focus = .chart
        case "streams":
            if let s = data.sessions.first { focus = .stream(s.id) } else { flash("Nothing is playing.") }
        case "downloads":
            if stuck.isEmpty { focus = .queue } else { openDownloads(back: .tile("downloads")) }
        case "requests":
            if let r = pending.first { openRequest(r, back: .tile("requests")) } else { flash("No requests are waiting.") }
        case "free": openDrives()
        default: break
        }
    }

    private func flash(_ text: String) {
        note = text
        Task {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if note == text { note = nil }
        }
    }

    // ── What is playing ─────────────────────────────────────────────────────
    private var streams: some View {
        HStack(alignment: .top, spacing: gap) {
            ForEach(data.sessions.prefix(3)) { s in
                FocusButton(select: { openStream(s) }) { f in
                    card {
                        HStack {
                            Text("NOW PLAYING").font(MX.display(17, .bold)).tracking(3).foregroundStyle(MX.ok)
                            Spacer()
                            MXBadge(text: quality(s), fg: MX.ok, bg: MX.ok.opacity(0.16))
                        }
                        Text(s.title ?? "").font(MX.display(32, .heavy)).foregroundStyle(MX.fog).lineLimit(1)
                        Text([s.watcher, s.device].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(MX.body(22, .semibold)).foregroundStyle(MX.fog400).lineLimit(1)
                        MXProgress(pct: s.pct ?? 0).frame(height: 8)
                        HStack {
                            Text(clock((s.duration ?? 0) / 1000 * (s.pct ?? 0) / 100))
                            Spacer()
                            Text(clock((s.duration ?? 0) / 1000 * (1 - (s.pct ?? 0) / 100)) + " left")
                        }
                        .font(MX.body(20, .semibold)).monospacedDigit().foregroundStyle(MX.fog500)
                    }
                    .mxFocus(f, radius: 24, scale: 1.03)
                }
                .focused($focus, equals: .stream(s.id))
                .frame(width: thirdW)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .focusSection()
    }

    private func quality(_ s: StudioSession) -> String {
        [s.quality, s.transcode == true ? "Converting" : "Direct"].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ").uppercased()
    }

    private func clock(_ secs: Double) -> String {
        let t = max(0, Int(secs))
        return t >= 3600 ? String(format: "%d:%02d:%02d", t / 3600, (t % 3600) / 60, t % 60) : String(format: "%d:%02d", t / 60, t % 60)
    }

    // ── What needs you ──────────────────────────────────────────────────────
    private var attention: some View {
        card {
            Text("Needs attention").font(MX.display(30, .bold)).foregroundStyle(MX.fog).padding(.bottom, 4)
            if allClear {
                line(MX.ok, "All clear", "Everything is running as it should.", focused: false)
            }
            if !down.isEmpty {
                line(MX.bad, "\(down.count) " + (down.count == 1 ? "service is offline" : "services are offline"),
                     down.compactMap(\.name).prefix(4).joined(separator: ", "), focused: false)
            }
            if !stuck.isEmpty {
                FocusButton(select: { openDownloads(back: .downloads) }) { f in
                    line(MX.bad, "\(stuck.count) " + (stuck.count == 1 ? "download needs a look" : "downloads need a look"),
                         stuck.compactMap(\.title).prefix(2).joined(separator: " · "), focused: f)
                }
                .focused($focus, equals: .downloads)
            }
            if !badDrives.isEmpty {
                line(MX.warn, "\(badDrives.count) " + (badDrives.count == 1 ? "drive needs attention" : "drives need attention"),
                     badDrives.prefix(3).map { "\($0.label ?? "Drive") \($0.trouble ?? "")" }.joined(separator: " · "), focused: false)
            }
            ForEach(pending.prefix(3)) { r in
                FocusButton(select: { openRequest(r, back: .request(r.id)) }) { f in
                    line(MX.brand, "\(r.title ?? "A request") is waiting for you", requestDetail(r), focused: f)
                }
                .focused($focus, equals: .request(r.id))
            }
            if pending.count > 3 {
                line(MX.brand, "\(pending.count - 3) more requests are waiting", "Answer the ones above and the next ones move up.", focused: false)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .focusSection()
    }

    private func line(_ tone: Color, _ title: String, _ detail: String, focused f: Bool) -> some View {
        HStack(alignment: .top, spacing: 18) {
            RoundedRectangle(cornerRadius: 3).fill(tone).frame(width: 6)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(MX.body(26, .bold)).foregroundStyle(f ? MX.stage : MX.fog).lineLimit(1)
                if !detail.isEmpty {
                    Text(detail).font(MX.body(21, .medium)).foregroundStyle(f ? MX.stage.opacity(0.65) : MX.fog500).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, f ? 16 : 0).padding(.vertical, f ? 12 : 0)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(f ? Color.white : Color.clear))
        .animation(.easeOut(duration: 0.15), value: f)
    }

    private func requestDetail(_ r: StudioRequest) -> String {
        var p: [String] = []
        if let b = r.by, !b.isEmpty { p.append("Asked for by \(b)") }
        p.append(r.type == "tv" ? ((r.seasons ?? 0) > 1 ? "\(r.seasons ?? 0) seasons" : "Series") : "Film")
        if let y = r.year, !y.isEmpty { p.append(y) }
        return p.joined(separator: " · ")
    }

    // ── Viewing over time ───────────────────────────────────────────────────
    private func niceTop(_ v: Double) -> Double {
        if v <= 2 { return 2 }
        let p: Double = pow(10, floor(log10(v)))
        let m: Double = v / p
        var step: Double = 10
        if m <= 1 { step = 1 } else if m <= 2 { step = 2 } else if m <= 4 { step = 4 } else if m <= 6 { step = 6 } else if m <= 8 { step = 8 }
        return step * p
    }

    private func amount(_ p: TvStats.Point) -> String {
        let plays = "\(p.plays ?? 0) " + ((p.plays ?? 0) == 1 ? "play" : "plays")
        let hrs = String(format: "%.1f hrs", p.hours ?? 0)
        return hoursMode ? hrs + " · " + plays : plays + " · " + hrs
    }

    private var bucket: String { period == "24h" ? "hour" : (period == "1y" || period == "all" ? "month" : "day") }

    /// The line under the chart's title: the day being read, or the best one.
    private var reading: String {
        if let i = cursor, i < series.count { return (series[i].full ?? series[i].label ?? "") + " · " + amount(series[i]) }
        guard let best = zip(series, values).max(by: { $0.1 < $1.1 }), best.1 > 0 else { return "No plays in this period." }
        return "Best \(bucket): " + (best.0.full ?? best.0.label ?? "") + " · " + amount(best.0)
    }

    private func axisTick(_ p: TvStats.Point) -> String {
        guard let full = p.full, !full.isEmpty else { return p.label ?? "" }
        if period == "24h" { return full.split(separator: " ").dropFirst().joined(separator: " ") }
        if let comma = full.range(of: ", ") { return String(full[comma.upperBound...]) }
        return p.label ?? ""
    }

    private var chartCard: some View {
        let vals = values
        let top = niceTop(max(1, vals.max() ?? 1))
        let color = hoursMode ? blue : MX.brand
        let total = hoursMode ? "\(Int((stats?.watchHours ?? 0).rounded())) hours" : "\(stats?.plays ?? 0) plays"
        let hint = "LEFT / RIGHT READS A " + bucket.uppercased() + " · SELECT SWITCHES TO " + (hoursMode ? "PLAYS" : "HOURS")
        let ticks: [Int] = series.count > 4 ? [0, series.count / 4, series.count / 2, series.count * 3 / 4, series.count - 1] : Array(series.indices)
        return FocusButton(select: { measure = hoursMode ? "plays" : "hours" }) { f in
            card {
                HStack(alignment: .top) {
                    heading(hoursMode ? "Hours watched" : "Plays", total + " · " + periodInfo.title.lowercased())
                    Spacer()
                    MXBadge(text: f ? hint : "VIEWING OVER TIME")
                }
                Text(reading).font(MX.body(23, .bold)).foregroundStyle(cursor == nil ? MX.fog400 : MX.fog).lineLimit(1)
                HStack(alignment: .top, spacing: 14) {
                    VStack(alignment: .trailing) {
                        Text("\(Int(top))")
                        Spacer()
                        Text("\(Int(top / 2))")
                        Spacer()
                        Text("0")
                    }
                    .font(MX.body(17, .bold)).monospacedDigit().foregroundStyle(MX.fog600)
                    .frame(width: 54, height: 250, alignment: .trailing)
                    GeometryReader { g in
                        ZStack(alignment: .topLeading) {
                            ForEach(0..<3, id: \.self) { i in
                                Rectangle().fill(Color.white.opacity(0.08)).frame(height: 1)
                                    .offset(y: g.size.height * CGFloat(i) / 2 - (i == 2 ? 1 : 0))
                            }
                            SeriesShape(values: vals, top: top, closed: true)
                                .fill(LinearGradient(colors: [color.opacity(0.36), color.opacity(0)], startPoint: .top, endPoint: .bottom))
                            SeriesShape(values: vals, top: top)
                                .stroke(color, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
                            if let i = cursor, i < vals.count, vals.count > 1 {
                                let x: CGFloat = g.size.width * CGFloat(i) / CGFloat(vals.count - 1)
                                let y: CGFloat = g.size.height * (1 - CGFloat(min(vals[i] / top, 1)))
                                Rectangle().fill(Color.white.opacity(0.4)).frame(width: 2, height: g.size.height).offset(x: x - 1)
                                Circle().fill(color).frame(width: 20, height: 20)
                                    .overlay { Circle().strokeBorder(Color.white, lineWidth: 4) }
                                    .offset(x: x - 10, y: y - 10)
                            }
                        }
                    }
                    .frame(height: 250)
                }
                HStack {
                    ForEach(Array(ticks.enumerated()), id: \.offset) { n, i in
                        if n > 0 { Spacer(minLength: 0) }
                        Text(i == series.count - 1 && bucket != "month" ? "Now" : axisTick(series[i]))
                    }
                }
                .font(MX.body(17, .bold)).foregroundStyle(MX.fog600)
                .padding(.leading, 68)
            }
            .mxFocus(f, radius: 24, scale: 1.015)
        }
        .focused($focus, equals: .chart)
        .onMoveCommand(perform: moveChart)
    }

    /// Left and Right walk the chart a day at a time. Up and Down leave it.
    private func moveChart(_ dir: MoveCommandDirection) {
        let n = series.count
        switch dir {
        case .left: if n > 0 { cursor = max(0, (cursor ?? n) - 1) }
        case .right: if n > 0 { cursor = min(n - 1, (cursor ?? -1) + 1) }
        case .up:
            cursor = nil
            if let r = pending.prefix(3).last { focus = .request(r.id) }
            else if !stuck.isEmpty { focus = .downloads }
            else if let s = data.sessions.first { focus = .stream(s.id) }
            else { focus = .tile("plays") }
        case .down:
            cursor = nil
            focus = titles.isEmpty ? .queue : .title(0)
        @unknown default: break
        }
    }

    // ── When people watch ───────────────────────────────────────────────────
    private static let dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    private func hourName(_ h: Int) -> String {
        if h == 0 { return "12 AM" }
        if h < 12 { return "\(h) AM" }
        return h == 12 ? "12 PM" : "\(h - 12) PM"
    }

    private func heatShade(_ share: Double) -> Color {
        share > 0 ? MX.brand.opacity(0.16 + 0.84 * min(share, 1)) : Color.white.opacity(0.05)
    }
    private func heatColor(_ heat: [[Int]], _ d: Int, _ h: Int, _ top: Int) -> Color {
        guard top > 0, d < heat.count, h < heat[d].count else { return heatShade(0) }
        return heatShade(Double(heat[d][h]) / Double(top))
    }

    private var heatCard: some View {
        let heat = stats?.heat ?? []
        var top = 0, peakDay = 0, peakHour = 0
        for (d, row) in heat.enumerated() { for (h, v) in row.enumerated() where v > top { top = v; peakDay = d; peakHour = h } }
        let peakName = Self.dayNames[min(peakDay, 6)] + "s, " + hourName(peakHour)
        let busiest = top > 0 ? "Busiest: " + peakName + " · \(top) plays" : "No plays in this period."
        return card {
            heading("When people watch", "By weekday and hour")
            Text(busiest).font(MX.body(21, .bold)).foregroundStyle(MX.fog400).lineLimit(1).minimumScaleFactor(0.8)
            VStack(spacing: 5) {
                ForEach(0..<7, id: \.self) { d in
                    HStack(spacing: 4) {
                        Text(String(Self.dayNames[d].prefix(3))).font(MX.body(16, .bold)).foregroundStyle(MX.fog600).frame(width: 46, alignment: .leading)
                        ForEach(0..<24, id: \.self) { h in
                            RoundedRectangle(cornerRadius: 4, style: .continuous)
                                .fill(heatColor(heat, d, h, top))
                                .frame(maxWidth: .infinity).frame(height: 27)
                        }
                    }
                }
            }
            HStack {
                Text("12 AM"); Spacer(); Text("6 AM"); Spacer(); Text("12 PM"); Spacer(); Text("6 PM"); Spacer(); Text("11 PM")
            }
            .font(MX.body(15, .bold)).foregroundStyle(MX.fog600).padding(.leading, 50)
            HStack(spacing: 6) {
                Spacer()
                Text("Fewer").font(MX.body(15, .bold)).foregroundStyle(MX.fog600)
                ForEach(0..<5, id: \.self) { k in
                    RoundedRectangle(cornerRadius: 3).fill(heatShade(Double(k) / 4)).frame(width: 16, height: 16)
                }
                Text("More").font(MX.body(15, .bold)).foregroundStyle(MX.fog600)
            }
        }
    }

    // ── Who, and what ───────────────────────────────────────────────────────
    private func personColor(_ name: String) -> Color {
        let pals: [UInt] = [0x8b6cff, 0x34d9a0, 0xf2994a, 0xff5d6c, 0x5b8def, 0xe26bd1]
        var h = 0
        for c in name.unicodeScalars { h = (h &* 31 &+ Int(c.value)) & 0xffffff }
        return Color(hex: pals[h % pals.count])
    }

    private var viewersCard: some View {
        let people = Array((stats?.topUsers ?? []).prefix(5))
        let top = Double(max(1, people.map { $0.plays ?? 0 }.max() ?? 1))
        return card {
            heading("Top viewers", periodInfo.title)
            if people.isEmpty {
                Text("Nobody watched in this period.").font(MX.body(22, .semibold)).foregroundStyle(MX.fog500)
            }
            ForEach(Array(people.enumerated()), id: \.offset) { _, u in
                HStack(spacing: 16) {
                    MXAvatar(name: u.name ?? "?", color: personColor(u.name ?? "?"), size: 48)
                    VStack(alignment: .leading, spacing: 7) {
                        HStack {
                            Text(u.name ?? "").font(MX.body(22, .bold)).foregroundStyle(MX.fog).lineLimit(1)
                            Spacer()
                            Text(u.last ?? "").font(MX.body(17, .semibold)).foregroundStyle(MX.fog600).lineLimit(1)
                        }
                        bar(Double(u.plays ?? 0) / top, MX.brand, height: 8)
                    }
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("\(u.plays ?? 0)").font(MX.body(23, .heavy)).monospacedDigit().foregroundStyle(MX.fog)
                        Text("\(Int((u.hours ?? 0).rounded())) hrs").font(MX.body(16, .semibold)).monospacedDigit().foregroundStyle(MX.fog600)
                    }
                    .frame(width: 84, alignment: .trailing)
                }
                .padding(.vertical, 5)
            }
        }
    }

    private var watchedCard: some View {
        card {
            heading("Most watched", periodInfo.title)
            if titles.isEmpty {
                Text("Nothing watched in this period.").font(MX.body(22, .semibold)).foregroundStyle(MX.fog500)
            }
            HStack(alignment: .top, spacing: 26) {
                ForEach(Array(titles.enumerated()), id: \.offset) { i, t in
                    FocusButton(select: { openTitle(t) }) { f in
                        VStack(alignment: .leading, spacing: 10) {
                            ZStack(alignment: .topLeading) {
                                RemoteImage(url: store.imageURL(t.poster), maxPixel: 480) { MX.ink }
                                    .frame(width: 158, height: 237)
                                    .clipShape(RoundedRectangle(cornerRadius: MX.posterRadius, style: .continuous))
                                Text("\(i + 1)").font(MX.display(19, .heavy)).foregroundStyle(.white)
                                    .frame(width: 36, height: 36)
                                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.black.opacity(0.78)))
                                    .padding(8)
                            }
                            .mxFocus(f, radius: MX.posterRadius, scale: 1.07)
                            Text(t.title ?? "").font(MX.body(19, .bold)).foregroundStyle(MX.fog).lineLimit(1)
                            Text("\(t.plays ?? 0) plays").font(MX.body(17, .semibold)).monospacedDigit().foregroundStyle(MX.fog500)
                        }
                        .frame(width: 158, alignment: .leading)
                    }
                    .focused($focus, equals: .title(i))
                }
            }
            .padding(.top, 6)
        }
    }

    private func openTitle(_ t: TvStats.Title) {
        guard let rk = t.rk, !rk.isEmpty else { flash("That title is not in the library any more."); return }
        nav.path.append(.detail(rk))
    }

    // ── Downloads and requests ──────────────────────────────────────────────
    private func tidy(_ raw: String) -> String {
        var s = raw
        if let r = s.range(of: #"[. ]S\d{2}(E\d{2})?"#, options: .regularExpression) { s = String(s[..<r.lowerBound]) + " " + String(raw[r]).trimmingCharacters(in: CharacterSet(charactersIn: ". ")) }
        else if let r = s.range(of: #"[. ](19|20)\d{2}[. ]"#, options: .regularExpression) { s = String(s[..<r.lowerBound]) }
        return s.replacingOccurrences(of: ".", with: " ").replacingOccurrences(of: "_", with: " ").trimmingCharacters(in: .whitespaces)
    }

    /// One row per release, with how many pieces of it are in the queue; trouble first.
    private var downloadGroups: [DownloadGroup] {
        var order: [String] = []
        var sets: [String: [StudioDownload]] = [:]
        for d in data.downloads {
            let done = (d.pct ?? 0) >= 100
            let key = (d.title ?? "") + (d.warn == true ? "|w" : "") + (done ? "|d" : "")
            if sets[key] == nil { order.append(key) }
            sets[key, default: []].append(d)
        }
        let groups: [DownloadGroup] = order.enumerated().compactMap { i, key in
            guard let list = sets[key], let d = list.first else { return nil }
            let pct = d.pct ?? (d.warn == true ? 100 : 0)
            let state = d.warn == true ? "Needs a look" : (pct >= 100 ? "Waiting to import" : "Downloading")
            let detail = [d.instance, d.size].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
            return DownloadGroup(id: i, title: tidy(d.title ?? "Download"), state: state, detail: detail, pct: pct,
                                 color: d.warn == true ? MX.bad : (pct >= 100 ? MX.ok : MX.brand), count: list.count)
        }
        func rank(_ g: DownloadGroup) -> Int { g.state == "Needs a look" ? 0 : (g.pct < 100 ? 1 : 2) }
        return groups.sorted { rank($0) != rank($1) ? rank($0) < rank($1) : $0.pct > $1.pct }
    }

    private var downloadsCard: some View {
        let groups = downloadGroups
        return FocusButton(select: {
            if stuck.isEmpty { flash(data.downloads.isEmpty ? "The download queue is empty." : "Nothing is stalled.") }
            else { openDownloads(back: .queue) }
        }) { f in
            card {
                heading("Downloads", data.downloads.isEmpty ? "Nothing in the queue" : "\(data.downloads.count) in the queue")
                if groups.isEmpty {
                    Text("New downloads show up here as they start.").font(MX.body(22, .semibold)).foregroundStyle(MX.fog500)
                }
                ForEach(groups.prefix(4)) { g in
                    VStack(alignment: .leading, spacing: 7) {
                        HStack(spacing: 10) {
                            Text(g.title).font(MX.body(22, .bold)).foregroundStyle(MX.fog).lineLimit(1)
                            if g.count > 1 { MXBadge(text: "\(g.count) ITEMS") }
                            Spacer(minLength: 0)
                            Text("\(Int(g.pct.rounded()))%").font(MX.body(21, .heavy)).monospacedDigit().foregroundStyle(MX.fog)
                        }
                        HStack(spacing: 8) {
                            Circle().fill(g.color).frame(width: 9, height: 9)
                            Text(g.detail.isEmpty ? g.state : g.state + " · " + g.detail).font(MX.body(17, .semibold)).foregroundStyle(MX.fog500).lineLimit(1)
                        }
                        bar(g.pct / 100, g.color, height: 8)
                    }
                    .padding(.vertical, 3)
                }
                if groups.count > 4 {
                    Text("\(groups.count - 4) more").font(MX.body(19, .bold)).foregroundStyle(MX.brandSoft)
                }
            }
            .mxFocus(f, radius: 24, scale: 1.02)
        }
        .focused($focus, equals: .queue)
    }

    private var requestsCard: some View {
        let c = data.requestCounts
        let parts: [(String, Int, Color)] = [("Waiting", c["pending"] ?? pending.count, MX.warn), ("On the way", c["approved"] ?? 0, pink), ("Ready", c["available"] ?? 0, MX.ok)]
        let total = max(1, parts.reduce(0) { $0 + $1.1 })
        return card {
            heading("Requests", "\(parts.reduce(0) { $0 + $1.1 }) on the books")
            GeometryReader { g in
                HStack(spacing: 3) {
                    ForEach(Array(parts.enumerated()), id: \.offset) { _, p in
                        if p.1 > 0 {
                            RoundedRectangle(cornerRadius: 4).fill(p.2)
                                .frame(width: max(10, (g.size.width - 6) * CGFloat(p.1) / CGFloat(total)))
                        }
                    }
                    Spacer(minLength: 0)
                }
            }
            .frame(height: 12)
            HStack(spacing: 12) {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, p in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Circle().fill(p.2).frame(width: 10, height: 10)
                            Text(p.0).font(MX.body(16, .bold)).foregroundStyle(MX.fog500).lineLimit(1)
                        }
                        Text("\(p.1)").font(MX.display(38, .heavy)).monospacedDigit().foregroundStyle(MX.fog)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white.opacity(0.05)))
                }
            }
            ForEach(data.requests.prefix(3)) { r in
                HStack(spacing: 10) {
                    Circle().fill(r.pending ? MX.warn : MX.fog600).frame(width: 9, height: 9)
                    Text(r.title ?? "").font(MX.body(20, .bold)).foregroundStyle(MX.fog).lineLimit(1)
                    Spacer(minLength: 0)
                    Text(r.by ?? "").font(MX.body(17, .semibold)).foregroundStyle(MX.fog600).lineLimit(1)
                }
            }
            Text(pending.isEmpty ? "Nothing is waiting on you." : "Answer waiting requests under Needs attention.")
                .font(MX.body(18, .semibold)).foregroundStyle(MX.fog500).lineLimit(1).minimumScaleFactor(0.8)
        }
    }

    // ── Storage and system ──────────────────────────────────────────────────
    private var storage: some View {
        card {
            heading("Storage")
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(String(format: "%.1f", max(totalTB - usedTB, 0))).font(MX.display(52, .heavy)).monospacedDigit().foregroundStyle(MX.fog)
                Text("TB free").font(MX.body(24, .bold)).foregroundStyle(MX.fog400)
            }
            bar(usedShare, usedShare >= 0.92 ? MX.bad : (usedShare >= 0.8 ? MX.warn : MX.ok), height: 12)
            Text(String(format: "%.1f of %.1f TB used · %d %@", usedTB, totalTB, liveDrives.count, liveDrives.count == 1 ? "drive" : "drives"))
                .font(MX.body(20, .medium)).foregroundStyle(MX.fog500).lineLimit(1)
        }
    }

    private var system: some View {
        let up = data.services.filter { $0.ok != false }.count
        return card {
            heading("System")
            HStack(spacing: 16) {
                vital("CPU", data.vitals?.cpu)
                vital("RAM", data.vitals?.ram)
                vital("GPU", data.vitals?.gpu?.util)
            }
            HStack(spacing: 10) {
                Circle().fill(down.isEmpty ? MX.ok : MX.bad).frame(width: 11, height: 11)
                Text(down.isEmpty ? "\(up) of \(data.services.count) services answering" : "\(down.count) of \(data.services.count) services offline")
                    .font(MX.body(20, .semibold)).foregroundStyle(MX.fog400).lineLimit(1)
            }
        }
    }

    private func vital(_ label: String, _ v: Double?) -> some View {
        let c: Color = v == nil ? MX.fog500 : ((v ?? 0) >= 90 ? MX.bad : ((v ?? 0) >= 70 ? MX.warn : MX.ok))
        return VStack(alignment: .leading, spacing: 4) {
            Text(v.map { "\(Int($0.rounded()))%" } ?? "—").font(MX.display(40, .heavy)).monospacedDigit().foregroundStyle(c)
            Text(label).font(MX.body(19, .bold)).foregroundStyle(MX.fog500)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // ── Menus ───────────────────────────────────────────────────────────────
    private func openPeriod() {
        panel.present("Period", options: Self.periods.map { MXOption(id: $0.id, title: $0.title) }, selected: period,
                      onClose: { focus = .period }) { id in period = id }
    }

    private func openActions() {
        let opts = [
            MXOption(id: "rescan", title: "Refresh Library", detail: "Pick up new and changed titles", section: "Maintenance"),
            MXOption(id: "warm", title: "Warm Artwork", detail: "Fetch pictures before they are needed", section: "Maintenance"),
            MXOption(id: "recover", title: "Recover Downloads", detail: "Replace downloads that have stalled", section: "Maintenance"),
            MXOption(id: "scan", title: "Scan Files", detail: "Find titles that are on disk but not listed", section: "Maintenance"),
            MXOption(id: "stats", title: "Watch Statistics", detail: "Plays, hours and who is watching", section: "More"),
        ]
        panel.present("Actions", options: opts, onClose: { focus = .actions }) { id in
            if id == "stats" { nav.path.append(.stats); return }
            run(id)
        }
    }

    private func run(_ id: String) {
        let started: [String: String] = ["rescan": "Refreshing the library…", "warm": "Warming artwork…",
                                         "recover": "Checking downloads…", "scan": "Scanning files…"]
        note = started[id]
        Task {
            let msg = await store.studioRun(id)
            note = msg
            data = await store.studio()
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            if note == msg { note = nil }
        }
    }

    private func openDrives() {
        let opts = data.drives.filter { ($0.total ?? 0) > 0 || $0.offline == true }.enumerated().map { i, d in
            MXOption(id: "d\(i)", title: d.label ?? "Drive",
                     detail: d.offline == true ? "Offline" : String(format: "%.1f TB free of %.1f", d.free ?? 0, d.total ?? 0) + (d.trouble.map { " · " + $0 } ?? ""))
        }
        panel.present("Drives", options: opts, onClose: { focus = .tile("free") }) { _ in }
    }

    private func openDownloads(back: Field) {
        panel.present("Stalled downloads", options: [
            MXOption(id: "recover", title: "Recover them", detail: "Block the dead release and find another"),
            MXOption(id: "leave", title: "Leave them for now"),
        ], onClose: { focus = back }) { id in if id == "recover" { run("recover") } }
    }

    private func openRequest(_ r: StudioRequest, back: Field) {
        panel.present(r.title ?? "Request", options: [
            MXOption(id: "approve", title: "Approve", icon: "checkmark", detail: "Start looking for it now"),
            MXOption(id: "decline", title: "Decline", icon: "xmark", detail: "Tell \(r.by ?? "them") it will not be added"),
            MXOption(id: "leave", title: "Leave it for now"),
        ], onClose: {
            if case .request = back { focus = pending.contains(where: { $0.id == r.id }) ? back : .actions } else { focus = back }
        }) { id in
            guard id == "approve" || id == "decline" else { return }
            Task {
                let ok = await store.studioRequest(r.id, id)
                note = ok ? (id == "approve" ? "Approved. Looking for it now." : "Declined.") : "That did not go through. Try again."
                data = await store.studio()
            }
        }
    }

    private func openStream(_ s: StudioSession) {
        guard let sid = s.sessionId, !sid.isEmpty else { return }
        panel.present(s.title ?? "Now playing", options: [
            MXOption(id: "leave", title: "Leave it playing"),
            MXOption(id: "stop", title: "Stop this stream", icon: "stop.fill", detail: "Ends playback for \(s.watcher ?? "this viewer")"),
        ], selected: "leave", onClose: { focus = .stream(s.id) }) { id in
            guard id == "stop" else { return }
            Task {
                let ok = await store.studioStop(sid)
                note = ok ? "Stream stopped." : "Could not stop that stream."
                data = await store.studio()
            }
        }
    }

    private func debugScene() async {
        guard TvDebug.demo else { return }
        try? await Task.sleep(nanoseconds: 2_500_000_000)
        if TvDebug.sceneIs("studioactions") { openActions() }
        if TvDebug.sceneIs("studiorequest"), let r = pending.first { openRequest(r, back: .request(r.id)) }
        if TvDebug.sceneIs("studioperiod") { openPeriod() }
        if TvDebug.sceneIs("studiochart") { focus = .chart; cursor = max(0, series.count - 9) }
        if TvDebug.sceneIs("studiobottom") { focus = .queue }
    }
}
#endif
