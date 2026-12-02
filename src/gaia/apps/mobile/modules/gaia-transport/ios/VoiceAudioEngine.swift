// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AVFoundation

/// Callbacks from the audio system to a session; each may arrive on any thread, so the session hops to its queue.
struct VoiceAudioCallbacks {
  var onMic: ([Int16]) -> Void
  var onPlayed: (Int, Int) -> Void
  var onLifecycle: (VoiceLifecycle) -> Void
  var onFault: (VoiceFault) -> Void
}

/// Capture and playback on one AVAudioEngine whose input runs through voice processing, so the echo canceller
/// hears GAIA's speech. Capture off (mute) runs a playback-only session with no input at all, so the system's
/// mic indicator goes out. Every call comes from the session's queue.
final class AVVoiceAudio: VoiceAudio {
  private let speaks: Bool
  private let callbacks: VoiceAudioCallbacks
  private let session = AVAudioSession.sharedInstance()
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var capture = false
  private var gain: Float = 1
  private var observers: [NSObjectProtocol] = []
  private var engineObserver: NSObjectProtocol?
  private let speechFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32, sampleRate: Double(voiceSpeechRate), channels: 1, interleaved: false)!

  init(speaks: Bool, callbacks: VoiceAudioCallbacks) {
    self.speaks = speaks
    self.callbacks = callbacks
  }

  func start(capture: Bool) throws {
    observe()
    try activate(capture: capture)
    try build(capture: capture)
  }

  func setCapture(_ on: Bool) throws -> Bool {
    guard on != capture else { return false }
    teardownEngine()
    try activate(capture: on)
    try build(capture: on)
    return true
  }

  func rebuild() throws {
    teardownEngine()
    try build(capture: capture)
  }

  func play(_ samples: [Int16], generation: Int) {
    guard let player, !samples.isEmpty else { return }
    guard let buffer = AVAudioPCMBuffer(pcmFormat: speechFormat, frameCapacity: AVAudioFrameCount(samples.count)) else {
      callbacks.onFault(VoiceFault(code: "session_lost", message: "No memory for \(samples.count) samples of GAIA's speech."))
      return
    }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    let out = buffer.floatChannelData![0]
    for (i, sample) in samples.enumerated() { out[i] = VoicePcm.float(sample) }
    let count = samples.count
    let onPlayed = callbacks.onPlayed
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in onPlayed(count, generation) }
    if !player.isPlaying { player.play() }
  }

  func flushPlayback() {
    guard let player else { return }
    // Stop drops everything scheduled; their late completions carry an old generation and are ignored.
    player.stop()
    player.play()
  }

  func setGain(_ gain: Float) {
    self.gain = gain
    player?.volume = gain
  }

  func stop() {
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    teardownEngine()
    do {
      try session.setActive(false, options: .notifyOthersOnDeactivation)
    } catch {
      // The audio is already stopped; another app resuming late is all this costs.
      NSLog("GaiaVoice: couldn't hand the audio session back: %@", error.localizedDescription)
    }
  }

  // MARK: - Private

  private func activate(capture: Bool) throws {
    if capture {
      let permission: Bool
      if #available(iOS 17.0, *) {
        permission = AVAudioApplication.shared.recordPermission == .granted
      } else {
        permission = session.recordPermission == .granted
      }
      guard permission else {
        throw VoiceFault(code: "mic_denied", message: "GAIA isn't allowed to use the microphone. Turn it on in Settings › GAIA.")
      }
    }
    do {
      if capture {
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
      } else {
        try session.setCategory(.playback, mode: .spokenAudio, options: [])
      }
      try session.setActive(true)
    } catch {
      throw VoiceFault(
        code: "mic_busy",
        message: "The phone's audio is in use by a call or another app (\(error.localizedDescription)). End it and try again.")
    }
    if capture, !session.isInputAvailable {
      throw VoiceFault(code: "mic_missing", message: "This phone has no microphone GAIA can use right now.")
    }
  }

  private func build(capture: Bool) throws {
    self.capture = capture
    // Muted dictation has nothing to record or play.
    guard capture || speaks else { return }
    let engine = AVAudioEngine()
    if capture {
      let input = engine.inputNode
      do {
        try input.setVoiceProcessingEnabled(true)
      } catch {
        throw VoiceFault(
          code: "mic_busy", message: "The microphone's echo cancellation couldn't start: \(error.localizedDescription).")
      }
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        throw VoiceFault(code: "mic_missing", message: "This phone has no microphone GAIA can use right now.")
      }
      let converter = try VoiceMicConverter(inputRate: format.sampleRate)
      let callbacks = self.callbacks
      input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(format.sampleRate / 10), format: format) { buffer, _ in
        do {
          let samples = try converter.convert(buffer)
          if !samples.isEmpty { callbacks.onMic(samples) }
        } catch let fault as VoiceFault {
          callbacks.onFault(fault)
        } catch {
          callbacks.onFault(VoiceFault(code: "mic_busy", message: "\(error)"))
        }
      }
    }
    var player: AVAudioPlayerNode?
    if speaks {
      let node = AVAudioPlayerNode()
      engine.attach(node)
      engine.connect(node, to: engine.mainMixerNode, format: speechFormat)
      node.volume = gain
      player = node
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      if capture { engine.inputNode.removeTap(onBus: 0) }
      throw VoiceFault(code: "mic_busy", message: "The phone's audio couldn't start: \(error.localizedDescription).")
    }
    player?.play()
    self.engine = engine
    self.player = player
    let onLifecycle = callbacks.onLifecycle
    engineObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
    ) { _ in onLifecycle(.engineReconfigured) }
  }

  private func teardownEngine() {
    if let engineObserver { NotificationCenter.default.removeObserver(engineObserver) }
    engineObserver = nil
    player?.stop()
    if capture { engine?.inputNode.removeTap(onBus: 0) }
    engine?.stop()
    engine = nil
    player = nil
  }

  private func observe() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    let onLifecycle = callbacks.onLifecycle
    observers.append(
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: nil) { note in
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: raw)
        else { return }
        switch type {
        case .began:
          let reason = (note.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt)
            .flatMap(AVAudioSession.InterruptionReason.init(rawValue:))
          onLifecycle(reason == .builtInMicMuted ? .micMutedByHardware : .interruptionBegan)
        case .ended:
          let options = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt)
            .map(AVAudioSession.InterruptionOptions.init(rawValue:)) ?? []
          onLifecycle(.interruptionEnded(shouldResume: options.contains(.shouldResume)))
        @unknown default:
          break
        }
      })
    observers.append(
      center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: nil) { note in
        let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt)
          .flatMap(AVAudioSession.RouteChangeReason.init(rawValue:))
        if reason == .oldDeviceUnavailable { onLifecycle(.routeLost) }
      })
    observers.append(
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: nil) { _ in
        onLifecycle(.mediaReset)
      })
  }
}
