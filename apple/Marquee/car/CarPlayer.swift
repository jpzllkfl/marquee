#if os(iOS)
import AVFoundation
import MediaPlayer
import UIKit

// ─── Playing ─────────────────────────────────────────────────────────────────
@MainActor
final class CarPlayer {
    static let shared = CarPlayer()

    let player = AVPlayer()
    private var nowId = ""
    private var duration = 0.0
    private var info: [String: Any] = [:]
    private var tick: Any?
    private var endWatch: NSObjectProtocol?
    private var lastSent = -100.0
    private var commandsReady = false
    /// Goes up with every request to play. A request that finds a newer number after waiting
    /// on the network stops there, so two quick requests cannot interleave.
    private var token = 0
    private var failWatch: NSKeyValueObservation?
    /// Kept for the next episode's playing screen when one episode runs into the next.
    private var showName = ""
    private var showPoster: String?

    /// Called when what is playing, or how far it has got, changes enough to redraw a list.
    var onChange: (() -> Void)?
    /// Called when a stream that had started cannot be played after all.
    var onFail: (() -> Void)?

    /// Where a list says a title was left, in seconds: used when the server cannot be asked.
    /// nil when the list does not know (no running time).
    private static func leftAt(_ item: CarItem) -> Double? {
        if item.progress <= 1 { return 0 }
        return item.seconds > 0 ? item.seconds * item.progress / 100 : nil
    }

    var isPlaying: Bool { player.rate > 0 }
    var playingId: String { nowId }

    /// The episode a series is up to: the one in progress, else the one after the last watched,
    /// else the first. The same rule the Apple TV app uses.
    static func upNext(_ all: [CarItem]) -> CarItem? {
        if let p = all.first(where: { $0.inProgress }) { return p }
        if let last = all.lastIndex(where: { $0.watched || $0.progress >= 95 }), last + 1 < all.count { return all[last + 1] }
        return all.first
    }

    /// Plays a film or an episode from where it was left; for a series, the episode it is up to.
    func play(_ item: CarItem) async -> Bool {
        var id = item.id
        var poster = item.poster
        var left = CarPlayer.leftAt(item)
        if item.isShow {
            let seasons = await CarAPI.shared.seasons(id)
            let regular = seasons.filter { $0.season > 0 }.flatMap { $0.items }
            guard let up = CarPlayer.upNext(regular.isEmpty ? seasons.flatMap { $0.items } : regular) else { return false }
            id = up.id
            poster = item.poster ?? up.poster
            left = CarPlayer.leftAt(up)
        }
        return await start(id, title: item.title, poster: poster, leftAt: left)
    }

    /// Plays one film or episode by id. `at` is where to start; nil means where it was left.
    /// `audio` is which of the title's sound tracks to play (the one chosen in the web player).
    func play(id: String, title: String, poster: String?, at time: Double?, audio: Int = 0) async -> Bool {
        await start(id, title: title, poster: poster, at: time, audio: audio)
    }

    /// Stops, tells the server where it was left, and lets go of the stream.
    func stop() {
        player.pause()
        finish(state: "stopped")
        player.replaceCurrentItem(with: nil)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        onChange?()
    }

    /// Where playback is, in seconds.
    var now: Double { position }

    /// Pause if playing, carry on if paused (the title page's own control on the car screen).
    func toggle() {
        if isPlaying { pause() } else { resume() }
    }

    private func start(_ id: String, title: String, poster: String?, at time: Double? = nil, audio: Int = 0, leftAt: Double? = nil) async -> Bool {
        token += 1
        let mine = token
        let api = CarAPI.shared
        async let factsLater = api.playFacts(id)
        guard let url = await api.streamURL(id, audio: audio) else { return false }
        let known = await factsLater
        guard mine == token else { return true }       // a newer request took over while this one waited
        // The server could not say where this was left. Use what the list said; with nothing
        // to go on, do not play: starting at 0 would overwrite the saved place.
        guard known != nil || leftAt != nil || time != nil else { return false }
        var facts = known ?? CarAPI.PlayFacts()
        if known == nil, let leftAt { facts.resume = leftAt }
        if let time { facts.resume = time > 5 ? time : 0 }
        let from = facts.resume
        finish(state: "stopped")

        let audio = AVAudioSession.sharedInstance()
        try? audio.setCategory(.playback, mode: .moviePlayback)
        try? audio.setActive(true)
        setUpCommands()

        nowId = id
        duration = facts.duration
        lastSent = -100
        // The car's screen takes video the way an Apple TV does (AirPlay video). These two say:
        // send the film itself to that screen, not a copy of the phone's display.
        player.allowsExternalPlayback = true
        player.usesExternalPlaybackWhileExternalScreenIsActive = true
        let item = AVPlayerItem(url: url)
        // Left off somewhere: carry on from there. An explicit start time is used as given.
        // The place is set on the item before the player gets it, so there is nothing to wait
        // for (waiting on a seek can hang when a stream never loads).
        let resumes = time != nil ? from > 0 : (from > 30 && (facts.duration <= 0 || from < facts.duration - 60))
        if resumes {
            item.seek(to: CMTime(seconds: from, preferredTimescale: 600), completionHandler: nil)
        }
        player.replaceCurrentItem(with: item)
        player.play()
        showName = facts.show ?? title
        showPoster = poster

        var name = title, line = ""
        if let show = facts.show, facts.episode > 0 || facts.epTitle != nil {
            name = facts.epTitle ?? title
            line = facts.season > 0 ? "\(show) · S\(facts.season) E\(facts.episode)" : show
        }
        info = [
            MPMediaItemPropertyTitle: name,
            MPMediaItemPropertyArtist: line,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.video.rawValue,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: resumes ? from : 0,
            MPNowPlayingInfoPropertyPlaybackRate: 1.0,
        ]
        if facts.duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = facts.duration }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        Task { [weak self] in
            guard let art = await api.picture(poster, fit: CGSize(width: 600, height: 600)) else { return }
            guard let self, self.nowId == id else { return }
            self.info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: art.size) { _ in art }
            MPNowPlayingInfoCenter.default().nowPlayingInfo = self.info
        }

        // Each watcher carries the id it was made for, and is ignored once another title plays.
        tick = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 5, preferredTimescale: 600), queue: .main) { [weak self] t in
            Task { @MainActor in self?.ticked(id, t.seconds) }
        }
        endWatch = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in await self?.ended(id) }
        }
        failWatch = item.observe(\.status, options: [.new]) { [weak self] watched, _ in
            guard watched.status == .failed else { return }
            Task { @MainActor in self?.failed(id) }
        }
        onChange?()
        return true
    }

    private func clearWatches() {
        if let tick { player.removeTimeObserver(tick) }
        tick = nil
        if let endWatch { NotificationCenter.default.removeObserver(endWatch) }
        endWatch = nil
        failWatch?.invalidate()
        failWatch = nil
    }

    /// The stream could not be played. Nothing is reported to the server: the place it was
    /// left at stays as it was.
    private func failed(_ id: String) {
        guard id == nowId else { return }
        clearWatches()
        nowId = ""
        token += 1
        player.replaceCurrentItem(with: nil)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        onChange?()
        onFail?()
    }

    private var position: Double {
        let t = player.currentTime().seconds
        return t.isFinite ? max(t, 0) : 0
    }

    private var length: Double {
        if duration > 0 { return duration }
        let d = player.currentItem?.duration.seconds ?? 0
        return d.isFinite ? max(d, 0) : 0
    }

    private func ticked(_ id: String, _ t: Double) {
        guard id == nowId, !nowId.isEmpty, t.isFinite else { return }
        syncInfo()
        if abs(t - lastSent) >= 10 {
            lastSent = t
            let id = nowId, len = length, state = isPlaying ? "playing" : "paused"
            Task { await CarAPI.shared.report(id, time: t, duration: len, state: state) }
        }
    }

    private func syncInfo() {
        guard !nowId.isEmpty else { return }
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
        info[MPNowPlayingInfoPropertyPlaybackRate] = isPlaying ? 1.0 : 0.0
        if length > 0 { info[MPMediaItemPropertyPlaybackDuration] = length }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    /// Tells the server where the title was left and lets go of it.
    private func finish(state: String) {
        clearWatches()
        guard !nowId.isEmpty else { return }
        let id = nowId, t = position, len = length
        // A title that never got going (stopped in its first seconds, or before the stream
        // loaded) reports nothing: its position reads 0 and would wipe the saved place.
        let played = lastSent >= 0
        nowId = ""
        guard played else { return }
        Task { await CarAPI.shared.report(id, time: t, duration: len, state: state) }
    }

    private func ended(_ id: String) async {
        guard id == nowId, !id.isEmpty else { return }
        let len = length
        clearWatches()
        nowId = ""
        token += 1
        let mine = token
        await CarAPI.shared.report(id, time: len, duration: len, state: "stopped")
        let next = await CarAPI.shared.nextEpisode(id)
        guard mine == token else { return }            // something else was started in the meantime
        if let next, await start(next, title: showName, poster: showPoster, leftAt: 0) { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        onChange?()
    }

    private func pause() {
        player.pause()
        syncInfo()
        guard !nowId.isEmpty else { return }
        let id = nowId, t = position, len = length
        lastSent = t
        Task { await CarAPI.shared.report(id, time: t, duration: len, state: "paused") }
        onChange?()
    }

    private func resume() {
        guard !nowId.isEmpty else { return }
        player.play()
        syncInfo()
        onChange?()
    }

    private func jump(to t: Double) {
        guard !nowId.isEmpty else { return }
        let top = length > 0 ? length - 2 : t
        player.seek(to: CMTime(seconds: min(max(t, 0), max(top, 0)), preferredTimescale: 600)) { [weak self] _ in
            Task { @MainActor in self?.syncInfo() }
        }
    }

    /// The car's own controls (and the steering wheel's) arrive here.
    private func setUpCommands() {
        guard !commandsReady else { return }
        commandsReady = true
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.resume() }
            return .success
        }
        c.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.pause() }
            return .success
        }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                if self.isPlaying { self.pause() } else { self.resume() }
            }
            return .success
        }
        c.skipForwardCommand.preferredIntervals = [30]
        c.skipForwardCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.jump(to: self.position + 30)
            }
            return .success
        }
        c.skipBackwardCommand.preferredIntervals = [10]
        c.skipBackwardCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.jump(to: self.position - 10)
            }
            return .success
        }
        c.changePlaybackPositionCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            let t = e.positionTime
            Task { @MainActor in self?.jump(to: t) }
            return .success
        }
    }
}
#endif
