#if os(iOS)
import AVKit
import SwiftUI
import WebKit

// On iPhone/iPad we render the REAL Marquee experience by loading the server's
// web app full-screen (Aurora UI, player, Studio — everything). tvOS has no web
// view, so it uses the native views instead (see Views.swift).

// ─── Full-screen host ────────────────────────────────────────────────────────
struct IOSWebRoot: View {
    @EnvironmentObject var store: ServerStore
    @State private var addr = ""

    var body: some View {
        if let u = store.webURL {
            WebScreen(url: u)
        } else {
            connect
        }
    }

    private var connect: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 22) {
                Text("Marquee")
                    .font(.system(size: 54, weight: .black, design: .rounded))
                    .foregroundStyle(.white)
                Text("Connect to your server")
                    .foregroundStyle(.white.opacity(0.6))

                TextField("", text: $addr, prompt: Text("your-server-address").foregroundColor(.white.opacity(0.4)))
                    .foregroundStyle(.white)
                    .textContentType(.URL)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .keyboardType(.URL)
                    .submitLabel(.go)
                    .onSubmit { commit() }
                    .padding()
                    .background(Color.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))

                Button(action: commit) {
                    Text("Open Marquee").frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.borderedProminent)
                .disabled(addr.trimmingCharacters(in: .whitespaces).isEmpty)

                Text("e.g. marquee.example.com — or 192.168.1.10:3200 on your network.")
                    .font(.caption2)
                    .foregroundStyle(.white.opacity(0.4))
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: 520)
            .padding(40)
        }
        .onAppear { if addr.isEmpty { addr = store.baseURL } }
    }

    private func commit() {
        let v = addr.trimmingCharacters(in: .whitespaces)
        if !v.isEmpty { store.setBase(v) }
    }
}

// ─── The web view screen (loading / error / escape hatch) ────────────────────
@MainActor
struct WebScreen: View {
    let url: URL
    @EnvironmentObject var store: ServerStore
    @State private var loading = true
    @State private var errorText: String?
    @State private var reload = 0
    @State private var showControls = false
    @State private var showDownloads = false
    @ObservedObject private var downloads = DownloadCenter.shared

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            WebViewRep(
                url: url,
                reload: reload,
                onStart: { loading = true; errorText = nil },
                onFinish: { loading = false },
                onFail: { msg in loading = false; errorText = msg }
            )
            .ignoresSafeArea()

            if loading && errorText == nil {
                VStack(spacing: 14) {
                    ProgressView().tint(.white).scaleEffect(1.5)
                    Text("Loading Marquee…").foregroundStyle(.white.opacity(0.7)).font(.footnote)
                }
            }

            if let e = errorText {
                VStack(spacing: 18) {
                    Image(systemName: "wifi.exclamationmark").font(.system(size: 40)).foregroundStyle(.white.opacity(0.8))
                    Text("Couldn't load Marquee").font(.title3.bold()).foregroundStyle(.white)
                    Text(e).font(.footnote).foregroundStyle(.white.opacity(0.6))
                        .multilineTextAlignment(.center).padding(.horizontal)
                    Text(url.absoluteString).font(.caption2.monospaced()).foregroundStyle(.white.opacity(0.4))
                    if downloads.hasDownloads {
                        // no connection (a plane, a tunnel): what is on the phone still plays
                        Button { showDownloads = true } label: {
                            Label("Watch your downloads", systemImage: "arrow.down.circle.fill")
                                .frame(maxWidth: .infinity).padding(.vertical, 6)
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    HStack(spacing: 12) {
                        Button { reload += 1 } label: { Text("Try Again").padding(.horizontal, 8).padding(.vertical, 4) }
                            .buttonStyle(.borderedProminent)
                        Button { store.clearBase() } label: { Text("Change Server").padding(.horizontal, 8).padding(.vertical, 4) }
                            .buttonStyle(.bordered).tint(.white)
                    }
                }
                .padding(28)
                .frame(maxWidth: 460)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 18))
                .padding(32)
            }
        }
        // Escape hatch (reload / change server) — ONLY while the page is loading or failed.
        // It used to sit permanently in the top-left corner, i.e. right over the web app's
        // logo on every screen. Once Marquee has loaded, the web UI owns the whole screen.
        .overlay(alignment: .topLeading) {
            if loading || errorText != nil {
                Button { showControls.toggle() } label: {
                    Image(systemName: "gearshape.fill")
                        .font(.system(size: 15))
                        .foregroundStyle(.white.opacity(showControls ? 0.9 : 0.5))
                        .padding(10)
                        .background(showControls ? AnyShapeStyle(.ultraThinMaterial) : AnyShapeStyle(.clear), in: Circle())
                }
                .padding(.top, 6).padding(.leading, 8)
            }
        }
        .overlay(alignment: .topLeading) {
            if showControls && (loading || errorText != nil) {
                HStack(spacing: 10) {
                    Button { reload += 1; showControls = false } label: { Label("Reload", systemImage: "arrow.clockwise") }
                    Button { store.clearBase() } label: { Label("Change Server", systemImage: "server.rack") }
                }
                .font(.footnote.bold())
                .tint(.white)
                .padding(10)
                .background(.ultraThinMaterial, in: Capsule())
                .padding(.top, 44).padding(.leading, 10)
            }
        }
        .sheet(isPresented: $showDownloads) { DownloadsView(onClose: { showDownloads = false }) }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            Task { await DownloadCenter.shared.resumeAll() }
        }
        // Watchdog: if the page never finishes, surface options instead of black.
        .task(id: reload) {
            try? await Task.sleep(nanoseconds: 18_000_000_000)
            if loading && errorText == nil {
                errorText = "The server didn't respond. Check the address and that your server is reachable."
            }
        }
    }
}

// ─── WKWebView bridge ────────────────────────────────────────────────────────
struct WebViewRep: UIViewRepresentable {
    let url: URL
    let reload: Int
    let onStart: () -> Void
    let onFinish: () -> Void
    let onFail: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.allowsPictureInPictureMediaPlayback = true
        cfg.websiteDataStore = .default()          // persist the PIN session across launches
        // Lets the web app hand a title to the native player (see Coordinator below), and tells
        // it that this app has one.
        cfg.userContentController.add(context.coordinator, name: "marqueeNative")
        cfg.userContentController.addUserScript(WKUserScript(
            source: "window.__marqueeNative = { player: 1, push: 1, download: 1 };", injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.navigationDelegate = context.coordinator
        wv.allowsBackForwardNavigationGestures = true
        wv.allowsLinkPreview = false                // a press on the video lifted it out as a file preview
        wv.isOpaque = false
        wv.backgroundColor = .black
        wv.scrollView.backgroundColor = .black
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        if #available(iOS 16.4, *) { wv.isInspectable = true }
        context.coordinator.webView = wv
        // Downloads tell the page as they move along, so a title shows "Downloading 40%".
        DownloadCenter.shared.onChange = { [weak coordinator = context.coordinator] in coordinator?.sendDownloads() }
        // A tapped notification opens its page here.
        PushCenter.shared.onOpen = { [weak coordinator = context.coordinator] path in coordinator?.open(path) }
        load(wv)
        return wv
    }

    func updateUIView(_ wv: WKWebView, context: Context) {
        if context.coordinator.lastReload != reload {
            context.coordinator.lastReload = reload
            load(wv)
        }
    }

    private func load(_ wv: WKWebView) {
        var req = URLRequest(url: url)
        req.timeoutInterval = 20
        wv.load(req)
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler, AVPlayerViewControllerDelegate {
        let parent: WebViewRep
        weak var webView: WKWebView?
        var lastReload: Int = 0
        init(_ p: WebViewRep) { parent = p; lastReload = p.reload }

        // ---- the native player ----
        // A car's screen takes a picture only from Apple's own player, never from a video inside
        // a web page. So the web app's player has a button that hands the title over to this one.

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            // Only Marquee's own page may ask, never a page it has linked out to.
            guard message.name == "marqueeNative", message.frameInfo.isMainFrame,
                  message.frameInfo.securityOrigin.host == (parent.url.host ?? ""),
                  let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
            if action == "push" {
                let op = (body["op"] as? String) ?? "status"
                Task { @MainActor in await self.push(op) }
                return
            }
            if action.hasPrefix("dl") || action == "download" || action == "downloads" {
                let id = (body["id"] as? String) ?? (body["id"] as? NSNumber)?.stringValue ?? ""
                let q = (body["q"] as? String) ?? "1080", title = (body["title"] as? String) ?? ""
                let sub = (body["sub"] as? String) ?? "", poster = body["poster"] as? String
                Task { @MainActor in self.download(action, id: id, q: q, title: title, sub: sub, poster: poster) }
                return
            }
            guard action == "play" else { return }
            let id = (body["id"] as? String) ?? (body["id"] as? NSNumber)?.stringValue ?? ""
            guard !id.isEmpty else { return }
            let time = (body["time"] as? NSNumber)?.doubleValue
            let title = (body["title"] as? String) ?? ""
            let poster = body["poster"] as? String
            let audio = (body["audio"] as? NSNumber)?.intValue ?? 0
            Task { @MainActor in await self.playNatively(id: id, title: title, poster: poster, at: time, audio: audio) }
        }

        // ---- notifications ----
        // The web app owns the switch; it asks here for the part only the app can do.
        // op: "status" (is it allowed, and the device's address), "enable" (ask the person, then
        // the same answer), "disable" (nothing to do on the phone: the server stops sending).

        @MainActor
        private func push(_ op: String) async {
            let center = PushCenter.shared
            var state = await center.state()
            var token: String?
            switch op {
            case "enable":
                let r = await center.enable()
                state = r.state
                token = r.token
            case "disable":
                break
            default:
                if state == "authorized" {
                    if let saved = center.token { token = saved } else { token = await center.register() }
                }
            }
            let name = op == "enable" ? "enable" : op == "disable" ? "disable" : "status"
            let hex = (token ?? "").filter { $0.isHexDigit }
            let js = "window.dispatchEvent(new CustomEvent('marquee-native-push',{detail:{op:'\(name)',state:'\(state)',token:'\(hex)',env:'\(PushCenter.environment)'}}))"
            webView?.evaluateJavaScript(js, completionHandler: nil)
        }

        /// Opens a page of the web app (a tapped notification). The path has been checked by PushCenter.
        @MainActor
        func open(_ path: String) {
            guard let wv = webView else { return }
            if wv.isLoading || wv.url == nil {
                // not ready yet: go straight there instead
                if let u = URL(string: path, relativeTo: parent.url)?.absoluteURL { wv.load(URLRequest(url: u)) }
            } else {
                wv.evaluateJavaScript("location.assign('\(path)')", completionHandler: nil)
            }
        }

        // ---- downloads ----
        // download: start one · downloads: open the Downloads screen · dlplay: play one from the
        // phone · dlremove: delete one · dlstate: send the list of downloads to the page

        @MainActor
        private func download(_ action: String, id: String, q: String, title: String, sub: String, poster: String?) {
            let center = DownloadCenter.shared
            switch action {
            case "download":
                center.start(id: id, q: q, title: title, sub: sub, poster: poster)
            case "downloads":
                showDownloads()
            case "dlplay":
                center.play(id)
            case "dlremove":
                center.remove(id)
            default:
                break
            }
            sendDownloads()
        }

        @MainActor
        func sendDownloads() {
            guard let data = try? JSONSerialization.data(withJSONObject: DownloadCenter.shared.stateForWeb()),
                  let json = String(data: data, encoding: .utf8) else { return }
            let safe = json.replacingOccurrences(of: "\u{2028}", with: "\\u2028").replacingOccurrences(of: "\u{2029}", with: "\\u2029")
            webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('marquee-native-downloads',{detail:\(safe)}))",
                                        completionHandler: nil)
        }

        @MainActor
        private func showDownloads() {
            guard var top = webView?.window?.rootViewController else { return }
            while let next = top.presentedViewController { top = next }
            if top is UIHostingController<DownloadsView> { return }
            let host = UIHostingController(rootView: DownloadsView())
            host.rootView = DownloadsView(onClose: { [weak host] in host?.dismiss(animated: true) })
            top.present(host, animated: true)
        }

        /// True while the native player is on screen (or playing on a TV or car for this app).
        private var nativeOpen = false

        @MainActor
        private func playNatively(id: String, title: String, poster: String?, at time: Double?, audio: Int) async {
            guard !nativeOpen, var top = webView?.window?.rootViewController else { return }
            while let next = top.presentedViewController { top = next }
            nativeOpen = true
            guard await CarAPI.shared.connect(),
                  await CarPlayer.shared.play(id: id, title: title, poster: poster, at: time, audio: audio) else {
                nativeOpen = false
                closed(id: id, time: time ?? 0, ok: false)
                return
            }
            let vc = AVPlayerViewController()
            vc.player = CarPlayer.shared.player
            vc.delegate = self
            vc.allowsPictureInPicturePlayback = false
            vc.modalPresentationStyle = .fullScreen
            top.present(vc, animated: true)
            // However the player goes away (Done, a swipe, anything the delegate does not report),
            // the stream must stop with it, or the sound would carry on with nothing on screen.
            Task { @MainActor [weak self, weak vc] in
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                while let vc, vc.presentingViewController != nil || vc.isBeingPresented {
                    try? await Task.sleep(nanoseconds: 500_000_000)
                }
                self?.finishNative()
            }
        }

        func playerViewController(_ playerViewController: AVPlayerViewController,
                                  willEndFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
            coordinator.animate(alongsideTransition: nil) { [weak self] context in
                guard !context.isCancelled else { return }
                Task { @MainActor in self?.finishNative() }
            }
        }

        /// Stops the native player once, and tells the web app where it got to.
        @MainActor
        private func finishNative() {
            guard nativeOpen else { return }
            nativeOpen = false
            let id = CarPlayer.shared.playingId, time = CarPlayer.shared.now
            CarPlayer.shared.stop()
            closed(id: id, time: time, ok: true)
        }

        /// Tells the web app the native player has gone, and where it got to.
        @MainActor
        private func closed(id: String, time: Double, ok: Bool) {
            let safe = id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
            let js = "window.dispatchEvent(new CustomEvent('marquee-native-closed',{detail:{id:'\(safe)',time:\(time.isFinite ? time : 0),ok:\(ok)}}))"
            webView?.evaluateJavaScript(js, completionHandler: nil)
        }

        func webView(_ w: WKWebView, didStartProvisionalNavigation n: WKNavigation!) { parent.onStart() }
        func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
            parent.onFinish()
            // the app was opened by tapping a notification: go to its page now
            Task { @MainActor in
                if let path = PushCenter.shared.takePending() { self.open(path) }
            }
        }
        func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { parent.onFail(e.localizedDescription) }
        func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { parent.onFail(e.localizedDescription) }
    }
}
#endif
