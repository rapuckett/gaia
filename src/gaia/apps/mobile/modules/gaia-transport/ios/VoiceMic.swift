// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AVFoundation

/// Turns the mic tap's buffers (the hardware's rate, Float32, possibly several voice-processing channels) into
/// PCM16 16 kHz mono. Channel 0 is taken first, then resampled with AVAudioConverter's filters, which keep
/// state across buffers.
final class VoiceMicConverter {
  let inputRate: Double
  private let mono: AVAudioFormat
  private let output: AVAudioFormat
  private let converter: AVAudioConverter

  init(inputRate: Double) throws {
    guard inputRate > 0,
      let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: inputRate, channels: 1, interleaved: false),
      let output = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: Double(voiceMicRate), channels: 1, interleaved: true),
      let converter = AVAudioConverter(from: mono, to: output)
    else {
      throw VoiceFault(
        code: "mic_missing", message: "The microphone reported a format this phone can't convert (\(inputRate) Hz).")
    }
    self.inputRate = inputRate
    self.mono = mono
    self.output = output
    self.converter = converter
  }

  /// Channel 0 of `buffer` as PCM16 16 kHz; empty while the resampler fills its filter.
  func convert(_ buffer: AVAudioPCMBuffer) throws -> [Int16] {
    let frames = Int(buffer.frameLength)
    guard frames > 0 else { return [] }
    guard buffer.format.sampleRate == inputRate,
      let input = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: AVAudioFrameCount(frames))
    else { throw failed("a \(buffer.format.sampleRate) Hz buffer reached a \(inputRate) Hz converter") }
    input.frameLength = AVAudioFrameCount(frames)
    let dest = input.floatChannelData![0]
    // Interleaved data puts channel 0 at every Nth sample.
    let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
    if let floats = buffer.floatChannelData {
      for i in 0..<frames { dest[i] = floats[0][i * stride] }
    } else if let ints = buffer.int16ChannelData {
      for i in 0..<frames { dest[i] = VoicePcm.float(ints[0][i * stride]) }
    } else {
      throw failed("the microphone's samples are neither Float32 nor PCM16")
    }
    return try convert(input, frames: frames)
  }

  /// Float samples at the input rate, for tests and for taps that already hold mono floats.
  func convert(samples: [Float]) throws -> [Int16] {
    guard !samples.isEmpty else { return [] }
    guard let input = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: AVAudioFrameCount(samples.count)) else {
      throw failed("no buffer for \(samples.count) samples")
    }
    input.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { input.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count) }
    return try convert(input, frames: samples.count)
  }

  private func convert(_ input: AVAudioPCMBuffer, frames: Int) throws -> [Int16] {
    let capacity = AVAudioFrameCount((Double(frames) * Double(voiceMicRate) / inputRate).rounded(.up) + 64)
    guard let out = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: capacity) else {
      throw failed("no buffer for \(capacity) converted samples")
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
      return input
    }
    guard status != .error, error == nil, let data = out.int16ChannelData else {
      throw failed(error?.localizedDescription ?? "AVAudioConverter status \(status.rawValue)")
    }
    return Array(UnsafeBufferPointer(start: data[0], count: Int(out.frameLength)))
  }

  private func failed(_ why: String) -> VoiceFault {
    VoiceFault(code: "mic_busy", message: "The microphone's audio couldn't be converted for the PC: \(why).")
  }
}
