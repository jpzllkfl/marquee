#if os(iOS)
import UIKit
import UserNotifications

// Notifications for the iPhone/iPad app.
//
// The web app inside the app has the on/off switch and the list of what to be told about. It
// asks through the same bridge the native player uses (see WebApp.swift). This file does the
// part only an installed app can do: ask iOS for permission, get this device's address at
// Apple's push service, and open the right page when a notification is tapped. The server
// sends to that address; nothing else about the device leaves the phone.

final class PushCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushCenter()

    private let tokenKey = "marquee.push.token"
    private var waiting: [(String?) -> Void] = []

    /// The address Apple last gave this device, as the server wants it (hex).
    var token: String? {
        get { UserDefaults.standard.string(forKey: tokenKey) }
        set { UserDefaults.standard.set(newValue, forKey: tokenKey) }
    }

    /// Which of Apple's two services this build is known to: TestFlight and App Store builds use
    /// the real one, a build run straight from Xcode uses the test one.
    static var environment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    // ---- permission and the device's address ----

    /// "authorized", "denied" or "notDetermined" (never asked).
    func state() async -> String {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: return "authorized"
        case .denied: return "denied"
        default: return "notDetermined"
        }
    }

    /// Asks the person (the first time only; iOS remembers the answer), then gets the address.
    @MainActor
    func enable() async -> (state: String, token: String?) {
        let granted = (try? await UNUserNotificationCenter.current()
            .requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        guard granted else { return (await state(), nil) }
        return ("authorized", await register())
    }

    /// Asks Apple for this device's address. Answers with the saved one if Apple does not reply
    /// (no connection, or a simulator).
    @MainActor
    func register() async -> String? {
        await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            waiting.append { done.resume(returning: $0) }
            UIApplication.shared.registerForRemoteNotifications()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 12_000_000_000)
                self.finish(nil)
            }
        }
    }

    /// Apple answered (or did not). Everyone waiting gets the address once.
    @MainActor
    func finish(_ fresh: String?) {
        if let fresh, !fresh.isEmpty { token = fresh }
        let callers = waiting
        waiting = []
        for call in callers { call(fresh ?? token) }
    }

    /// At launch: if notifications are already allowed, ask Apple again, because the address can
    /// change (after a restore, or a reinstall). The web app picks the new one up when it starts.
    @MainActor
    func refreshAtLaunch() {
        Task { @MainActor in
            if await state() == "authorized" { _ = await register() }
        }
    }

    // ---- a notification was tapped ----

    /// Set by the web view while it is on screen.
    var onOpen: ((String) -> Void)?
    /// A page to open, kept until the web view is ready for it (the app was closed when tapped).
    private(set) var pendingPath: String?

    /// Only a path inside Marquee, made of ordinary address characters.
    static func safePath(_ raw: String?) -> String? {
        guard let raw, raw.hasPrefix("/"), !raw.hasPrefix("//"), raw.count < 300 else { return nil }
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/_-?=&.%:~")
        return raw.unicodeScalars.allSatisfy { allowed.contains($0) } ? raw : nil
    }

    @MainActor
    func open(_ raw: String?) {
        guard let path = PushCenter.safePath(raw) else { return }
        if let onOpen { onOpen(path) } else { pendingPath = path }
    }

    @MainActor
    func takePending() -> String? {
        let p = pendingPath
        pendingPath = nil
        return p
    }

    // Show the notification even while Marquee is open.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let path = response.notification.request.content.userInfo["url"] as? String
        Task { @MainActor in PushCenter.shared.open(path) }
        completionHandler()
    }
}

/// iOS hands the device's address (or the reason there is none) to the app's delegate.
final class MarqueeAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = PushCenter.shared
        PushCenter.shared.refreshAtLaunch()
        Task { @MainActor in DownloadCenter.shared.wake() }       // carry on any download left half-way
        return true
    }

    /// iOS woke the app because downloads finished (or need attention) while it was closed.
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        guard identifier == DownloadCenter.sessionId else { completionHandler(); return }
        Task { @MainActor in
            DownloadCenter.shared.backgroundDone = completionHandler
            DownloadCenter.shared.wake()
        }
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in PushCenter.shared.finish(hex) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in PushCenter.shared.finish(nil) }
    }
}
#endif
