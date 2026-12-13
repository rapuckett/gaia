// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AVFoundation
import ExpoModulesCore
import Speech

/// Speech recognition and text-to-speech on the phone itself. No audio or text leaves the device: recognition is
/// SpeechAnalyzer (iOS 26+) or SFSpeechRecognizer with on-device recognition required, and when neither can run on the
/// device the call says why instead of falling back to Apple's servers.
public class GaiaSpeechModule: Module {
  private lazy var listening = SpeechListening(emit: { [weak self] name, body in self?.sendEvent(name, body) })
  private lazy var speaking = SpeechSpeaking(emit: { [weak self] name, body in self?.sendEvent(name, body) })
  private var interruptions: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("GaiaSpeech")

    Events("partial", "final", "listenError", "level", "speakStart", "speakEnd")

    AsyncFunction("languages") { (promise: Promise) in
      Task {
        let known = await OnDeviceRecognition.knownTags()
        let installed = await OnDeviceRecognition.installedAnalyzerTags()
        let voiceTags = Set(SpeechVoices.offline(nil).map(\.language))
        var languages: [[String: Any]] = []
        for tag in known.union(voiceTags).sorted() {
          let recognition: SpeechRefusal? =
            await OnDeviceRecognition.resolve(tag, installed: installed) == nil ? .languageNotOnDevice(tag) : nil
          languages.append([
            "tag": tag,
            "name": Locale.current.localizedString(forIdentifier: tag) ?? tag,
            "recognition": available(recognition),
            "speech": available(SpeechVoices.availability(tag)),
          ])
        }
        promise.resolve(languages)
      }
    }

    AsyncFunction("recognitionAvailability") { (tag: String, promise: Promise) in
      Task {
        if let refusal = SpeechPermissions.refusal() {
          promise.resolve(refusal.availability)
        } else {
          let recognition = await OnDeviceRecognition.resolve(tag)
          promise.resolve(available(recognition == nil ? .languageNotOnDevice(tag) : nil))
        }
      }
    }

    AsyncFunction("speechAvailability") { (tag: String) -> [String: Any] in
      available(SpeechVoices.availability(tag))
    }

    AsyncFunction("requestPermissions") { (promise: Promise) in
      Task { promise.resolve(available(await SpeechPermissions.request())) }
    }

    AsyncFunction("listen") { (options: ListenOptions, promise: Promise) in
      let listening = self.listening
      Task {
        do {
          promise.resolve(try await listening.listen(tag: options.tag, partials: options.partials))
        } catch let error as Exception {
          promise.reject(error)
        } catch {
          promise.reject(speechError("recognizer_failed", error.localizedDescription))
        }
      }
    }

    AsyncFunction("stopListening") {
      self.listening.stop()
    }

    AsyncFunction("cancelListening") {
      self.listening.cancel()
    }

    AsyncFunction("voices") { (tag: String?) -> [[String: Any]] in
      SpeechVoices.offline(tag).map(SpeechVoices.describe)
    }

    AsyncFunction("speak") { (text: String, options: SpeakOptions) throws -> [String: Any] in
      guard let tag = options.tag, !tag.isEmpty else { throw speechError("bad_request", "speak needs a language tag.") }
      return available(try self.speaking.speak(text, voiceId: options.voiceId, tag: tag, rate: options.rate))
    }.runOnQueue(.main)

    AsyncFunction("stopSpeaking") {
      self.speaking.stop()
    }.runOnQueue(.main)

    OnCreate {
      let listening = self.listening
      self.interruptions = NotificationCenter.default.addObserver(
        forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(), queue: nil
      ) { note in
        let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        if raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:)) == .began { listening.stop() }
      }
    }

    // The mic stops in the background; what was heard so far becomes the final result.
    OnAppEntersBackground {
      self.listening.stop()
    }

    OnDestroy {
      if let interruptions = self.interruptions { NotificationCenter.default.removeObserver(interruptions) }
      self.listening.cancel()
      DispatchQueue.main.async { self.speaking.stop() }
    }
  }
}

struct ListenOptions: Record {
  @Field var tag: String = ""
  @Field var partials: Bool = false
}

struct SpeakOptions: Record {
  @Field var voiceId: String?
  @Field var tag: String?
  @Field var rate: Double = 1
}
