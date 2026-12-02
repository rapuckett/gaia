// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AVFoundation
import ExpoModulesCore

/// Voice sessions with a paired PC: the mic goes up and GAIA's speech comes down a pinned WebSocket, natively, so
/// no audio frame and no device token crosses into JavaScript. JavaScript sends and receives the JSON messages.
public class GaiaVoiceModule: Module {
  private let sessions = VoiceSessions()

  public func definition() -> ModuleDefinition {
    Name("GaiaVoice")

    Events("onVoiceEvent", "onPlayback", "onLevel", "onPaused", "onClosed")

    AsyncFunction("open") { (options: VoiceOpenOptions, promise: Promise) in
      // One audio session at a time: a new open ends any other, and waits for it to give the audio back.
      self.sessions.closeAll(wait: true)
      let session = VoiceSessionHost(options: options, promise: promise, emit: { [weak module = self] name, body in
        module?.sendEvent(name, body)
      }, onEnded: { [weak module = self] id in
        module?.sessions.remove(id)
      })
      self.sessions.add(options.id, session)
      session.open()
    }

    Function("send") { (id: String, json: String) throws in
      do {
        _ = try voiceClientMessageType(json)
      } catch let fault as VoiceFault {
        throw transportError(fault.code, fault.message)
      }
      self.sessions.get(id)?.run { $0.send(json) }
    }

    Function("interrupt") { (id: String) in
      self.sessions.get(id)?.run { $0.interrupt() }
    }

    Function("setMuted") { (id: String, muted: Bool) in
      self.sessions.get(id)?.run { $0.setMuted(muted) }
    }

    Function("setVolume") { (id: String, volume: Double) in
      self.sessions.get(id)?.run { $0.setVolume(Float(volume)) }
    }

    AsyncFunction("close") { (id: String, promise: Promise) in
      guard let session = self.sessions.get(id) else {
        promise.resolve(nil)
        return
      }
      session.run {
        $0.close()
        promise.resolve(nil)
      }
    }

    AsyncFunction("getMicPermission") { (promise: Promise) in
      promise.resolve(micPermission())
    }

    AsyncFunction("requestMicPermission") { (promise: Promise) in
      let done: (Bool) -> Void = { _ in promise.resolve(micPermission()) }
      if #available(iOS 17.0, *) {
        AVAudioApplication.requestRecordPermission(completionHandler: done)
      } else {
        AVAudioSession.sharedInstance().requestRecordPermission(done)
      }
    }

    // Lock, app switch and the home screen all pause; coming back never restarts anything.
    OnAppEntersBackground {
      self.sessions.all().forEach { $0.run { $0.lifecycle(.background) } }
    }

    OnDestroy {
      self.sessions.closeAll(wait: false)
    }
  }
}

struct VoiceOpenOptions: Record {
  @Field var id: String = ""
  @Field var pcId: String = ""
  @Field var url: String = ""
  @Field var purpose: String = "voice"
  @Field var language: String = "en"
  @Field var volume: Double = 1
  @Field var muted: Bool = false
}

/// The status, granted and canAskAgain fields expo's permission responses use.
private func micPermission() -> [String: Any] {
  let status: String
  if #available(iOS 17.0, *) {
    switch AVAudioApplication.shared.recordPermission {
    case .granted: status = "granted"
    case .denied: status = "denied"
    default: status = "undetermined"
    }
  } else {
    switch AVAudioSession.sharedInstance().recordPermission {
    case .granted: status = "granted"
    case .denied: status = "denied"
    default: status = "undetermined"
    }
  }
  // iOS asks once; after a denial only Settings can change it.
  return ["status": status, "granted": status == "granted", "canAskAgain": status == "undetermined", "expires": "never"]
}

/// One session's queue, socket, audio and controller.
private final class VoiceSessionHost: VoiceHost, VoiceLink, @unchecked Sendable {
  let id: String
  private let options: VoiceOpenOptions
  private let queue: DispatchQueue
  private var promise: Promise?
  private let emitEvent: (String, [String: Any]) -> Void
  private let onEnded: (String) -> Void
  private var controller: VoiceController!
  private var socket: PinnedSocket?
  private var ticker: DispatchSourceTimer?

  init(
    options: VoiceOpenOptions, promise: Promise, emit: @escaping (String, [String: Any]) -> Void,
    onEnded: @escaping (String) -> Void
  ) {
    self.id = options.id
    self.options = options
    self.promise = promise
    self.emitEvent = emit
    self.onEnded = onEnded
    self.queue = DispatchQueue(label: "ai.amd.gaia.voice.\(options.id)", qos: .userInitiated)
    let queue = self.queue
    let audio = AVVoiceAudio(
      speaks: options.purpose == "voice",
      callbacks: VoiceAudioCallbacks(
        onMic: { [weak self] samples in queue.async { self?.controller.micSamples(samples) } },
        onPlayed: { [weak self] count, generation in queue.async { self?.controller.audioPlayed(count, generation: generation) } },
        onLifecycle: { [weak self] event in queue.async { self?.controller.lifecycle(event) } },
        onFault: { [weak self] fault in queue.async { self?.controller.audioFailed(fault) } }))
    controller = VoiceController(
      id: options.id, purpose: options.purpose, language: options.language, volume: Float(options.volume),
      muted: options.muted, audio: audio, host: self)
  }

  func run(_ work: @escaping (VoiceController) -> Void) {
    queue.async { work(self.controller) }
  }

  /// Closes on the session's queue and returns once its audio is stopped; never call it from that queue.
  func closeNow() {
    queue.sync { self.controller.close() }
  }

  func open() {
    queue.async {
      guard ["voice", "dictation"].contains(self.options.purpose) else {
        self.settleOpen(VoiceFault(code: "bad_request", message: "A voice session's purpose is voice or dictation."))
        self.ended()
        return
      }
      guard self.controller.start() else { return }
      let queue = self.queue
      let events = PinnedSocketEvents(
        // The socket's queue only hands off; all work happens on the session's queue.
        onOpen: { [weak host = self] in queue.async { host?.controller.socketOpened() } },
        onText: { [weak host = self] text in queue.async { host?.controller.socketText(text) } },
        onBinary: { [weak host = self] data in queue.async { host?.controller.socketBinary(data) } },
        onEnd: { [weak host = self] end in
          queue.async {
            host?.controller.socketEnded(
              code: end.code, reason: end.reason, status: end.status,
              fault: end.failure.map { VoiceFault(code: $0.code, message: $0.message) })
          }
        })
      do {
        self.socket = try openPinnedSocket(pcId: self.options.pcId, url: self.options.url, events: events)
        self.controller.link = self
        self.startTicker()
      } catch let error as Exception {
        self.controller.socketEnded(
          code: 1006, reason: "", status: nil, fault: VoiceFault(code: error.code, message: error.reason))
      } catch {
        self.controller.socketEnded(
          code: 1006, reason: "", status: nil, fault: VoiceFault(code: "network", message: "\(error)"))
      }
    }
  }

  // MARK: - VoiceLink

  func sendText(_ text: String) -> Bool { socket?.send(text: text) ?? false }
  func sendBinary(_ data: Data) -> Bool { socket?.send(data: data) ?? false }
  func close() { socket?.close() }
  func cancel() { socket?.cancel() }

  // MARK: - VoiceHost

  func emit(_ name: String, _ body: [String: Any]) { emitEvent(name, body) }

  func schedule(after seconds: Double, _ work: @escaping () -> Void) {
    queue.asyncAfter(deadline: .now() + seconds, execute: work)
  }

  func settleOpen(_ fault: VoiceFault?) {
    guard let promise else { return }
    self.promise = nil
    if let fault {
      promise.reject(transportError(fault.code, fault.message))
    } else {
      promise.resolve(nil)
    }
  }

  func ended() {
    ticker?.cancel()
    ticker = nil
    onEnded(id)
  }

  // MARK: - Private

  private func startTicker() {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + voiceTickSeconds, repeating: voiceTickSeconds)
    timer.setEventHandler { [weak self] in self?.controller.tick() }
    ticker = timer
    timer.resume()
  }
}

private final class VoiceSessions: @unchecked Sendable {
  private let lock = NSLock()
  private var byId: [String: VoiceSessionHost] = [:]

  func add(_ id: String, _ session: VoiceSessionHost) { lock.withLock { byId[id] = session } }
  func get(_ id: String) -> VoiceSessionHost? { lock.withLock { byId[id] } }
  func remove(_ id: String) { lock.withLock { _ = byId.removeValue(forKey: id) } }
  func all() -> [VoiceSessionHost] { lock.withLock { Array(byId.values) } }

  func closeAll(wait: Bool) {
    for session in all() {
      if wait { session.closeNow() } else { session.run { $0.close() } }
    }
  }
}
