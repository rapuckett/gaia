// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import Foundation

// The voice socket's audio formats: PCM16 LE mono, 16 kHz up in 100 ms frames, 24 kHz down.
let voiceMicRate = 16_000
let voiceSpeechRate = 24_000
let voiceMicFrameSamples = 1_600
/// Speech starts once this much is buffered, or at speaking_done with anything buffered.
let voiceJitterSamples = voiceSpeechRate * 120 / 1000
/// More unplayed speech than this ends the session: it arrives faster than real time, but never this far ahead.
let voiceSpeechCapSamples = voiceSpeechRate * 60
let voiceDuckFactor: Float = 0.25
let voiceCloseGraceSeconds: Double = 5
let voiceTickSeconds: Double = 0.05

/// PCM16 little-endian conversions and the level the voice shape follows.
enum VoicePcm {
  static func samples(_ data: Data) -> [Int16] {
    let count = data.count / 2
    var out = [Int16](repeating: 0, count: count)
    data.withUnsafeBytes { raw in
      for i in 0..<count {
        out[i] = Int16(bitPattern: UInt16(raw[2 * i]) | UInt16(raw[2 * i + 1]) << 8)
      }
    }
    return out
  }

  static func data(_ samples: ArraySlice<Int16>) -> Data {
    var out = Data(capacity: samples.count * 2)
    for sample in samples {
      let bits = UInt16(bitPattern: sample)
      out.append(UInt8(bits & 0xFF))
      out.append(UInt8(bits >> 8))
    }
    return out
  }

  /// A float sample in -1...1 as PCM16, clamped, scaled as the web client does.
  static func int16(_ value: Float) -> Int16 {
    let clamped = max(-1, min(1, value))
    return Int16(clamped < 0 ? clamped * 32768 : clamped * 32767)
  }

  static func float(_ sample: Int16) -> Float { Float(sample) / 32768 }

  /// RMS scaled to roughly 0...1 for speech, as the web's analyser level.
  static func level<C: Collection>(_ samples: C) -> Float where C.Element == Int16 {
    guard !samples.isEmpty else { return 0 }
    var sum: Double = 0
    for sample in samples {
      let x = Double(sample) / 32768
      sum += x * x
    }
    return Float(min(1, (sum / Double(samples.count)).squareRoot() * 5))
  }
}

/// Cuts a stream of mic samples into exact 100 ms frames.
struct VoiceFramer {
  private var pending: [Int16] = []
  let frameSamples: Int

  init(frameSamples: Int = voiceMicFrameSamples) { self.frameSamples = frameSamples }

  mutating func push(_ samples: [Int16]) -> [[Int16]] {
    pending.append(contentsOf: samples)
    var frames: [[Int16]] = []
    var start = 0
    while pending.count - start >= frameSamples {
      frames.append(Array(pending[start..<start + frameSamples]))
      start += frameSamples
    }
    if start > 0 { pending.removeFirst(start) }
    return frames
  }

  mutating func reset() { pending.removeAll() }
}

/// GAIA's speech between the socket and the player: a 120 ms jitter start, played and pushed counts for caption
/// timing, an instant flush, and a hard cap. The output reports what it played; chunks handed to it and not yet
/// played can be handed again when the output is rebuilt.
final class VoiceSpeechQueue {
  private struct Handed {
    var samples: [Int16]
    var offset: Int
    let level: Float
  }

  /// Samples pushed and played since the session began; a flush sets pushed back to played.
  private(set) var pushed: Int64 = 0
  private(set) var played: Int64 = 0
  /// Bumped by every flush and re-hand, so the output's reports about older chunks are ignored.
  private(set) var generation = 0
  /// Handed to the output and draining.
  private(set) var playing = false
  /// Anything pushed and not yet played or flushed.
  private(set) var active = false
  private var waiting: [[Int16]] = []
  private var waitingSamples = 0
  private var handed: [Handed] = []
  let jitterSamples: Int
  let capSamples: Int

  init(jitterSamples: Int = voiceJitterSamples, capSamples: Int = voiceSpeechCapSamples) {
    self.jitterSamples = jitterSamples
    self.capSamples = capSamples
  }

  struct Pushed {
    /// Chunks to hand to the output now, in order.
    let hand: [[Int16]]
    let becameActive: Bool
    let overflow: Bool
  }

  func push(_ samples: [Int16]) -> Pushed {
    guard !samples.isEmpty else { return Pushed(hand: [], becameActive: false, overflow: false) }
    pushed += Int64(samples.count)
    let becameActive = !active
    active = true
    if pushed - played > Int64(capSamples) { return Pushed(hand: [], becameActive: becameActive, overflow: true) }
    if playing {
      handed.append(Handed(samples: samples, offset: 0, level: VoicePcm.level(samples)))
      return Pushed(hand: [samples], becameActive: becameActive, overflow: false)
    }
    waiting.append(samples)
    waitingSamples += samples.count
    return Pushed(hand: waitingSamples >= jitterSamples ? startPlaying() : [], becameActive: becameActive, overflow: false)
  }

  /// No more speech for now: play what is buffered even under the jitter target.
  func end() -> [[Int16]] {
    return !playing && waitingSamples > 0 ? startPlaying() : []
  }

  /// The output played `count` samples of `generation`; true when that drained everything.
  func didPlay(_ count: Int, generation: Int) -> Bool {
    guard generation == self.generation, playing, count > 0 else { return false }
    var left = count
    while left > 0, !handed.isEmpty {
      let remaining = handed[0].samples.count - handed[0].offset
      let take = min(remaining, left)
      handed[0].offset += take
      played += Int64(take)
      left -= take
      if handed[0].offset == handed[0].samples.count { handed.removeFirst() }
    }
    guard handed.isEmpty, waiting.isEmpty else { return false }
    playing = false
    active = false
    return true
  }

  /// Drops everything at once; true when anything was queued or playing.
  @discardableResult
  func flush() -> Bool {
    let was = active
    waiting.removeAll()
    waitingSamples = 0
    handed.removeAll()
    playing = false
    active = false
    pushed = played
    generation += 1
    return was
  }

  /// What the output had and hadn't played yet, for a rebuilt output; reports about the old one are ignored after.
  func rehand() -> [[Int16]] {
    generation += 1
    handed = handed.map { Handed(samples: Array($0.samples[$0.offset...]), offset: 0, level: $0.level) }
    return handed.map(\.samples)
  }

  /// The level of what is playing now.
  var level: Float { playing ? handed.first?.level ?? 0 : 0 }

  private func startPlaying() -> [[Int16]] {
    playing = true
    let chunks = waiting
    handed.append(contentsOf: chunks.map { Handed(samples: $0, offset: 0, level: VoicePcm.level($0)) })
    waiting.removeAll()
    waitingSamples = 0
    return chunks
  }
}

/// A failure the voice module reports to JavaScript: a stable code and an actionable message.
struct VoiceFault: Error, Equatable {
  let code: String
  let message: String
}

/// What the platform tells a session about the app and the audio system.
enum VoiceLifecycle: Equatable {
  /// The app left the screen: lock, app switch, the home screen.
  case background
  /// A call, Siri, an alarm or another app took the audio.
  case interruptionBegan
  /// The interruption is over. Ignored: voice never resumes on its own.
  case interruptionEnded(shouldResume: Bool)
  /// The built-in mic was muted by hardware (an iPad folio).
  case micMutedByHardware
  /// Another app took the microphone away while the session kept it.
  case micSilenced
  /// The headphones or headset in use went away.
  case routeLost
  /// The platform's audio services restarted; everything is gone.
  case mediaReset
  /// The audio hardware changed under a running engine (a Bluetooth headset connected); it must be rebuilt.
  case engineReconfigured
}

/// The audio side of a session: the platform's capture and playback.
protocol VoiceAudio: AnyObject {
  /// Activates the audio and starts it, with capture on or off; throws VoiceFault mic_denied, mic_missing or mic_busy.
  func start(capture: Bool) throws
  /// Turns capture on or off. True when the output was rebuilt, so unplayed speech must be handed to it again.
  func setCapture(_ on: Bool) throws -> Bool
  /// Rebuilds the engine for changed hardware, keeping the capture choice; unplayed speech is handed again.
  func rebuild() throws
  func play(_ samples: [Int16], generation: Int)
  func flushPlayback()
  func setGain(_ gain: Float)
  /// Stops capture and playback and gives the audio back to other apps. Idempotent.
  func stop()
}

/// The socket side of a session.
protocol VoiceLink: AnyObject {
  /// False once the socket is ending.
  @discardableResult func sendText(_ text: String) -> Bool
  @discardableResult func sendBinary(_ data: Data) -> Bool
  func close()
  func cancel()
}

/// Where a session's events go, and how it waits.
protocol VoiceHost: AnyObject {
  func emit(_ name: String, _ body: [String: Any])
  /// Runs `work` on the session's queue after `seconds`.
  func schedule(after seconds: Double, _ work: @escaping () -> Void)
  /// The open promise: nil resolves it, a fault rejects it. Called once.
  func settleOpen(_ fault: VoiceFault?)
  /// The session is over; nothing it owns should keep running.
  func ended()
}

/// One voice session's rules, independent of the platform: what reaches the PC, what plays, and how it ends.
/// Every method runs on the session's own serial queue.
final class VoiceController {
  enum Phase { case opening, open, ended }

  let id: String
  let purpose: String
  let language: String
  private(set) var phase = Phase.opening
  private(set) var muted: Bool
  private(set) var ready = false
  private(set) var playbackOn = false
  private(set) var gain: Float
  let speech = VoiceSpeechQueue()
  var link: VoiceLink?
  private let audio: VoiceAudio
  private weak var host: VoiceHost?
  private var framer = VoiceFramer()
  private var volume: Float
  private var ducked = false
  /// The PC said the session is over (an error other than tts_failed, or closed): no more mic frames go up.
  private var serverDone = false
  private var micLevel: Float = 0
  private var lastLevel: (Float, Float) = (0, 0)
  private var ticks = 0
  private var rampToken = 0

  init(id: String, purpose: String, language: String, volume: Float, muted: Bool, audio: VoiceAudio, host: VoiceHost) {
    self.id = id
    self.purpose = purpose
    self.language = language
    self.volume = max(0, min(1, volume))
    self.gain = self.volume
    self.muted = muted
    self.audio = audio
    self.host = host
  }

  private var speaks: Bool { purpose == "voice" }

  /// Starts the audio; on a fault nothing is left running and the open is rejected.
  func start() -> Bool {
    do {
      try audio.start(capture: !muted)
      audio.setGain(gain)
      return true
    } catch {
      audio.stop()
      phase = .ended
      host?.settleOpen(error as? VoiceFault ?? VoiceFault(code: "mic_busy", message: "\(error)"))
      host?.ended()
      return false
    }
  }

  func socketOpened() {
    guard phase == .opening else { return }
    phase = .open
    link?.sendText(json(["type": "start", "purpose": purpose, "language": language]))
    host?.settleOpen(nil)
  }

  func socketText(_ text: String) {
    guard phase == .open else { return }
    let message = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
    switch message?["type"] as? String {
    case "ready":
      ready = true
    case "flush", "barge_in":
      flushSpeech()
    case "duck":
      ducked = message?["on"] as? Bool ?? false
      applyGain()
    case "speaking_done":
      hand(speech.end())
    case "error":
      if message?["code"] as? String != "tts_failed" {
        serverDone = true
        flushSpeech()
      }
    case "closed":
      serverDone = true
    default:
      break
    }
    host?.emit("onVoiceEvent", ["id": id, "json": text, "pushed": Double(speech.pushed), "played": Double(speech.played)])
  }

  func socketBinary(_ data: Data) {
    guard phase == .open, speaks, !serverDone else { return }
    let pushed = speech.push(VoicePcm.samples(data))
    if pushed.overflow {
      fail(
        VoiceFault(
          code: "session_lost",
          message: "GAIA's speech arrived faster than this phone could play it, so the voice session was stopped."))
      return
    }
    if pushed.becameActive {
      setPlayback(true)
      emitPlayback("playing")
    }
    hand(pushed.hand)
  }

  /// The socket ended. `fault` is nil for a clean close the PC or this phone asked for.
  func socketEnded(code: Int, reason: String, status: Int?, fault: VoiceFault?) {
    guard phase != .ended else { return }
    let opening = phase == .opening
    teardown()
    if opening {
      host?.settleOpen(fault ?? VoiceFault(code: "network", message: "The PC closed the voice connection before it opened."))
    } else {
      var body: [String: Any] = ["id": id, "code": code, "reason": reason]
      if let status { body["status"] = status }
      if let fault {
        body["error"] = fault.code
        body["message"] = fault.message
      }
      host?.emit("onClosed", body)
    }
    host?.ended()
  }

  func micSamples(_ samples: [Int16]) {
    guard phase == .open, ready, !muted, !serverDone else { return }
    for frame in framer.push(samples) {
      micLevel = VoicePcm.level(frame)
      guard link?.sendBinary(VoicePcm.data(frame[...])) == true else { return }
    }
  }

  func audioPlayed(_ count: Int, generation: Int) {
    guard phase == .open, speech.didPlay(count, generation: generation) else { return }
    setPlayback(false)
    emitPlayback("idle", flushed: false)
  }

  /// Mute stops capture, so the system's mic indicator goes off; playback continues.
  func setMuted(_ on: Bool) {
    guard phase != .ended, on != muted else { return }
    muted = on
    framer.reset()
    micLevel = 0
    do {
      if try audio.setCapture(!on) { hand(speech.rehand()) }
    } catch {
      pause("interruption", fault: error as? VoiceFault ?? VoiceFault(code: "mic_busy", message: "\(error)"))
    }
  }

  func setVolume(_ value: Float) {
    guard phase != .ended else { return }
    volume = max(0, min(1, value))
    applyGain()
  }

  /// Local barge-in: silence GAIA here first, then tell the PC.
  func interrupt() {
    guard phase == .open else { return }
    flushSpeech()
    link?.sendText(json(["type": "interrupt"]))
  }

  /// A JSON message from JavaScript; start, stop and playback are this module's own.
  func send(_ text: String) {
    guard phase == .open, !serverDone else { return }
    link?.sendText(text)
  }

  func lifecycle(_ event: VoiceLifecycle) {
    guard phase != .ended else { return }
    switch event {
    case .background:
      pause("background")
    case .interruptionBegan, .micSilenced:
      pause("interruption")
    case .micMutedByHardware:
      pause(
        "interruption",
        fault: VoiceFault(code: "mic_missing", message: "The built-in microphone was turned off by its cover or case."))
    case .interruptionEnded:
      break
    case .routeLost:
      pause("route")
    case .mediaReset:
      fail(VoiceFault(code: "session_lost", message: "The phone's audio system restarted, so the voice session was stopped."))
    case .engineReconfigured:
      do {
        try audio.rebuild()
        audio.setGain(gain)
        hand(speech.rehand())
      } catch {
        pause("interruption", fault: error as? VoiceFault ?? VoiceFault(code: "mic_busy", message: "\(error)"))
      }
    }
  }

  /// Capture or playback broke mid-session; the session ends with the fault.
  func audioFailed(_ fault: VoiceFault) { fail(fault) }

  /// JavaScript's close: no event follows. Idempotent.
  func close() {
    guard phase != .ended else { return }
    let opening = phase == .opening
    teardown()
    if opening { host?.settleOpen(VoiceFault(code: "aborted", message: "Voice was closed before it connected.")) }
    host?.ended()
  }

  /// Every `voiceTickSeconds` while the session runs: levels and playback progress.
  func tick() {
    guard phase == .open else { return }
    let level = (muted ? 0 : micLevel, speech.level)
    if level != lastLevel {
      lastLevel = level
      host?.emit("onLevel", ["id": id, "mic": Double(level.0), "speech": Double(level.1)])
    }
    ticks += 1
    if speech.active, ticks % 2 == 0 { emitPlayback("playing") }
  }

  // MARK: - Private

  /// Stops audio and the socket and emits onPaused. Voice never resumes by itself; a new session does.
  private func pause(_ reason: String, fault: VoiceFault? = nil) {
    guard phase != .ended else { return }
    let opening = phase == .opening
    teardown()
    var body: [String: Any] = ["id": id, "reason": reason]
    if let fault {
      body["error"] = fault.code
      body["message"] = fault.message
    }
    host?.emit("onPaused", body)
    if opening { host?.settleOpen(VoiceFault(code: "paused", message: "Voice paused before it connected (\(reason)).")) }
    host?.ended()
  }

  /// Ends the session from this side for a reason JavaScript must show.
  private func fail(_ fault: VoiceFault) {
    guard phase != .ended else { return }
    let opening = phase == .opening
    teardown(cancelSocket: true)
    if opening {
      host?.settleOpen(fault)
    } else {
      host?.emit("onClosed", ["id": id, "code": 1006, "reason": "", "error": fault.code, "message": fault.message])
    }
    host?.ended()
  }

  private func teardown(cancelSocket: Bool = false) {
    phase = .ended
    audio.stop()
    speech.flush()
    framer.reset()
    guard let link else { return }
    link.sendText(json(["type": "stop"]))
    if cancelSocket {
      link.cancel()
    } else {
      link.close()
      host?.schedule(after: voiceCloseGraceSeconds) { link.cancel() }
    }
  }

  private func flushSpeech() {
    let was = speech.flush()
    audio.flushPlayback()
    if ducked {
      ducked = false
      applyGain()
    }
    guard was else { return }
    setPlayback(false)
    emitPlayback("idle", flushed: true)
  }

  private func hand(_ chunks: [[Int16]]) {
    for chunk in chunks { audio.play(chunk, generation: speech.generation) }
  }

  private func setPlayback(_ on: Bool) {
    guard playbackOn != on else { return }
    playbackOn = on
    link?.sendText(json(["type": "playback", "on": on]))
  }

  private func emitPlayback(_ state: String, flushed: Bool? = nil) {
    var body: [String: Any] = [
      "id": id, "state": state, "played": Double(speech.played), "pushed": Double(speech.pushed),
    ]
    if let flushed { body["flushed"] = flushed }
    host?.emit("onPlayback", body)
  }

  /// Moves the gain to volume × duck over about 30 ms, so a duck doesn't click.
  private func applyGain() {
    let target = volume * (ducked ? voiceDuckFactor : 1)
    let from = gain
    rampToken += 1
    let token = rampToken
    for step in 1...3 {
      let value = from + (target - from) * Float(step) / 3
      host?.schedule(after: Double(step) * 0.01) { [weak self] in
        guard let self, self.rampToken == token, self.phase != .ended else { return }
        self.gain = value
        self.audio.setGain(value)
      }
    }
  }

  private func json(_ object: [String: Any]) -> String {
    // Every message here is a flat object of strings and booleans, which always serializes.
    let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{}".utf8)
    return String(decoding: data, as: UTF8.self)
  }
}

/// The type of a JSON message JavaScript may send, or a fault saying why it may not.
func voiceClientMessageType(_ text: String) throws -> String {
  guard let message = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
    let type = message["type"] as? String
  else {
    throw VoiceFault(code: "bad_request", message: "A voice message must be a JSON object with a type.")
  }
  guard !["start", "stop", "playback"].contains(type) else {
    throw VoiceFault(code: "bad_request", message: "The voice module sends \(type) itself; JavaScript may not.")
  }
  return type
}
