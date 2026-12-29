#if os(tvOS)
import SwiftUI

// ─── Statistics (Tautulli-style, native) ─────────────────────────────────────
struct TvStatsScreen: View {
    @EnvironmentObject var store: TvStore
    @State private var period = "30d"
    @State private var stats: TvStats?
    private let periods: [(String, String)] = [("24h", "24h"), ("7d", "7d"), ("30d", "30d"), ("all", "All")]
    private let green = Color(hex: 0x34d9a0)
    private let blue = Color(hex: 0x5bb4ff)

    var body: some View {
        ZStack(alignment: .topLeading) {
            MXStage(tint: Color(hex: 0x191335), anchor: UnitPoint(x: 0.12, y: 0))
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("Statistics").font(MX.display(56, .heavy)).foregroundStyle(MX.fog)
                        Spacer()
                        MXDropdown(label: "Period", title: "Period",
                                   options: [MXOption(id: "24h", title: "Last 24 hours"), MXOption(id: "7d", title: "Last 7 days"),
                                             MXOption(id: "30d", title: "Last 30 days"), MXOption(id: "all", title: "All time")],
                                   selected: period) { period = $0 }
                    }

                    HStack(spacing: 20) {
                        tile("Plays", stats.map { "\($0.plays ?? 0)" } ?? "—", MX.brandSoft)
                        tile("Watch time", stats.map { "\(Int(($0.watchHours ?? 0).rounded())) hrs" } ?? "—", blue)
                        tile("Active users", stats.map { "\($0.activeUsers ?? 0)" } ?? "—", green)
                        tile("Most played", stats?.topTitles?.first.map { "\($0.plays ?? 0)×" } ?? "—", MX.gold)
                    }

                    if let s = stats?.series, !s.isEmpty {
                        VStack(alignment: .leading, spacing: 14) {
                            Text("Plays over time").font(MX.body(24, .bold)).foregroundStyle(.white)
                            chart(s)
                        }.padding(26).frame(maxWidth: .infinity, alignment: .leading).background(panel)
                    }

                    HStack(alignment: .top, spacing: 20) {
                        VStack(alignment: .leading, spacing: 16) {
                            Text("By library").font(MX.body(24, .bold)).foregroundStyle(.white)
                            ForEach(stats?.byLibrary ?? [], id: \.name) { libRow($0) }
                        }.padding(26).frame(maxWidth: .infinity, alignment: .leading).background(panel)
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Top users").font(MX.body(24, .bold)).foregroundStyle(.white)
                            ForEach(stats?.topUsers ?? [], id: \.name) { userRow($0) }
                        }.padding(26).frame(maxWidth: .infinity, alignment: .leading).background(panel)
                    }

                    if let t = stats?.topTitles, !t.isEmpty {
                        VStack(alignment: .leading, spacing: 16) {
                            Text("Most popular").font(MX.body(24, .bold)).foregroundStyle(.white)
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 18) { ForEach(Array(t.enumerated()), id: \.offset) { _, it in popCard(it) } }
                            }
                        }.padding(26).frame(maxWidth: .infinity, alignment: .leading).background(panel)
                    }
                    Color.clear.frame(height: 60)
                }
                .padding(.horizontal, MX.inset).padding(.top, MX.pageTop)
            }
            MXBackChip()
        }
        .ignoresSafeArea()
        .task(id: period) { stats = await store.stats(period) }
    }

    private var panel: some View { RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.white.opacity(0.05)) }

    private func tile(_ k: String, _ v: String, _ c: Color) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Circle().fill(c).frame(width: 10, height: 10)
                Text(k.uppercased()).font(MX.body(15, .bold)).foregroundStyle(.white.opacity(0.5))
            }
            Text(v).font(MX.display(40, .heavy)).foregroundStyle(.white)
        }
        .padding(22).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(.white.opacity(0.05)))
    }

    private func chart(_ s: [TvStats.Point]) -> some View {
        let maxV = max(1, s.map { $0.plays ?? 0 }.max() ?? 1)
        return HStack(alignment: .bottom, spacing: 4) {
            ForEach(Array(s.enumerated()), id: \.offset) { _, p in
                RoundedRectangle(cornerRadius: 3)
                    .fill(LinearGradient(colors: [MX.brandSoft, MX.brand], startPoint: .top, endPoint: .bottom))
                    .frame(maxWidth: .infinity)
                    .frame(height: max(6, CGFloat(p.plays ?? 0) / CGFloat(maxV) * 210))
            }
        }.frame(height: 210)
    }

    private func libRow(_ l: TvStats.Lib) -> some View {
        let maxV = max(1, (stats?.byLibrary ?? []).map { $0.plays ?? 0 }.max() ?? 1)
        return HStack(spacing: 14) {
            Text(l.name ?? "").font(MX.body(20, .semibold)).foregroundStyle(.white).frame(width: 220, alignment: .leading).lineLimit(1)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(.white.opacity(0.1))
                    Capsule().fill(LinearGradient(colors: [blue, MX.brand], startPoint: .leading, endPoint: .trailing))
                        .frame(width: max(8, g.size.width * CGFloat(l.plays ?? 0) / CGFloat(maxV)))
                }
            }.frame(height: 14)
            Text("\(l.plays ?? 0)").font(MX.body(20, .bold)).foregroundStyle(.white).frame(width: 70, alignment: .trailing)
        }
    }

    private func avatar(_ name: String?, _ size: CGFloat) -> some View {
        let n = name ?? "?"
        let initial = String(n.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased()
        let pals: [[Color]] = [[Color(hex: 0x8b6cff), Color(hex: 0xd16bff)], [Color(hex: 0x34d9a0), Color(hex: 0x2bb3d6)],
                               [Color(hex: 0xf2994a), Color(hex: 0xf2c14e)], [Color(hex: 0xff5d6c), Color(hex: 0xd16bff)],
                               [Color(hex: 0x5b8def), Color(hex: 0x8b6cff)]]
        var h = 0; for c in n.unicodeScalars { h = h &* 31 &+ Int(c.value) }
        let p = pals[abs(h) % pals.count]
        return Circle().fill(LinearGradient(colors: p, startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: size, height: size)
            .overlay(Text(initial).font(.system(size: size * 0.42, weight: .bold)).foregroundStyle(.white))
    }

    private func userRow(_ u: TvStats.User) -> some View {
        HStack(spacing: 14) {
            avatar(u.name, 44)
            VStack(alignment: .leading, spacing: 2) {
                Text(u.name ?? "").font(MX.body(20, .bold)).foregroundStyle(.white).lineLimit(1)
                Text(u.last ?? "").font(MX.body(15)).foregroundStyle(.white.opacity(0.5))
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text("\(u.plays ?? 0)").font(MX.body(22, .heavy)).foregroundStyle(.white)
                Text("\(Int((u.hours ?? 0).rounded())) hrs").font(MX.body(14)).foregroundStyle(.white.opacity(0.5))
            }
        }.padding(.vertical, 6)
    }

    private func popCard(_ t: TvStats.Title) -> some View {
        FocusButton(select: {}) { f in
            VStack(alignment: .leading, spacing: 8) {
                ZStack(alignment: .topLeading) {
                    RemoteImage(url: store.imageURL(t.poster)) { MX.ink }
                        .frame(width: 150, height: 225).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .mxFocus(f, radius: 12, scale: 1.06)
                    Text("\(t.plays ?? 0)×").font(MX.body(16, .heavy)).foregroundStyle(.white)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(Capsule().fill(MX.brand.opacity(0.9))).padding(8)
                }
                Text(t.title ?? "").font(MX.body(16, .semibold)).foregroundStyle(.white).lineLimit(1).frame(width: 150, alignment: .leading)
            }
        }
    }
}
#endif
