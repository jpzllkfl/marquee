#if os(tvOS)
import SwiftUI
import UIKit
import CoreText

// ─── Marquee TV design system ────────────────────────────────────────────────
// One source of truth for colour, type and control sizes, taken from the signed-off design
// (Nov 17 2026). Rules that every screen follows:
//   • one control height (60), one hero-button height (68), one badge height (32)
//   • one fill for buttons, dropdowns and text boxes (white 12%)
//   • focus is always the same: a small scale, a white ring, a soft drop shadow
//   • dropdowns instead of rows of selector buttons
// Pages are drawn on a canvas a little larger than the TV and shrunk to fit (`mxCanvas`), so every
// picture, word and gap is smaller by the same amount and nothing falls out of proportion. The
// player and the full-screen trailer are drawn at the TV's own size.
enum MX {
    // Canvas
    static let fullW: CGFloat = 1920                // the TV itself
    static let fullH: CGFloat = 1080
    static let screenW: CGFloat = 2080              // the page canvas (everything reads about 8% smaller)
    static let screenH: CGFloat = 1170
    static let inset: CGFloat = 88                  // left/right page margin
    static let contentW: CGFloat = screenW - 2 * inset
    // Walls of posters: seven across, filling the page from margin to margin
    static let wallW: CGFloat = 239
    static let wallGap: CGFloat = 38
    static let wallCols = Array(repeating: GridItem(.fixed(wallW), spacing: wallGap), count: 7)
    static let navTop: CGFloat = 44                 // top bar offset
    static let pageTop: CGFloat = 150               // first content line under the top bar

    // Palette
    static let stage     = Color(hex: 0x05050a)     // page background
    static let ink       = Color(hex: 0x14131c)     // card / image placeholder
    static let brand     = Color(hex: 0x8b6cff)     // accent (progress, active marks)
    static let brandSoft = Color(hex: 0xc9b8ff)     // eyebrow labels
    static let gold      = Color(hex: 0xf5c451)     // ratings
    static let ok        = Color(hex: 0x5fe3b4)
    static let warn      = Color(hex: 0xf2c14e)
    static let bad       = Color(hex: 0xff5d6c)
    static let fog       = Color(hex: 0xf4f2fa)     // primary text
    static let fog300    = Color(hex: 0xd9d5e6)     // secondary text
    static let fog400    = Color(hex: 0xc7c2d8)
    static let fog500    = Color(hex: 0xa9a4bd)     // muted text
    static let fog600    = Color(hex: 0x8f8aa3)     // faint text
    static let fill      = Color.white.opacity(0.12) // every button / dropdown / text box
    static let fillLow   = Color.white.opacity(0.06)
    static let hairline  = Color.white.opacity(0.10)

    // Controls
    static let controlH: CGFloat = 60
    static let heroH: CGFloat = 68
    static let badgeH: CGFloat = 32
    static let tabH: CGFloat = 52

    // Shape
    static let posterRadius: CGFloat = 14
    static let cardRadius: CGFloat = 18
    static let bannerRadius: CGFloat = 24

    // Poster sizes
    static let posterW: CGFloat = 196
    static let posterH: CGFloat = 294
    static let cineW: CGFloat = 416                 // wide (16:9) card
    static let cineH: CGFloat = 234

    static let seed = Color(red: 110/255, green: 86/255, blue: 190/255) // default ambient

    // Type — Sora for display, Manrope for text (the same faces as the web app). The static
    // weights ship in the bundle; if one is ever missing the system face is used instead.
    static func display(_ size: CGFloat, _ w: Font.Weight = .bold) -> Font {
        MXFonts.font("Sora", weight: w, size: size, fallbackDesign: .default)
    }
    static func body(_ size: CGFloat, _ w: Font.Weight = .medium) -> Font {
        MXFonts.font("Manrope", weight: w, size: size, fallbackDesign: .default)
    }
}

extension View {
    /// Draws a page on Marquee's canvas and fits it to the TV exactly.
    func mxCanvas() -> some View {
        frame(width: MX.screenW, height: MX.screenH)
            .scaleEffect(MX.fullW / MX.screenW)
            .frame(width: MX.fullW, height: MX.fullH)
            .ignoresSafeArea()
    }
}

enum MXFonts {
    private static var registered = false
    private static var available: Set<String> = []

    /// Register every bundled .ttf once (no Info.plist bookkeeping, works wherever Xcode puts them).
    static func register() {
        guard !registered else { return }
        registered = true
        let urls = Bundle.main.urls(forResourcesWithExtension: "ttf", subdirectory: nil) ?? []
        for u in urls {
            CTFontManagerRegisterFontsForURL(u as CFURL, .process, nil)
            available.insert(u.deletingPathExtension().lastPathComponent)
        }
    }

    private static func suffix(_ family: String, _ w: Font.Weight) -> String {
        if w == .heavy || w == .black { return "ExtraBold" }
        if w == .bold { return "Bold" }
        if family == "Sora" { return "SemiBold" }
        if w == .semibold { return "SemiBold" }
        return "Medium"
    }

    static func font(_ family: String, weight: Font.Weight, size: CGFloat, fallbackDesign: Font.Design) -> Font {
        register()
        let name = family + "-" + suffix(family, weight)
        if available.contains(name) { return Font.custom(name, fixedSize: size) }
        return .system(size: size, weight: weight, design: fallbackDesign)
    }
}

extension Color {
    init(hex: UInt, alpha: Double = 1) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xff) / 255,
                  green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255,
                  opacity: alpha)
    }
    init?(cssHex: String?) {
        guard var s = cssHex else { return nil }
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt(s, radix: 16) else { return nil }
        self.init(hex: v)
    }
    /// The same colour, moved toward white — used for the second stop of avatar gradients.
    func lightened(_ amount: Double) -> Color {
        let ui = UIColor(self)
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard ui.getRed(&r, green: &g, blue: &b, alpha: &a) else { return self }
        let t = CGFloat(amount)
        return Color(.sRGB, red: Double(r + (1 - r) * t), green: Double(g + (1 - g) * t), blue: Double(b + (1 - b) * t), opacity: Double(a))
    }
}

// Runtime helpers
func msToMinutes(_ ms: Double?) -> String? {
    guard let ms, ms > 0 else { return nil }
    let m = Int((ms / 1000 / 60).rounded())
    if m >= 60 { return "\(m/60)h \(m%60)m" }
    return "\(m)m"
}

/// The remote-hint strip older screens placed bottom-right. The new design has no on-screen
/// hints (the focus ring already says where you are), so this now draws nothing.
struct RemoteHint: View {
    var text: String = ""
    var body: some View { EmptyView() }
}

// ─── Simulator-only hooks ────────────────────────────────────────────────────
// The build check boots the app in the Apple TV simulator with canned data and a named scene,
// then takes a screenshot, so layout is looked at before a build reaches a real TV. None of this
// exists in a device build.
enum TvDebug {
    #if targetEnvironment(simulator)
    static let demoDir: String? = ProcessInfo.processInfo.environment["MARQUEE_DEMO_DIR"]
    static let scene: String = ProcessInfo.processInfo.environment["MARQUEE_SCENE"] ?? ""
    /// Links to follow after launch, as if the Top Shelf had asked for them (space separated).
    static let links: [String] = (ProcessInfo.processInfo.environment["MARQUEE_LINK"] ?? "").split(separator: " ").map(String.init)
    #else
    static let demoDir: String? = nil
    static let scene: String = ""
    static let links: [String] = []
    #endif
    static var demo: Bool { demoDir != nil }
    /// Screenshot scenes hold the player still. The remote-control test ("playertest") lets it
    /// run exactly as it does on a TV.
    static var frozen: Bool { demo && !scene.hasPrefix("playertest") && !scene.hasPrefix("run") }
    static func sceneIs(_ s: String) -> Bool { scene == s || scene.hasPrefix(s + ":") }
    static var sceneArg: String? {
        guard let i = scene.firstIndex(of: ":") else { return nil }
        return String(scene[scene.index(after: i)...])
    }
}
#endif
