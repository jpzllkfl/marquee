import Foundation

// ─── Models (match the server's JSON) ───────────────────────────────────────
struct MItem: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let poster: String?
    let kind: String?
    let year: Int?
    let progress: Double?
}
struct MRow: Codable, Identifiable {
    let id: String
    let title: String
    let items: [MItem]
    let kind: String?
}
struct HomeResponse: Codable { let rows: [MRow] }
struct Profile: Codable, Identifiable { let id: String; let name: String; let kid: Bool? }
struct ProfilesResponse: Codable { let profiles: [Profile] }
struct CastToken: Codable { let token: String }

// ─── Server connection + API ─────────────────────────────────────────────────
@MainActor
final class ServerStore: ObservableObject {
    @Published var baseURL = UserDefaults.standard.string(forKey: "baseURL") ?? ""
    @Published var loggedIn = false
    @Published var connecting = false
    @Published var error: String?

    private var storedPin: String { UserDefaults.standard.string(forKey: "pin") ?? "" }

    /// The server's web root, for loading the real Marquee UI in a web view (iOS/iPadOS).
    var webURL: URL? {
        var b = baseURL.trimmingCharacters(in: .whitespaces)
        if b.isEmpty { return nil }
        if !b.hasPrefix("http") {
            // Bare IPs/LAN addresses are almost always plain http; hostnames (the tunnel) are https.
            let host = String(b.split(separator: "/").first ?? Substring(b))
            let hostOnly = String(host.split(separator: ":").first ?? Substring(host))
            let parts = hostOnly.split(separator: ".")
            let isIP = parts.count == 4 && parts.allSatisfy { Int($0) != nil }
            b = (isIP ? "http://" : "https://") + b
        }
        if b.hasSuffix("/") { b.removeLast() }
        return URL(string: b)
    }

    func setBase(_ s: String) {
        baseURL = s.trimmingCharacters(in: .whitespaces)
        UserDefaults.standard.set(baseURL, forKey: "baseURL")
    }

    func clearBase() {
        baseURL = ""
        loggedIn = false
        UserDefaults.standard.removeObject(forKey: "baseURL")
    }

    func url(_ path: String) -> URL? {
        var b = baseURL.trimmingCharacters(in: .whitespaces)
        if b.isEmpty { return nil }
        if !b.hasPrefix("http") { b = "http://" + b }
        if b.hasSuffix("/") { b.removeLast() }
        return URL(string: b + path)
    }

    func connect(base: String, pin: String) async {
        connecting = true; error = nil
        baseURL = base
        UserDefaults.standard.set(base, forKey: "baseURL")
        UserDefaults.standard.set(pin, forKey: "pin")
        await login(pin: pin)
        connecting = false
    }

    func restore() async {
        guard !loggedIn, !baseURL.isEmpty, !storedPin.isEmpty else { return }
        await login(pin: storedPin)
    }

    func logout() {
        loggedIn = false
        UserDefaults.standard.removeObject(forKey: "pin")
    }

    private func login(pin: String) async {
        guard let u = url("/api/login") else { error = "Enter a valid server address"; return }
        var req = URLRequest(url: u)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["pin": pin])
        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            if (obj?["ok"] as? Bool) == true {
                await selectProfile()
                loggedIn = true
                error = nil
            } else {
                error = "Incorrect PIN"
            }
        } catch {
            self.error = "Couldn't reach the server"
        }
    }

    private func selectProfile() async {
        guard let u = url("/api/profiles") else { return }
        guard let (data, _) = try? await URLSession.shared.data(from: u),
              let p = try? JSONDecoder().decode(ProfilesResponse.self, from: data) else { return }
        let target = p.profiles.first(where: { !($0.kid ?? false) }) ?? p.profiles.first
        guard let t = target, let su = url("/api/profiles/select") else { return }
        var req = URLRequest(url: su)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["id": t.id])
        _ = try? await URLSession.shared.data(for: req)
    }

    func home() async -> [MRow] {
        guard let u = url("/api/home"),
              let (data, _) = try? await URLSession.shared.data(from: u),
              let res = try? JSONDecoder().decode(HomeResponse.self, from: data) else { return [] }
        return res.rows
    }

    /// A playable HLS URL, authorized with a short-lived stream token (no cookie needed).
    func streamURL(for id: String) async -> URL? {
        guard let u = url("/api/casttoken?id=\(id)"),
              let (data, _) = try? await URLSession.shared.data(from: u),
              let tok = try? JSONDecoder().decode(CastToken.self, from: data).token else { return nil }
        return url("/hls/\(id)/master_a0.m3u8?st=\(tok)")
    }
}
