// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AVFoundation
import ExpoModulesCore
import Speech

/// What a recognizer reports; the controller drops anything from a session that has ended.
struct RecognitionEvents {
  var partial: (String) -> Void
  var final: (String) -> Void
  var failed: (String) -> Void
}

/// A recognizer fed mono Float32 buffers at the mic's rate.
protocol RecognitionEngine: AnyObject {
  func append(_ buffer: AVAudioPCMBuffer)
  /// No more audio; a final result follows.
  func finish()
  func cancel()
}

/// The two on-device recognizers, and which one a language uses on this phone.
enum OnDeviceRecognition {
  case analyzer(Locale)
  case legacy(SFSpeechRecognizer)

  /// For the step log.
  var name: String {
    switch self {
    case .analyzer: return "analyzer"
    case .legacy: return "legacy"
    }
  }

  /// SpeechAnalyzer where the OS has it and the language's model is installed, else SFSpeechRecognizer when it can run
  /// on the device for the language; nil when neither can, since the only other path is Apple's servers.
  static func resolve(_ tag: String, installed: Set<String>? = nil) async -> OnDeviceRecognition? {
    let locale = Locale(identifier: tag)
    if #available(iOS 26.0, *), let model = await AnalyzerRecognition.installedLocale(for: locale, installed: installed) {
      return .analyzer(model)
    }
    guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.supportsOnDeviceRecognition else { return nil }
    return .legacy(recognizer)
  }

  /// Every language either recognizer knows, installed or not.
  static func knownTags() async -> Set<String> {
    var tags = Set(SFSpeechRecognizer.supportedLocales().map(bcp47))
    if #available(iOS 26.0, *), SpeechTranscriber.isAvailable {
      tags.formUnion(await SpeechTranscriber.supportedLocales.map(bcp47))
    }
    return tags
  }

  static func installedAnalyzerTags() async -> Set<String> {
    if #available(iOS 26.0, *), SpeechTranscriber.isAvailable {
      return Set(await SpeechTranscriber.installedLocales.map(bcp47))
    }
    return []
  }
}

/// The only way this module makes an SFSpeech request: one that may never go to a server.
private func onDeviceRequest(partials: Bool) -> SFSpeechAudioBufferRecognitionRequest {
  let request = SFSpeechAudioBufferRecognitionRequest()
  request.requiresOnDeviceRecognition = true
  request.shouldReportPartialResults = partials
  request.addsPunctuation = true
  request.taskHint = .dictation
  return request
}

/// SFSpeechRecognizer, on the device only (iOS 16.4 to 25, and languages SpeechAnalyzer hasn't installed).
final class LegacyRecognition: RecognitionEngine {
  private let request: SFSpeechAudioBufferRecognitionRequest
  private var task: SFSpeechRecognitionTask?
  private let lock = NSLock()
  private var reported = false

  init(recognizer: SFSpeechRecognizer, partials: Bool, events: RecognitionEvents) throws {
    guard recognizer.supportsOnDeviceRecognition else {
      throw speechError("not_on_device", "Speech recognition for \(bcp47(recognizer.locale)) isn't on this phone.")
    }
    request = onDeviceRequest(partials: partials)
    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      guard let self else { return }
      if let result {
        let text = result.bestTranscription.formattedString
        if result.isFinal {
          if self.reportOnce() { events.final(text) }
        } else if partials {
          events.partial(text)
        }
        return
      }
      guard let error = error as NSError?, self.reportOnce() else { return }
      // "No speech detected": the person said nothing, which is an empty result, not a failure.
      if error.domain == "kAFAssistantErrorDomain", error.code == 1110 {
        events.final("")
      } else {
        events.failed("\(error.domain) \(error.code): \(error.localizedDescription)")
      }
    }
  }

  func append(_ buffer: AVAudioPCMBuffer) {
    request.append(buffer)
  }

  func finish() {
    request.endAudio()
  }

  func cancel() {
    _ = reportOnce()
    task?.cancel()
    task = nil
  }

  private func reportOnce() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if reported { return false }
    reported = true
    return true
  }
}

/// SpeechAnalyzer with SpeechTranscriber (iOS 26+), which always runs on the device.
@available(iOS 26.0, *)
final class AnalyzerRecognition: RecognitionEngine {
  private let analyzer: SpeechAnalyzer
  private let format: AVAudioFormat
  private let input: AsyncStream<AnalyzerInput>.Continuation
  private let failed: (String) -> Void
  private var converter: AVAudioConverter?
  private var results: Task<Void, Never>?

  static func installedLocale(for locale: Locale, installed: Set<String>?) async -> Locale? {
    guard SpeechTranscriber.isAvailable, let model = await SpeechTranscriber.supportedLocale(equivalentTo: locale) else { return nil }
    let have: Set<String>
    if let installed {
      have = installed
    } else {
      have = Set(await SpeechTranscriber.installedLocales.map(bcp47))
    }
    return have.contains(bcp47(model)) ? model : nil
  }

  static func start(locale: Locale, partials: Bool, events: RecognitionEvents) async throws -> AnalyzerRecognition {
    let transcriber = SpeechTranscriber(
      locale: locale, transcriptionOptions: [], reportingOptions: partials ? [.volatileResults] : [], attributeOptions: [])
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
      throw speechError("not_on_device", "Speech recognition for \(bcp47(locale)) has no audio format on this phone.")
    }
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
    let engine = AnalyzerRecognition(analyzer: analyzer, format: format, input: input, failed: events.failed)
    engine.results = Task {
      var finalized = ""
      do {
        for try await result in transcriber.results {
          let text = String(result.text.characters)
          if result.isFinal {
            finalized += text
            if partials { events.partial(trimmed(finalized)) }
          } else if partials {
            events.partial(trimmed(finalized + text))
          }
        }
        events.final(trimmed(finalized))
      } catch is CancellationError {
      } catch {
        events.failed("SpeechTranscriber: \(error.localizedDescription)")
      }
    }
    do {
      try await analyzer.start(inputSequence: stream)
    } catch {
      engine.results?.cancel()
      input.finish()
      throw speechError("recognizer_failed", "On-device speech recognition couldn't start: \(error.localizedDescription)")
    }
    return engine
  }

  private init(
    analyzer: SpeechAnalyzer, format: AVAudioFormat, input: AsyncStream<AnalyzerInput>.Continuation,
    failed: @escaping (String) -> Void
  ) {
    self.analyzer = analyzer
    self.format = format
    self.input = input
    self.failed = failed
  }

  func append(_ buffer: AVAudioPCMBuffer) {
    do {
      if converter == nil || converter?.inputFormat != buffer.format {
        guard let made = AVAudioConverter(from: buffer.format, to: format) else {
          throw speechError("mic_format", "The mic's \(buffer.format) can't be converted to \(format).")
        }
        converter = made
      }
      guard let converter else { return }
      let converted = try convert(buffer, with: converter, to: format)
      if converted.frameLength > 0 { input.yield(AnalyzerInput(buffer: converted)) }
    } catch {
      failed("\(error.localizedDescription)")
    }
  }

  func finish() {
    input.finish()
    let analyzer = self.analyzer
    let failed = self.failed
    Task {
      do {
        try await analyzer.finalizeAndFinishThroughEndOfInput()
      } catch {
        failed("SpeechAnalyzer: \(error.localizedDescription)")
      }
    }
  }

  func cancel() {
    input.finish()
    results?.cancel()
    let analyzer = self.analyzer
    Task { await analyzer.cancelAndFinishNow() }
  }
}

private func trimmed(_ text: String) -> String {
  text.trimmingCharacters(in: .whitespacesAndNewlines)
}

/// `buffer` resampled into `format`; AVAudioConverter keeps its filter state across calls.
func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat) throws -> AVAudioPCMBuffer {
  let ratio = format.sampleRate / buffer.format.sampleRate
  let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up) + 64)
  guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else {
    throw speechError("mic_format", "No buffer for \(capacity) converted samples.")
  }
  var given = false
  var error: NSError?
  let status = converter.convert(to: out, error: &error) { _, inputStatus in
    if given {
      inputStatus.pointee = .noDataNow
      return nil
    }
    given = true
    inputStatus.pointee = .haveData
    return buffer
  }
  if status == .error || error != nil {
    throw speechError("mic_format", error?.localizedDescription ?? "AVAudioConverter status \(status.rawValue)")
  }
  return out
}

/// The mic, as mono Float32 at the hardware's rate, through voice processing so speech playing at the same time is
/// cancelled out of what is recognized.
final class SpeechMic {
  private var engine: AVAudioEngine?

  func start(onAudio: @escaping (AVAudioPCMBuffer) -> Void, onLevel: @escaping (Float) -> Void) throws {
    stop()
    let engine = AVAudioEngine()
    let input = engine.inputNode
    do {
      try input.setVoiceProcessingEnabled(true)
    } catch {
      throw speechError("audio_busy", "The microphone's echo cancellation couldn't start: \(error.localizedDescription).")
    }
    if #available(iOS 17.0, *) {
      // GAIA's own speech plays during barge-in; voice processing would otherwise duck it hard.
      input.voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
        enableAdvancedDucking: false, duckingLevel: .min)
    }
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0,
      let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: format.sampleRate, channels: 1, interleaved: false)
    else {
      throw speechError("mic_missing", "This phone has no microphone GAIA can use right now.")
    }
    input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(format.sampleRate / 10), format: format) { buffer, _ in
      guard let channel = SpeechMic.channelZero(buffer, as: mono) else { return }
      onLevel(SpeechMic.rms(channel))
      onAudio(channel)
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      input.removeTap(onBus: 0)
      throw speechError("audio_busy", "The microphone couldn't start: \(error.localizedDescription).")
    }
    self.engine = engine
  }

  func stop() {
    guard let engine else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    self.engine = nil
  }

  /// Voice processing can deliver several channels; channel 0 is the processed voice.
  private static func channelZero(_ buffer: AVAudioPCMBuffer, as mono: AVAudioFormat) -> AVAudioPCMBuffer? {
    let frames = Int(buffer.frameLength)
    guard frames > 0, let out = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: AVAudioFrameCount(frames)) else { return nil }
    out.frameLength = AVAudioFrameCount(frames)
    let dest = out.floatChannelData![0]
    let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
    if let floats = buffer.floatChannelData {
      for i in 0..<frames { dest[i] = floats[0][i * stride] }
    } else if let ints = buffer.int16ChannelData {
      for i in 0..<frames { dest[i] = Float(ints[0][i * stride]) / 32768 }
    } else {
      return nil
    }
    return out
  }

  private static func rms(_ buffer: AVAudioPCMBuffer) -> Float {
    let frames = Int(buffer.frameLength)
    guard frames > 0, let data = buffer.floatChannelData?[0] else { return 0 }
    var sum: Float = 0
    for i in 0..<frames { sum += data[i] * data[i] }
    return min(1, (sum / Float(frames)).squareRoot())
  }
}

/// One listening session at a time: permissions, the recognizer, the mic and the audio session.
final class SpeechListening {
  private let lock = NSLock()
  private let emit: (String, [String: Any]) -> Void
  private let mic = SpeechMic()
  private var session: (id: Int, engine: RecognitionEngine)?
  private var nextId = 0

  init(emit: @escaping (String, [String: Any]) -> Void) {
    self.emit = emit
  }

  /// Ok once listening, or why it can't on this phone. Throws for a busy mic or a recognizer that won't start.
  func listen(tag: String, partials: Bool) async throws -> [String: Any] {
    guard !tag.isEmpty else { throw speechError("bad_request", "listen needs a language tag.") }
    let started = Date()
    voiceStep("listen", "start", ["tag": tag])
    cancel()
    if let refusal = await SpeechPermissions.request() {
      voiceStep("listen", "refused", since: started, refusal.event)
      return refusal.availability
    }
    guard let recognition = await OnDeviceRecognition.resolve(tag) else {
      voiceStep("listen", "refused", since: started, ["reason": "language_not_on_device", "tag": tag])
      return SpeechRefusal.languageNotOnDevice(tag).availability
    }
    voiceStep("listen", "resolved", since: started, ["engine": recognition.name])
    let id = claimId()
    let events = RecognitionEvents(
      partial: { [weak self] text in self?.send(id, "partial", ["text": text]) },
      final: { [weak self] text in self?.end(id, "final", ["text": text]) },
      failed: { [weak self] detail in self?.end(id, "listenError", ["reason": "failed", "detail": detail]) })
    let engine: RecognitionEngine
    do {
      switch recognition {
      case .analyzer(let locale):
        guard #available(iOS 26.0, *) else { return SpeechRefusal.languageNotOnDevice(tag).availability }
        engine = try await AnalyzerRecognition.start(locale: locale, partials: partials, events: events)
      case .legacy(let recognizer):
        engine = try LegacyRecognition(recognizer: recognizer, partials: partials, events: events)
      }
    } catch {
      voiceStep("listen", "engine_failed", since: started, ["domain": (error as NSError).domain, "code": (error as NSError).code])
      throw error
    }
    voiceStep("listen", "engine_started", since: started)
    guard store(id, engine) else {
      // Cancelled while it started.
      voiceStep("listen", "cancelled", since: started)
      engine.cancel()
      return ["ok": true]
    }
    do {
      try SpeechAudioSession.shared.beginListening()
      try mic.start(
        onAudio: { [weak engine] buffer in engine?.append(buffer) },
        onLevel: { [weak self] rms in self?.send(id, "level", ["rms": Double(rms)]) })
    } catch {
      voiceStep("listen", "mic_failed", since: started, ["domain": (error as NSError).domain, "code": (error as NSError).code])
      cancel()
      throw error
    }
    voiceStep("listen", "listening", since: started)
    return ["ok": true]
  }

  /// The mic goes off now; the final result follows from the recognizer.
  func stop() {
    lock.lock()
    let engine = session?.engine
    lock.unlock()
    guard let engine else { return }
    mic.stop()
    engine.finish()
  }

  func cancel() {
    lock.lock()
    let engine = session?.engine
    session = nil
    nextId += 1
    lock.unlock()
    guard let engine else { return }
    mic.stop()
    engine.cancel()
    SpeechAudioSession.shared.endListening()
  }

  private func claimId() -> Int {
    lock.lock()
    defer { lock.unlock() }
    nextId += 1
    return nextId
  }

  private func store(_ id: Int, _ engine: RecognitionEngine) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard nextId == id else { return false }
    session = (id, engine)
    return true
  }

  private func isCurrent(_ id: Int) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return session?.id == id
  }

  private func send(_ id: Int, _ name: String, _ body: [String: Any]) {
    if isCurrent(id) { emit(name, body) }
  }

  /// The session's last event: it ends listening and hands the audio back.
  private func end(_ id: Int, _ name: String, _ body: [String: Any]) {
    lock.lock()
    guard session?.id == id else {
      lock.unlock()
      return
    }
    session = nil
    lock.unlock()
    voiceStep("listen", "ended", ["event": name])
    mic.stop()
    SpeechAudioSession.shared.endListening()
    emit(name, body)
  }
}
