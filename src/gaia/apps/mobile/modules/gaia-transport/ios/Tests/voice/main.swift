// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The voice engine's platform-free rules (VoiceCore.swift) and mic conversion (VoiceMic.swift); run.sh builds it.
import Foundation

var failed = 0
func check(_ ok: Bool, _ what: String) {
  print((ok ? "ok   " : "FAIL ") + what)
  if !ok { failed += 1 }
}

final class FakeAudio: VoiceAudio {
  var starts: [Bool] = []
  var capture = false
  var running = false
  var captureChanges: [Bool] = []
  var rebuilds = 0
  var played: [([Int16], Int)] = []
  var flushes = 0
  var gain: Float = -1
  var stops = 0
  var failStart: VoiceFault?

  func start(capture: Bool) throws {
    if let failStart { throw failStart }
    starts.append(capture)
    self.capture = capture
    running = true
  }
  func setCapture(_ on: Bool) throws -> Bool {
    captureChanges.append(on)
    capture = on
    return true
  }
  func rebuild() throws { rebuilds += 1 }
  func play(_ samples: [Int16], generation: Int) { played.append((samples, generation)) }
  func flushPlayback() { flushes += 1 }
  func setGain(_ gain: Float) { self.gain = gain }
  func stop() {
    stops += 1
    running = false
    capture = false
  }
}

final class FakeLink: VoiceLink {
  var texts: [String] = []
  var binaries: [Data] = []
  var closes = 0
  var cancels = 0
  var open = true
  func sendText(_ text: String) -> Bool {
    texts.append(text)
    return open
  }
  func sendBinary(_ data: Data) -> Bool {
    binaries.append(data)
    return open
  }
  func close() { closes += 1 }
  func cancel() { cancels += 1 }

  func types() -> [String] {
    texts.compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }.compactMap {
      $0["type"] as? String
    }
  }
}

final class FakeHost: VoiceHost {
  var events: [(String, [String: Any])] = []
  var scheduled: [(Double, () -> Void)] = []
  var settled: [VoiceFault?] = []
  var endedCount = 0
  func emit(_ name: String, _ body: [String: Any]) { events.append((name, body)) }
  func schedule(after seconds: Double, _ work: @escaping () -> Void) { scheduled.append((seconds, work)) }
  func settleOpen(_ fault: VoiceFault?) { settled.append(fault) }
  func ended() { endedCount += 1 }
  /// Runs what is due within `seconds`, as the queue would.
  func runScheduled(upTo seconds: Double) {
    let due = scheduled.filter { $0.0 <= seconds }
    scheduled.removeAll { $0.0 <= seconds }
    due.forEach { $0.1() }
  }
  func named(_ name: String) -> [[String: Any]] { events.filter { $0.0 == name }.map(\.1) }
}

func openSession(purpose: String = "voice", muted: Bool = false, volume: Float = 1) -> (
  VoiceController, FakeAudio, FakeLink, FakeHost
) {
  let audio = FakeAudio()
  let host = FakeHost()
  let link = FakeLink()
  let controller = VoiceController(
    id: "v1", purpose: purpose, language: "en", volume: volume, muted: muted, audio: audio, host: host)
  _ = controller.start()
  controller.link = link
  controller.socketOpened()
  return (controller, audio, link, host)
}

func tone(_ count: Int, value: Int16 = 1000) -> [Int16] { [Int16](repeating: value, count: count) }
func pcm(_ samples: [Int16]) -> Data { VoicePcm.data(samples[...]) }

// MARK: - PCM and framing

check(VoicePcm.int16(1.5) == 32767 && VoicePcm.int16(-2) == -32768 && VoicePcm.int16(0) == 0, "float to PCM16 clamps")
check(VoicePcm.data([1, -2][...]) == Data([0x01, 0x00, 0xFE, 0xFF]), "PCM16 is little-endian")
check(VoicePcm.samples(Data([0x01, 0x00, 0xFE, 0xFF, 0x07])) == [1, -2], "bytes back to samples, a stray byte dropped")
check(VoicePcm.level(tone(100, value: 0)) == 0 && VoicePcm.level(tone(100, value: 32767)) == 1, "level is 0 to 1")

do {
  var framer = VoiceFramer()
  check(framer.push(tone(1000)).isEmpty, "less than 100 ms makes no frame")
  let frames = framer.push(tone(2500))
  check(frames.count == 2 && frames.allSatisfy { $0.count == 1600 }, "3500 samples make two 1600-sample frames")
  framer.reset()
  check(framer.push(tone(1500)).isEmpty, "a reset drops the remainder")
  check(pcm(frames[0]).count == 3200, "a frame is 3200 bytes on the wire")
}

do {
  let converter = try VoiceMicConverter(inputRate: 48_000)
  var out: [Int16] = []
  var phase = 0.0
  for _ in 0..<10 {
    var chunk = [Float](repeating: 0, count: 4800)
    for i in 0..<chunk.count {
      chunk[i] = Float(0.5 * sin(phase))
      phase += 2 * Double.pi * 440 / 48_000
    }
    out += try converter.convert(samples: chunk)
  }
  check(abs(out.count - 16_000) <= 400, "1 s at 48 kHz becomes about 16,000 samples, less the filter delay (\(out.count))")
  let tail = out.suffix(8_000)
  let rms = (tail.map { Double($0) * Double($0) }.reduce(0, +) / Double(tail.count)).squareRoot() / 32768
  check(abs(rms - 0.5 / 2.0.squareRoot()) < 0.02, "a 440 Hz tone keeps its loudness through resampling (\(rms))")
  var framer = VoiceFramer()
  check(framer.push(out).count == out.count / 1600, "converted audio frames into 100 ms pieces")
} catch {
  check(false, "the mic converter runs: \(error)")
}

// MARK: - Speech queue

do {
  let q = VoiceSpeechQueue()
  let first = q.push(tone(2400, value: 1))
  check(first.hand.isEmpty && first.becameActive && !q.playing, "under 120 ms waits in the jitter buffer")
  let second = q.push(tone(2400, value: 2))
  check(second.hand.map(\.first) == [1, 2] && !second.becameActive && q.playing, "at 120 ms both chunks go out, in order")
  check(q.push(tone(100, value: 3)).hand.map(\.first) == [3], "while playing, a chunk goes straight out")
  check(!q.didPlay(4000, generation: q.generation), "partly played is not drained")
  check(q.played == 4000 && q.pushed == 4900, "played and pushed count samples")
  check(q.didPlay(900, generation: q.generation) && !q.active && !q.playing, "all played drains to idle")
  check(q.push(tone(100)).hand.isEmpty, "after an underrun the jitter buffer fills again")
  check(q.end().count == 1 && q.playing, "speaking_done plays what is buffered under 120 ms")
  let generation = q.generation
  check(q.flush() && q.pushed == q.played && !q.active && q.generation == generation + 1, "flush drops everything")
  check(!q.didPlay(100, generation: generation), "a report about flushed audio is ignored")
  check(!q.flush(), "flushing nothing reports nothing")
}

do {
  let q = VoiceSpeechQueue()
  _ = q.push(tone(3000, value: 5))
  _ = q.didPlay(1000, generation: q.generation)
  let again = q.rehand()
  check(again.count == 1 && again[0].count == 2000 && again[0].first == 5, "a rebuilt output gets what wasn't played")
  check(q.didPlay(2000, generation: q.generation), "and drains on the new generation")
}

do {
  let q = VoiceSpeechQueue(capSamples: 5000)
  check(!q.push(tone(4000)).overflow && q.push(tone(2000)).overflow, "more than the cap unplayed overflows")
}

// MARK: - Controller

do {
  let (controller, audio, link, host) = openSession()
  check(audio.starts == [true] && host.settled.count == 1 && host.settled[0] == nil, "open starts capture and resolves")
  check(link.texts.first == #"{"language":"en","purpose":"voice","type":"start"}"#, "the first message is start")
  controller.micSamples(tone(3200))
  check(link.binaries.isEmpty, "mic frames wait for ready")
  controller.socketText(#"{"type":"ready","speech":true}"#)
  controller.micSamples(tone(3300))
  check(link.binaries.count == 2 && link.binaries.allSatisfy { $0.count == 3200 }, "after ready, 100 ms frames go up")
  check(host.named("onVoiceEvent").first?["json"] as? String == #"{"type":"ready","speech":true}"#, "JSON reaches JavaScript as received")

  controller.setMuted(true)
  check(audio.captureChanges == [false] && !audio.capture, "mute stops capture")
  controller.micSamples(tone(3200))
  check(link.binaries.count == 2, "nothing goes up while muted")
  controller.setMuted(false)
  check(audio.captureChanges == [false, true], "unmute starts capture again")
  controller.micSamples(tone(1600))
  check(link.binaries.count == 3, "and frames flow again, without the leftovers from before mute")
}

do {
  let (controller, audio, link, host) = openSession(volume: 0.8)
  controller.socketText(#"{"type":"ready","speech":true}"#)
  controller.socketBinary(pcm(tone(4800)))
  check(link.types().filter { $0 == "playback" }.count == 1 && link.texts.last == #"{"on":true,"type":"playback"}"#, "the first speech sends playback on")
  check(audio.played.count == 1 && audio.played[0].0.count == 4800, "100 ms of speech starts playing")
  check(host.named("onPlayback").last?["state"] as? String == "playing", "onPlayback says playing")

  controller.socketText(#"{"type":"duck","on":true}"#)
  host.runScheduled(upTo: 1)
  check(abs(audio.gain - 0.2) < 0.0001, "duck lowers speech to a quarter of the volume")
  controller.socketText(#"{"type":"flush"}"#)
  host.runScheduled(upTo: 1)
  check(audio.flushes == 1 && abs(audio.gain - 0.8) < 0.0001, "flush drops speech and lifts the duck")
  check(link.texts.last == #"{"on":false,"type":"playback"}"#, "and tells the PC playback is off")
  check(host.named("onPlayback").last?["flushed"] as? Bool == true, "onPlayback says idle, flushed")

  controller.socketBinary(pcm(tone(4800)))
  controller.interrupt()
  check(audio.flushes == 2 && link.types().suffix(2) == ["playback", "interrupt"], "interrupt flushes here first, then tells the PC")

  controller.socketBinary(pcm(tone(2400)))
  check(audio.played.count == 2, "a short reply waits for the jitter target")
  controller.socketText(#"{"type":"speaking_done"}"#)
  check(audio.played.count == 3, "speaking_done plays it out")
  controller.audioPlayed(2400, generation: controller.speech.generation)
  check(link.texts.last == #"{"on":false,"type":"playback"}"#, "drained speech sends playback off")
  check(host.named("onPlayback").last?["state"] as? String == "idle", "and onPlayback says idle")
}

do {
  let (controller, audio, link, host) = openSession()
  controller.socketText(#"{"type":"ready","speech":true}"#)
  controller.lifecycle(.interruptionBegan)
  check(audio.stops == 1 && !audio.running, "an interruption stops the audio")
  check(link.types().last == "stop" && link.closes == 1, "sends stop and closes the socket")
  check(host.named("onPaused").first?["reason"] as? String == "interruption" && host.endedCount == 1, "and pauses")
  check(host.scheduled.contains { $0.0 == voiceCloseGraceSeconds }, "a close that hangs is cancelled after 5 s")
  host.runScheduled(upTo: voiceCloseGraceSeconds)
  check(link.cancels == 1, "the cancel fires")
  controller.lifecycle(.interruptionEnded(shouldResume: true))
  controller.socketText(#"{"type":"ready"}"#)
  controller.micSamples(tone(1600))
  check(audio.starts.count == 1 && host.named("onPaused").count == 1, "shouldResume restarts nothing")
  check(host.named("onVoiceEvent").count == 1, "nothing is delivered after the pause")
  controller.socketEnded(code: 1000, reason: "", status: nil, fault: nil)
  check(host.named("onClosed").isEmpty, "the socket's own end after a pause is not reported again")
}

for (event, reason, error) in [
  (VoiceLifecycle.background, "background", nil), (.routeLost, "route", nil), (.micSilenced, "interruption", nil),
  (.micMutedByHardware, "interruption", "mic_missing"),
] as [(VoiceLifecycle, String, String?)] {
  let (controller, audio, _, host) = openSession()
  controller.lifecycle(event)
  let paused = host.named("onPaused").first
  check(
    audio.stops == 1 && paused?["reason"] as? String == reason && paused?["error"] as? String == error,
    "\(event) pauses with reason \(reason)")
}

do {
  let (controller, audio, _, host) = openSession()
  controller.lifecycle(.mediaReset)
  check(audio.stops == 1 && host.named("onClosed").first?["error"] as? String == "session_lost", "a media reset ends as session_lost")
}

do {
  let (controller, audio, _, _) = openSession()
  controller.socketText(#"{"type":"ready","speech":true}"#)
  controller.socketBinary(pcm(tone(4800)))
  controller.lifecycle(.engineReconfigured)
  check(audio.rebuilds == 1 && audio.played.count == 2 && audio.played[1].1 == controller.speech.generation, "a rebuilt engine gets unplayed speech again")
}

do {
  let audio = FakeAudio()
  audio.failStart = VoiceFault(code: "mic_busy", message: "in a call")
  let host = FakeHost()
  let controller = VoiceController(id: "v", purpose: "voice", language: "en", volume: 1, muted: false, audio: audio, host: host)
  check(!controller.start() && host.settled.first??.code == "mic_busy" && audio.stops == 1, "a busy mic rejects the open")
}

do {
  let audio = FakeAudio()
  let host = FakeHost()
  let controller = VoiceController(id: "v", purpose: "voice", language: "en", volume: 1, muted: false, audio: audio, host: host)
  _ = controller.start()
  controller.socketEnded(code: 1006, reason: "", status: 403, fault: VoiceFault(code: "refused", message: "403"))
  check(host.settled.first??.code == "refused" && host.named("onClosed").isEmpty && audio.stops == 1, "a refused handshake rejects the open")
}

do {
  let (controller, audio, _, host) = openSession(muted: true)
  check(audio.starts == [false], "opening muted starts without capture")
  controller.socketEnded(code: 1008, reason: "device revoked", status: nil, fault: nil)
  let closed = host.named("onClosed").first
  check(closed?["code"] as? Int == 1008 && closed?["reason"] as? String == "device revoked", "a revoke's 1008 reaches JavaScript")
}

do {
  let (controller, _, link, host) = openSession(purpose: "dictation")
  controller.socketText(#"{"type":"ready","speech":false}"#)
  controller.socketBinary(pcm(tone(4800)))
  check(!link.types().contains("playback") && host.named("onPlayback").isEmpty, "dictation never plays speech")
  controller.socketText(#"{"type":"error","code":"asr_failed","message":"x"}"#)
  controller.micSamples(tone(3200))
  check(link.binaries.isEmpty, "after the PC's error, no mic frames go up")
}

do {
  let audio = FakeAudio()
  let host = FakeHost()
  let link = FakeLink()
  let controller = VoiceController(id: "v", purpose: "voice", language: "en", volume: 1, muted: false, audio: audio, host: host)
  _ = controller.start()
  controller.link = link
  controller.socketOpened()
  controller.socketText(#"{"type":"ready"}"#)
  for _ in 0..<(voiceSpeechCapSamples / 4800 + 1) { controller.socketBinary(pcm(tone(4800))) }
  check(host.named("onClosed").first?["error"] as? String == "session_lost" && link.cancels == 1, "speech past 60 s unplayed ends loudly")
}

do {
  let (controller, _, link, _) = openSession()
  controller.close()
  controller.close()
  check(link.types().filter { $0 == "stop" }.count == 1 && link.closes == 1, "close is idempotent")
}

check((try? voiceClientMessageType(#"{"type":"speak","text":"hi","kind":"spoken"}"#)) == "speak", "JavaScript may send speak")
for type in ["start", "stop", "playback"] {
  check((try? voiceClientMessageType(#"{"type":"\#(type)"}"#)) == nil, "JavaScript may not send \(type)")
}
check((try? voiceClientMessageType("nope")) == nil, "a message that isn't JSON is refused")

print(failed == 0 ? "all passed" : "\(failed) failed")
exit(failed == 0 ? 0 : 1)
