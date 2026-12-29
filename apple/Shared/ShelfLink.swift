import Foundation
import Security

/// The one thing the Apple TV app shares with its Top Shelf helper: where the server is, and a
/// pass that is good only for the Top Shelf feed of the profile that is signed in. The helper
/// runs outside the app and cannot see the app's settings, so this lives in a keychain group
/// that both of them can read.
enum ShelfLink {
    struct Link: Codable, Equatable {
        let origin: String
        let token: String
    }

    private static let service = "marquee.topshelf"
    private static let account = "link"

    /// "<team>.com.example.marquee.shared", filled in at build time. A build that was not
    /// signed (the simulator build check) has no team in front, and then no group is used.
    private static var group: String? {
        guard let g = Bundle.main.object(forInfoDictionaryKey: "MarqueeKeychainGroup") as? String,
              !g.isEmpty, !g.hasPrefix("com."), !g.hasPrefix(".") else { return nil }
        return g
    }

    private static var base: [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    /// Stores the link, or removes it when given nil (signed out).
    @discardableResult
    static func save(_ link: Link?) -> Bool {
        SecItemDelete(base as CFDictionary)
        guard let link, let data = try? JSONEncoder().encode(link) else { return true }
        var q = base
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func load() -> Link? {
        var q = base
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode(Link.self, from: data)
    }
}
