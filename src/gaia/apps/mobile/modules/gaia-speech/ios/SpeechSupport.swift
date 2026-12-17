// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AVFoundation
import CallKit
import ExpoModulesCore
import os
import Speech

private let stepLogger = Logger(subsystem: "ai.amd.gaia.speech", category: "step")

/// One `GAIA_VOICE_STEP` line in the unified log, so a device run shows where a mic tap stopped. Never pass audio,
/// transcripts or tokens.
func voiceStep(_ line: String) {
  stepLogger.log("GAIA_VOICE_STEP \(line, privacy: .public)")
}

/// A native step: `native.<step> <phase> <json>`, with the milliseconds since `started` when given.
func voiceStep(_ step: String, _ phase: String, since started: Date? = nil, _ fields: [String: Any] = [:]) {
  var body = fields
  if let started { body["ms"] = Int(Date().timeIntervalSince(started) * 1000) }
  let json = (try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) }
  voiceStep("native.\(step) \(phase) \(json ?? "{}")")
}

/// Why the phone can't do it on the device; the JS side names the fix.
enum SpeechRefusal {
  case languageNotOnDevice(String)
  case noPermission(String)
  case restricted
  case noOfflineVoice(String)

  /// The listenError payload.
  var event: [String: Any] {
    switch self {
    case .languageNotOnDevice(let language): return ["reason": "language_not_on_device", "language": language]
    case .noPermission(let which): return ["reason": "no_permission", "which": which]
    case .restricted: return ["reason": "restricted"]
    case .noOfflineVoice(let language): return ["reason": "no_offline_voice", "language": language]
    }
  }

  var availability: [String: Any] { event.merging(["ok": false]) { _, new in new } }
}

func available(_ refusal: SpeechRefusal?) -> [String: Any] {
  refusal?.availability ?? ["ok": true]
}

func speechError(_ code: String, _ message: String) -> Exception {
  Exception(name: code, description: message, code: code)
}

func bcp47(_ locale: Locale) -> String {
  locale.identifier(.bcp47)
}

/// `language` (a BCP 47 tag the OS gave) serves `tag`: the same tag, or the same language when `tag` names no region.
func languageServes(_ language: String, _ tag: String) -> Bool {
  let have = language.replacingOccurrences(of: "_", with: "-").lowercased()
  let want = tag.replacingOccurrences(of: "_", with: "-").lowercased()
  if have == want { return true }
  return !want.contains("-") && have.split(separator: "-").first.map(String.init) == want
}

enum SpeechPermissions {
  private enum Mic { case granted, denied, undetermined }

  private static func mic() -> Mic {
    if #available(iOS 17.0, *) {
      switch AVAudioApplication.shared.recordPermission {
      case .granted: return .granted
      case .denied: return .denied
      default: return .undetermined
      }
    }
    switch AVAudioSession.sharedInstance().recordPermission {
    case .granted: return .granted
    case .denied: return .denied
    default: return .undetermined
    }
  }

  /// What was refused; permissions never asked don't count, since `listen` asks for them.
  static func refusal() -> SpeechRefusal? {
    if mic() == .denied { return .noPermission("microphone") }
    switch SFSpeechRecognizer.authorizationStatus() {
    case .denied: return .noPermission("speech")
    case .restricted: return .restricted
    default: return nil
    }
  }

  /// Asks for whichever hasn't been asked, then reports what is still refused.
  static func request() async -> SpeechRefusal? {
    if mic() == .undetermined {
      _ = await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
        if #available(iOS 17.0, *) {
          AVAudioApplication.requestRecordPermission { done.resume(returning: $0) }
        } else {
          AVAudioSession.sharedInstance().requestRecordPermission { done.resume(returning: $0) }
        }
      }
    }
    if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
      _ = await withCheckedContinuation { (done: CheckedContinuation<SFSpeechRecognizerAuthorizationStatus, Never>) in
        SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
      }
    }
    if mic() != .granted { return .noPermission("microphone") }
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized: return nil
    case .restricted: return .restricted
    default: return .noPermission("speech")
    }
  }
}

/// What would make reading a reply aloud unasked intrude: a call, or another app's audio. The ring switch is left to the
/// ambient category, which obeys it.
enum TalkBackBlocker {
  private static let calls = CXCallObserver()

  static func current() -> String? {
    if calls.calls.contains(where: { !$0.hasEnded }) { return "call" }
    if AVAudioSession.sharedInstance().secondaryAudioShouldBeSilencedHint { return "otherAudio" }
    return nil
  }
}

/// One audio session for listening and speaking: play-and-record while listening (so speech can play over it), spoken
/// audio while only speaking (solo ambient, which the ring switch silences, when asked), and handed back when both are done.
final class SpeechAudioSession {
  static let shared = SpeechAudioSession()

  private enum Mode { case idle, playback, ambient, record }

  private let lock = NSLock()
  private var listening = false
  private var speaking = false
  private var ambient = false
  private var mode = Mode.idle

  func beginListening() throws {
    try update(listening: true, speaking: nil)
  }

  func endListening() {
    settle(listening: false, speaking: nil)
  }

  func beginSpeaking(ambient: Bool) throws {
    try update(listening: nil, speaking: true, ambient: ambient)
  }

  func endSpeaking() {
    settle(listening: nil, speaking: false)
  }

  private func settle(listening: Bool?, speaking: Bool?) {
    do {
      try update(listening: listening, speaking: speaking)
    } catch {
      // Nothing is recording or playing any more; another app resuming late is all this costs.
      NSLog("GaiaSpeech: couldn't hand the audio session back: %@", error.localizedDescription)
    }
  }

  private func update(listening: Bool?, speaking: Bool?, ambient: Bool? = nil) throws {
    lock.lock()
    defer { lock.unlock() }
    let before = (self.listening, self.speaking, self.ambient)
    if let listening { self.listening = listening }
    if let speaking { self.speaking = speaking }
    if let ambient { self.ambient = ambient }
    let session = AVAudioSession.sharedInstance()
    do {
      if self.listening {
        guard mode != .record else { return }
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        mode = .record
      } else if self.speaking {
        // Speech that started while listening stays on play-and-record: switching mid-sentence would cut it.
        let wanted: Mode = self.ambient ? .ambient : .playback
        guard mode != .record, mode != wanted else { return }
        if wanted == .ambient {
          try session.setCategory(.soloAmbient, mode: .default, options: [])
        } else {
          try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        }
        try session.setActive(true)
        mode = wanted
      } else if mode != .idle {
        mode = .idle
        try session.setActive(false, options: .notifyOthersOnDeactivation)
      }
    } catch {
      (self.listening, self.speaking, self.ambient) = before
      throw speechError(
        "audio_busy",
        "The phone's audio is in use by a call or another app (\(error.localizedDescription)). End it and try again.")
    }
  }
}
