import SwiftUI

// Marquee — native iOS / tvOS client. Connects to the user's own Marquee server
// (the Python server in this repo) over its HTTP API and plays via AVPlayer/HLS.

@main
struct MarqueeApp: App {
    #if os(iOS)
    // iPhone/iPad: receives the device's notification address from iOS (see PushCenter.swift).
    @UIApplicationDelegateAdaptor(MarqueeAppDelegate.self) private var appDelegate
    #endif
    @StateObject private var store = ServerStore()
    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .preferredColorScheme(.dark)
        }
    }
}

struct RootView: View {
    @EnvironmentObject var store: ServerStore
    var body: some View {
        #if os(iOS)
        // iPhone/iPad: the real Marquee web app, full-screen.
        IOSWebRoot()
        #else
        // tvOS: the native 10-foot Marquee experience.
        TvAppRoot()
        #endif
    }
}
