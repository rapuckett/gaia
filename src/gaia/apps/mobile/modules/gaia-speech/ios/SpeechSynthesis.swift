// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AVFoundation
import ExpoModulesCore

/// The phone's own voices. AVSpeechSynthesisVoice only lists voices installed on the device, so every one is offline.
enum SpeechVoices {
  static func offline(_ tag: String?) -> [AVSpeechSynthesisVoice] {
    AVSpeechSynthesisVoice.speechVoices().filter { voice in
      if #available(iOS 17.0, *), !voice.voiceTraits.isDisjoint(with: [.isNoveltyVoice, .isPersonalVoice]) { return false }
      guard let tag else { return true }
      return languageServes(voice.language, tag)
    }
  }

  static func quality(_ voice: AVSpeechSynthesisVoice) -> String {
    switch voice.quality {
    case .premium: return "premium"
    case .enhanced: return "enhanced"
    default: return "default"
    }
  }

  static func describe(_ voice: AVSpeechSynthesisVoice) -> [String: Any] {
    ["id": voice.identifier, "name": voice.name, "language": voice.language, "quality": quality(voice)]
  }

  static func best(_ tag: String) -> AVSpeechSynthesisVoice? {
    let rank = ["premium": 2, "enhanced": 1, "default": 0]
    return offline(tag).max { (rank[quality($0)] ?? 0) < (rank[quality($1)] ?? 0) }
  }

  static func availability(_ tag: String) -> SpeechRefusal? {
    offline(tag).isEmpty ? .noOfflineVoice(tag) : nil
  }
}

/// AVSpeechSynthesizer on the app's audio session, with start and end events per utterance. Used only on the main
/// queue, where its delegate reports too.
final class SpeechSpeaking: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {
  private let synthesizer = AVSpeechSynthesizer()
  private let emit: (String, [String: Any]) -> Void
  private var utterances: [ObjectIdentifier: String] = [:]

  init(emit: @escaping (String, [String: Any]) -> Void) {
    self.emit = emit
    super.init()
    synthesizer.usesApplicationAudioSession = true
    synthesizer.delegate = self
  }

  /// Queues `text`.
  func speak(_ text: String, voiceId: String?, tag: String, rate: Double, ambient: Bool) throws -> SpeechRefusal? {
    let voice: AVSpeechSynthesisVoice
    if let voiceId {
      guard let found = AVSpeechSynthesisVoice(identifier: voiceId) else {
        throw speechError("unknown_voice", "The voice \(voiceId) isn't on this phone any more. Choose another in Settings › Voice.")
      }
      voice = found
    } else {
      guard let found = SpeechVoices.best(tag) else { return .noOfflineVoice(tag) }
      voice = found
    }
    try SpeechAudioSession.shared.beginSpeaking(ambient: ambient)
    let utterance = AVSpeechUtterance(string: text)
    utterance.voice = voice
    let scaled = AVSpeechUtteranceDefaultSpeechRate * Float(rate)
    utterance.rate = min(max(scaled, AVSpeechUtteranceMinimumSpeechRate), AVSpeechUtteranceMaximumSpeechRate)
    utterances[ObjectIdentifier(utterance)] = UUID().uuidString
    synthesizer.speak(utterance)
    return nil
  }

  func stop() {
    synthesizer.stopSpeaking(at: .immediate)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    guard let id = utterances[ObjectIdentifier(utterance)] else { return }
    emit("speakStart", ["utteranceId": id])
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    ended(utterance)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    ended(utterance)
  }

  private func ended(_ utterance: AVSpeechUtterance) {
    guard let id = utterances.removeValue(forKey: ObjectIdentifier(utterance)) else { return }
    emit("speakEnd", ["utteranceId": id])
    if utterances.isEmpty { SpeechAudioSession.shared.endSpeaking() }
  }
}
