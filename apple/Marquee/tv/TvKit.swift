#if os(tvOS)
import SwiftUI
import UIKit
import ImageIO

// ─── Images ──────────────────────────────────────────────────────────────────
// Artwork comes from the server at full quality. A card that is 196 points wide never needs a
// 2,000-pixel poster in memory, so images are DECODED at the size they are drawn (the file on the
// server is untouched). That keeps rows smooth and stops the TV running out of memory. Loads retry
// with backoff, because the server builds some art on demand and a first request can be slow.
final class TvImgCache {
    static let shared = TvImgCache()
    private let c = NSCache<NSString, UIImage>()
    private init() { c.countLimit = 600; c.totalCostLimit = 320 * 1024 * 1024 }
    static func key(_ url: URL, _ px: Int?) -> NSString { "\(url.absoluteString)|\(px ?? 0)" as NSString }
    func image(_ url: URL, _ px: Int?) -> UIImage? { c.object(forKey: TvImgCache.key(url, px)) }
    func set(_ img: UIImage, _ url: URL, _ px: Int?) {
        let cost = Int(img.size.width * img.scale * img.size.height * img.scale * 4)
        c.setObject(img, forKey: TvImgCache.key(url, px), cost: cost)
    }
}

enum TvImageLoader {
    // Pictures and logos travel on separate connections. A logo the server has not made before
    // can take seconds; on shared connections a row of those held up every poster and backdrop
    // queued behind them.
    private static func session(_ perHost: Int) -> URLSession {
        let c = URLSessionConfiguration.default
        c.httpMaximumConnectionsPerHost = perHost
        c.urlCache = URLCache.shared
        c.requestCachePolicy = .useProtocolCachePolicy
        return URLSession(configuration: c)
    }
    private static let pictures = session(10)
    private static let logos = session(4)

    /// Runs off the main thread (nonisolated async), so decoding never stalls focus movement.
    static func load(_ url: URL, maxPixel: Int?, logo: Bool = false) async -> UIImage? {
        for attempt in 0..<3 {
            if Task.isCancelled { return nil }
            do {
                var req = URLRequest(url: url)
                req.timeoutInterval = 25
                let (data, resp) = try await (logo ? logos : pictures).data(for: req)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                if code == 200, let ui = decode(data, maxPixel: maxPixel) { return ui }
                if code == 404 || code == 403 { return nil }
            } catch { }
            try? await Task.sleep(nanoseconds: 400_000_000 * UInt64(attempt + 1))
        }
        return nil
    }

    static func decode(_ data: Data, maxPixel: Int?) -> UIImage? {
        guard let maxPixel else { return UIImage(data: data) }
        let srcOpts = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let src = CGImageSourceCreateWithData(data as CFData, srcOpts) else { return UIImage(data: data) }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return UIImage(data: data) }
        return UIImage(cgImage: cg)
    }
}

struct RemoteImage<P: View>: View {
    let url: URL?
    var contentMode: ContentMode = .fill
    var maxPixel: Int? = nil
    @ViewBuilder var placeholder: () -> P
    @State private var img: UIImage?
    @State private var shown: URL?

    var body: some View {
        ZStack {
            if let ui = (shown == url ? img : nil) ?? url.flatMap({ TvImgCache.shared.image($0, maxPixel) }) {
                Image(uiImage: ui).resizable().aspectRatio(contentMode: contentMode)
            } else {
                placeholder()
            }
        }
        .task(id: url) { await load() }
    }

    private func load() async {
        guard let url else { img = nil; shown = nil; return }
        if let cached = TvImgCache.shared.image(url, maxPixel) { img = cached; shown = url; return }
        if let ui = await TvImageLoader.load(url, maxPixel: maxPixel) {
            TvImgCache.shared.set(ui, url, maxPixel)
            if !Task.isCancelled { img = ui; shown = url }
        }
    }
}

// ─── Focus scaffolding ───────────────────────────────────────────────────────
// Every focusable thing is a Button with this style, so the system never draws its own focus
// platter and the label decides how focus looks.
struct MXPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.86 : 1)
            .animation(.easeOut(duration: 0.1), value: configuration.isPressed)
    }
}

private struct LabelReader<Label: View>: View {
    @Environment(\.isFocused) private var focused
    let onFocus: () -> Void
    @ViewBuilder let label: (Bool) -> Label
    var body: some View {
        label(focused).onChange(of: focused) { _, f in if f { onFocus() } }
    }
}

struct FocusButton<Label: View>: View {
    let select: () -> Void
    var onFocus: () -> Void = {}
    @ViewBuilder let label: (Bool) -> Label
    var body: some View {
        Button(action: select) { LabelReader(onFocus: onFocus, label: label) }
            .buttonStyle(MXPressStyle())
    }
}

struct FocusCard<Menu: View, Label: View>: View {
    let select: () -> Void
    var onFocus: () -> Void = {}
    @ViewBuilder var menu: () -> Menu
    @ViewBuilder var label: (Bool) -> Label
    var body: some View {
        Button(action: select) { LabelReader(onFocus: onFocus, label: label) }
            .buttonStyle(MXPressStyle())
            .contextMenu { menu() }
    }
}

// The one focus treatment for artwork: a white ring just outside the art, a small lift, a soft
// neutral shadow. Never a coloured glow that bleeds onto the neighbours.
struct MXFocus: ViewModifier {
    let focused: Bool
    var radius: CGFloat
    var scale: CGFloat = 1.07
    func body(content: Content) -> some View {
        content
            .overlay {
                RoundedRectangle(cornerRadius: radius + 5, style: .continuous)
                    .strokeBorder(Color.white, lineWidth: 5)
                    .padding(-5)
                    .opacity(focused ? 1 : 0)
            }
            .scaleEffect(focused ? scale : 1)
            .shadow(color: .black.opacity(focused ? 0.6 : 0), radius: focused ? 30 : 0, y: focused ? 18 : 0)
            .animation(.easeOut(duration: 0.18), value: focused)
            .zIndex(focused ? 20 : 0)
    }
}

// The same idea for pills and round buttons. A control that is already white (Play, the active
// tab) gets a translucent halo, because a white ring on white would not show.
struct MXControlFocus: ViewModifier {
    let focused: Bool
    var onWhite = false
    var scale: CGFloat = 1.06
    func body(content: Content) -> some View {
        content
            .overlay {
                Capsule()
                    .strokeBorder(Color.white.opacity(onWhite ? 0.3 : 1), lineWidth: onWhite ? 6 : 4)
                    .padding(onWhite ? -6 : -4)
                    .opacity(focused ? 1 : 0)
            }
            .scaleEffect(focused ? scale : 1)
            .shadow(color: .black.opacity(focused ? 0.55 : 0), radius: focused ? 26 : 0, y: focused ? 14 : 0)
            .animation(.easeOut(duration: 0.18), value: focused)
    }
}

extension View {
    func mxFocus(_ focused: Bool, radius: CGFloat, scale: CGFloat = 1.07) -> some View {
        modifier(MXFocus(focused: focused, radius: radius, scale: scale))
    }
    func mxControlFocus(_ focused: Bool, onWhite: Bool = false, scale: CGFloat = 1.06) -> some View {
        modifier(MXControlFocus(focused: focused, onWhite: onWhite, scale: scale))
    }
}

// ─── Controls ────────────────────────────────────────────────────────────────
/// A hero action (Play, My List, More Info). Always 68 high.
struct MXActionLabel: View {
    let title: String
    var icon: String? = nil
    var primary = false
    let focused: Bool
    var body: some View {
        HStack(spacing: 12) {
            if let icon { Image(systemName: icon).font(.system(size: primary ? 24 : 22, weight: .bold)) }
            Text(title).lineLimit(1)
        }
        .font(MX.body(primary ? 28 : 26, primary ? .heavy : .bold))
        .foregroundStyle(primary ? MX.stage : MX.fog)
        .padding(.horizontal, primary ? 46 : 34)
        .frame(height: MX.heroH)
        .background(Capsule().fill(primary ? AnyShapeStyle(Color.white) : AnyShapeStyle(MX.fill)))
        .overlay { if !primary { Capsule().strokeBorder(Color.white.opacity(0.12), lineWidth: 1) } }
        .mxControlFocus(focused, onWhite: primary)
    }
}

/// A dropdown's closed state: muted label, current value, chevron. Always 60 high (68 beside
/// hero buttons). The only way a screen offers a choice between more than two things.
struct MXDropdownLabel: View {
    var label: String? = nil
    let value: String
    let focused: Bool
    var height: CGFloat = MX.controlH
    var chevron = true
    var body: some View {
        HStack(spacing: 12) {
            if let label, !label.isEmpty {
                Text(label).font(MX.body(height > 60 ? 25 : 23, .semibold)).foregroundStyle(MX.fog500)
            }
            Text(value).lineLimit(1)
            if chevron { Image(systemName: "chevron.down").font(.system(size: 17, weight: .heavy)) }
        }
        .font(MX.body(height > 60 ? 25 : 23, .bold))
        .foregroundStyle(MX.fog)
        .padding(.horizontal, 26)
        .frame(height: height)
        .background(Capsule().fill(MX.fill))
        .overlay { Capsule().strokeBorder(Color.white.opacity(0.12), lineWidth: 1) }
        .mxControlFocus(focused, scale: 1.04)
    }
}

/// A small status pill. Always 32 high with centred text.
struct MXBadge: View {
    let text: String
    var fg: Color = MX.fog400
    var bg: Color = MX.fill
    var body: some View {
        Text(text)
            .font(MX.body(15, .heavy)).tracking(0.6)
            .foregroundStyle(fg)
            .lineLimit(1)
            .padding(.horizontal, 13)
            .frame(height: MX.badgeH)
            .background(Capsule().fill(bg))
    }
}

/// A profile's round avatar: its colour as a gradient, with the first letter of the name.
struct MXAvatar: View {
    let name: String
    let color: Color
    var size: CGFloat = 52
    var body: some View {
        Text(String(name.prefix(1)).uppercased())
            .font(MX.display(size * 0.43, .heavy))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Circle().fill(LinearGradient(colors: [color, color.lightened(0.34)], startPoint: .topLeading, endPoint: .bottomTrailing)))
    }
}

// ─── The side panel (every dropdown and menu opens this) ─────────────────────
struct MXOption: Identifiable, Hashable {
    let id: String
    let title: String
    var icon: String? = nil
    var detail: String? = nil
    var section: String? = nil      // options that share a section sit under one small heading
}

@MainActor
final class TvPanelModel: ObservableObject {
    struct Sheet: Identifiable {
        let id = UUID()
        let title: String
        let options: [MXOption]
        let selected: String?
        let checked: Set<String>    // a panel with sections ticks one option in each
        let onClose: () -> Void
        let pick: (String) -> Void
    }
    @Published var sheet: Sheet?

    func present(_ title: String, options: [MXOption], selected: String? = nil, checked: Set<String> = [],
                 onClose: @escaping () -> Void = {}, pick: @escaping (String) -> Void) {
        withAnimation(.easeOut(duration: 0.22)) {
            sheet = Sheet(title: title, options: options, selected: selected, checked: checked, onClose: onClose, pick: pick)
        }
    }
    func dismiss() { close(nil) }
    func choose(_ id: String) { close(id) }

    private func close(_ picked: String?) {
        guard let s = sheet else { return }
        withAnimation(.easeOut(duration: 0.18)) { sheet = nil }
        if let picked { s.pick(picked) }
        // hand focus back to whatever opened the panel, once the page underneath is live again
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { s.onClose() }
    }
}

struct TvPanelOverlay: View {
    @EnvironmentObject var panel: TvPanelModel
    let sheet: TvPanelModel.Sheet
    @FocusState private var focus: String?

    private var start: String? { sheet.selected ?? sheet.options.first?.id }

    var body: some View {
        ZStack(alignment: .trailing) {
            Color.black.opacity(0.58)
            VStack(alignment: .leading, spacing: 20) {
                Text(sheet.title)
                    .font(MX.display(36, .bold)).foregroundStyle(MX.fog)
                    .padding(.horizontal, 24)
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(spacing: 8) {
                        ForEach(Array(sheet.options.enumerated()), id: \.element.id) { i, o in
                            if let s = o.section, i == 0 || sheet.options[i - 1].section != s {
                                Text(s.uppercased())
                                    .font(MX.body(17, .heavy)).tracking(2.2).foregroundStyle(MX.fog600)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.leading, 24).padding(.top, i == 0 ? 0 : 22).padding(.bottom, 4)
                            }
                            row(o)
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 14)
                }
                .scrollClipDisabled()
            }
            .padding(.top, 96).padding(.bottom, 70).padding(.horizontal, 26)
            .frame(width: 620)
            .frame(maxHeight: .infinity, alignment: .top)
            .background(Color(hex: 0x100f18).opacity(0.97))
            .overlay(alignment: .leading) { Rectangle().fill(MX.hairline).frame(width: 1) }
            .focusSection()
        }
        .ignoresSafeArea()
        .defaultFocus($focus, start)
        .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { focus = start } }
        .onExitCommand { panel.dismiss() }
    }

    private func row(_ o: MXOption) -> some View {
        let on = o.id == sheet.selected || sheet.checked.contains(o.id)
        return FocusButton(select: { panel.choose(o.id) }) { f in
            HStack(spacing: 18) {
                if let icon = o.icon {
                    Image(systemName: icon).font(.system(size: 24, weight: .bold)).frame(width: 34)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(o.title).font(MX.body(26, .bold)).lineLimit(1)
                    if let d = o.detail {
                        Text(d).font(MX.body(19, .semibold)).foregroundStyle(f ? MX.stage.opacity(0.62) : MX.fog500).lineLimit(1)
                    }
                }
                Spacer(minLength: 12)
                if on { Image(systemName: "checkmark").font(.system(size: 22, weight: .heavy)) }
            }
            .foregroundStyle(f ? MX.stage : MX.fog)
            .padding(.horizontal, 24)
            .frame(height: o.detail == nil ? 68 : 84)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(f ? AnyShapeStyle(Color.white) : (on ? AnyShapeStyle(MX.fill) : AnyShapeStyle(Color.clear))))
            .scaleEffect(f ? 1.025 : 1)
            .shadow(color: .black.opacity(f ? 0.45 : 0), radius: f ? 20 : 0, y: f ? 10 : 0)
            .animation(.easeOut(duration: 0.16), value: f)
        }
        .focused($focus, equals: o.id)
    }
}

/// A dropdown: the closed pill plus the side panel it opens. Focus returns to the pill afterwards.
struct MXDropdown: View {
    var label: String? = nil
    let title: String
    let options: [MXOption]
    let selected: String
    var height: CGFloat = MX.controlH
    let pick: (String) -> Void
    @EnvironmentObject var panel: TvPanelModel
    @FocusState private var me: Bool

    var body: some View {
        FocusButton(select: {
            panel.present(title, options: options, selected: selected, onClose: { me = true }, pick: pick)
        }) { f in
            MXDropdownLabel(label: label, value: options.first(where: { $0.id == selected })?.title ?? "", focused: f, height: height)
        }
        .focused($me)
    }
}

/// Where Back goes, top left of a pushed page. The remote's Back button does the same thing.
struct MXBackChip: View {
    var title: String? = nil            // a page that is not pushed (Search) says where it returns to
    var action: (() -> Void)? = nil
    @EnvironmentObject var nav: TvNavModel
    @State private var label = "Back"
    var body: some View {
        FocusButton(select: {
            if let action { action() } else if !nav.path.isEmpty { nav.path.removeLast() }
        }) { f in
            HStack(spacing: 10) {
                Image(systemName: "chevron.left").font(.system(size: 18, weight: .heavy))
                Text(label).lineLimit(1)
            }
            .font(MX.body(22, .bold))
            .foregroundStyle(MX.fog300)
            .padding(.horizontal, 24)
            .frame(height: MX.tabH)
            .background(Capsule().fill(MX.fill))
            .overlay { Capsule().strokeBorder(Color.white.opacity(0.12), lineWidth: 1) }
            .mxControlFocus(f)
        }
        .accessibilityIdentifier("back-chip")
        .padding(.leading, MX.inset).padding(.top, 54)
        .frame(width: MX.screenW, alignment: .leading)      // reachable with Up from any button below
        .focusSection()
        .onAppear {
            if let title { label = title } else if nav.path.count <= 1 { label = nav.rootTitle }
        }
    }
}

extension View {
    /// Flips a dark logo to white when asked; otherwise leaves the picture alone.
    @ViewBuilder func colorInvert(_ on: Bool) -> some View {
        if on { self.colorInvert() } else { self }
    }
}

// ─── Shared backgrounds ──────────────────────────────────────────────────────
/// The resting page background: near-black with one soft glow from the top, tinted per screen.
struct MXStage: View {
    var tint: Color = Color(hex: 0x1c1638)
    var anchor: UnitPoint = UnitPoint(x: 0.2, y: 0)
    var body: some View {
        ZStack {
            MX.stage
            RadialGradient(colors: [tint, tint.opacity(0)], center: anchor, startRadius: 0, endRadius: 1150)
        }
        .ignoresSafeArea()
    }
}
#endif
