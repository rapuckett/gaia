// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import Foundation
import os
internal import CTFQwen4

func engineError(_ code: String, _ message: String) -> Exception {
  Exception(name: code, description: message, code: code)
}

/// The engine reads these at load and refuses to stream experts without them (tfqwen4.h).
private let requiredSettings = ["TF_QWEN4_ROUTED", "TF_QWEN4_RESIDENT_Q8", "TF_QWEN4_EXPERT_CACHE_MB"]

/// One chat session of libtfqwen4.a. The C session is not thread-safe, so every call runs on one serial queue.
final class OfflineEngine {
  private let queue = DispatchQueue(label: "ai.amd.gaia.offline-engine", qos: .userInitiated)
  private let logger = Logger(subsystem: "ai.amd.gaia.offline-engine", category: "run")
  private let emit: (String, [String: Any]) -> Void

  // Touched only on `queue`.
  private var session: OpaquePointer?
  private var applied: [String: String] = [:]
  private var loadSeconds: Double?

  private let stopLock = NSLock()
  private var stopRequested = false

  init(emit: @escaping (String, [String: Any]) -> Void) {
    self.emit = emit
  }

  deinit {
    if let session { tf_qwen4_close(session) }
  }

  func load(_ options: OfflineLoadOptions, _ promise: Promise) {
    queue.async {
      do {
        guard self.session == nil else {
          throw engineError("AlreadyLoaded", "The offline model is already loaded. Close it before loading again.")
        }
        try Self.validate(modelDir: options.modelDir, context: options.context)
        try self.apply(options.settings)
      } catch {
        OfflineSteps.log("open", "failed", ["error": offlineErrorCode(error)])
        promise.reject(error)
        return
      }
      let before = OfflineTelemetry.sample()
      var stats = TFQwen4Stats()
      OfflineSteps.log("open", "start", ["context": options.context])
      OfflineBreadcrumb.enter("open")
      let opened = options.modelDir.withCString { tf_qwen4_open($0, options.context, &stats) }
      OfflineBreadcrumb.leave()
      guard let opened else {
        let name = Self.errorName(stats)
        OfflineSteps.log("open", "failed", [
          "error": name,
          "code": Int(stats.error_code),
          "message": "tf_qwen4_open returned no session",
          "loadSeconds": stats.load_seconds,
        ])
        promise.reject(engineError("LoadFailed", "The offline model at \(options.modelDir) did not load: \(name)."))
        return
      }
      self.session = opened
      self.loadSeconds = stats.load_seconds
      OfflineSteps.log("open", "ok", ["loadSeconds": stats.load_seconds])
      promise.resolve([
        "loadSeconds": stats.load_seconds,
        "before": before.dictionary,
        "after": OfflineTelemetry.sample().dictionary,
      ])
    }
  }

  func chat(runId: String, text: String, options: OfflineChatOptions, _ promise: Promise) {
    setStop(false)
    queue.async {
      guard let session = self.session else {
        promise.reject(engineError("NotLoaded", "Load the offline model before chatting."))
        return
      }
      guard options.maxNew > 0 else {
        promise.reject(engineError("InvalidOptions", "maxNew must be at least 1, not \(options.maxNew)."))
        return
      }
      // The engine hands back no point between prefill and the first token, so the first piece ends both.
      let turn = TurnBox(runId: runId, emit: self.emit, shouldStop: { self.isStopRequested() }, onFirstPiece: { seconds in
        OfflineSteps.log("prefill", "done", ["runId": runId, "seconds": seconds])
        OfflineSteps.log("first_token", "done", ["runId": runId, "seconds": seconds])
        OfflineBreadcrumb.enter("stream")
      })
      let user = Unmanaged.passRetained(turn).toOpaque()
      var stats = TFQwen4Stats()
      OfflineSteps.log("prefill", "start", ["runId": runId, "maxNew": options.maxNew])
      OfflineBreadcrumb.enter("prefill")
      let rc = text.withCString { cText in
        tf_qwen4_chat(session, cText, strlen(cText), options.maxNew, Float(options.temperature), { user, utf8, len in
          let turn = Unmanaged<TurnBox>.fromOpaque(user!).takeUnretainedValue()
          return turn.piece(utf8, len)
        }, user, &stats)
      }
      Unmanaged<TurnBox>.fromOpaque(user).release()
      self.logTurnEnd(runId: runId, turn: turn, stats: stats, rc: rc)
      OfflineBreadcrumb.leave()
      let record = self.record(kind: "chat", runId: runId, turn: turn, stats: stats, rc: rc)
      if rc == 0 {
        promise.resolve(record)
      } else {
        promise.reject(engineError(Self.errorName(stats), "The offline reply failed: \(Self.errorName(stats))."))
      }
    }
  }

  func stop() {
    setStop(true)
  }

  func reset(_ promise: Promise) {
    queue.async {
      guard let session = self.session else {
        promise.reject(engineError("NotLoaded", "There is no offline conversation to forget."))
        return
      }
      let rc = tf_qwen4_reset(session)
      if rc == 0 { promise.resolve(nil) } else { promise.reject(engineError("ResetFailed", "The engine could not forget the conversation (code \(rc)).")) }
    }
  }

  func close(_ promise: Promise) {
    setStop(true)
    queue.async {
      let loaded = self.session != nil
      if let session = self.session { tf_qwen4_close(session) }
      OfflineSteps.log("close", "done", ["loaded": loaded])
      self.session = nil
      self.loadSeconds = nil
      promise.resolve(nil)
    }
  }

  /// The engine's exactness check: a greedy decode with its own model load, compared with a reference by the caller.
  func greedyCheck(_ options: OfflineGreedyOptions, _ promise: Promise) {
    queue.async {
      do {
        guard self.session == nil else {
          throw engineError("AlreadyLoaded", "Close the offline chat first: the greedy check loads its own copy of the model.")
        }
        try Self.validate(modelDir: options.modelDir, context: options.context)
        guard !options.promptIds.isEmpty, options.maxNew > 0 else {
          throw engineError("InvalidOptions", "The greedy check needs at least one prompt id and maxNew of at least 1.")
        }
        try self.apply(options.settings)
        let prompt = try options.promptIds.map { id -> UInt32 in
          guard let value = UInt32(exactly: id) else { throw engineError("InvalidOptions", "Prompt id \(id) is not a token id.") }
          return value
        }
        let turn = TurnBox(runId: options.runId, emit: self.emit, shouldStop: { false })
        var out = [UInt32](repeating: 0, count: options.maxNew)
        var stats = TFQwen4Stats()
        let rc = options.modelDir.withCString { dir in
          tf_qwen4_greedy(dir, prompt, prompt.count, &out, options.maxNew, options.context, &stats)
        }
        var record = self.record(kind: "greedy", runId: options.runId, turn: turn, stats: stats, rc: rc)
        guard rc == 0 else {
          throw engineError(Self.errorName(stats), "The greedy check failed: \(Self.errorName(stats)).")
        }
        record["ids"] = out.prefix(Int(stats.generated)).map { Int($0) }
        promise.resolve(record)
      } catch {
        promise.reject(error)
      }
    }
  }

  // MARK: - Settings

  /// Sets exactly `settings` for the next load, clearing what the last load set; the engine reads them at load time.
  private func apply(_ settings: [String: String]) throws {
    for name in settings.keys where !(name.hasPrefix("TF_QWEN4_") || name.hasPrefix("TF_WO_")) {
      throw engineError("InvalidSetting", "\(name) is not an engine setting (TF_QWEN4_* or TF_WO_*).")
    }
    if let missing = requiredSettings.first(where: { settings[$0] == nil }) {
      throw engineError("MissingSetting", "\(missing) must be set before the model loads.")
    }
    for name in applied.keys { unsetenv(name) }
    for (name, value) in settings { setenv(name, value, 1) }
    applied = settings
  }

  private static func validate(modelDir: String, context: Int) throws {
    guard !modelDir.isEmpty else { throw engineError("InvalidOptions", "modelDir is empty.") }
    guard context > 0 else { throw engineError("InvalidOptions", "context must be at least 1 token, not \(context).") }
    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: modelDir, isDirectory: &isDir), isDir.boolValue else {
      throw engineError("NoModel", "There is no model folder at \(modelDir).")
    }
  }

  // MARK: - Stop

  private func setStop(_ value: Bool) {
    stopLock.lock()
    stopRequested = value
    stopLock.unlock()
  }

  private func isStopRequested() -> Bool {
    stopLock.lock()
    defer { stopLock.unlock() }
    return stopRequested
  }

  // MARK: - Records

  /// A turn that never streamed a piece ended in prefill.
  private func logTurnEnd(runId: String, turn: TurnBox, stats: TFQwen4Stats, rc: Int32) {
    let tokens = Int(stats.generated)
    if turn.firstPieceAt == nil {
      if rc != 0 {
        OfflineSteps.log("prefill", "failed", ["runId": runId, "reason": Self.errorName(stats), "code": Int(stats.error_code)])
        return
      }
      OfflineSteps.log("prefill", "done", ["runId": runId, "seconds": stats.prefill_seconds, "pieces": 0])
    }
    if rc != 0 {
      OfflineSteps.log("stream", "failed", ["runId": runId, "reason": Self.errorName(stats), "code": Int(stats.error_code), "tokens": tokens])
    } else if turn.stopped {
      OfflineSteps.log("stream", "stopped", ["runId": runId, "tokens": tokens])
    } else {
      OfflineSteps.log("stream", "done", [
        "runId": runId,
        "tokens": tokens,
        "prefillSeconds": stats.prefill_seconds,
        "decodeSeconds": stats.decode_seconds,
      ])
    }
  }

  private func record(kind: String, runId: String, turn: TurnBox, stats: TFQwen4Stats, rc: Int32) -> [String: Any] {
    let end = OfflineTelemetry.sample()
    let name = rc == 0 ? nil : Self.errorName(stats)
    let load: Any = kind == "greedy" ? stats.load_seconds : (loadSeconds.map { $0 as Any } ?? NSNull())
    var record: [String: Any] = [
      "runId": runId,
      "kind": kind,
      "startedAt": ISO8601DateFormatter().string(from: turn.startedAt),
      "ok": rc == 0,
      "error": name ?? NSNull(),
      "stopped": turn.stopped,
      "ttftSeconds": turn.firstPieceAt.map { $0.timeIntervalSince(turn.startedAt) } ?? NSNull(),
      "totalSeconds": Date().timeIntervalSince(turn.startedAt),
      "loadSeconds": load,
      "prefillSeconds": stats.prefill_seconds,
      "prefillTokensPerSecond": stats.prefill_tokens_per_second,
      "decodeSeconds": stats.decode_seconds,
      "decodeTokensPerSecond": stats.decode_tokens_per_second,
      "generated": Int(stats.generated),
      "promptTokens": Int(stats.prompt_tokens),
      "contextTokens": Int(stats.context_tokens),
      "runPeakFootprintBytes": turn.peakFootprint.map { Double(max($0, end.footprintBytes ?? 0)) } ?? NSNull(),
      "minAvailableBytes": Double(min(turn.minAvailable, end.availableBytes)),
      "start": turn.start.dictionary,
      "end": end.dictionary,
      "settings": applied,
    ]
    if kind == "greedy" { record["ttftSeconds"] = NSNull() }
    log(record)
    emit("onRun", record)
    return record
  }

  /// One JSON line per run in Application Support and the unified log, for the device pass to collect.
  private func log(_ record: [String: Any]) {
    do {
      let data = try JSONSerialization.data(withJSONObject: record, options: [.sortedKeys])
      let line = String(decoding: data, as: UTF8.self)
      logger.log("GAIA_OFFLINE_RUN \(line, privacy: .public)")
      try OfflineRunLog.append(data)
    } catch {
      logger.error("GAIA_OFFLINE_RUN could not be written: \(error.localizedDescription, privacy: .public)")
    }
  }

  static func errorName(_ stats: TFQwen4Stats) -> String {
    let name = withUnsafeBytes(of: stats.error_name) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    return name.isEmpty ? "EngineError\(stats.error_code)" : name
  }
}

/// What one turn's piece callback needs: the events, the stop flag, and the time to first token and memory samples.
final class TurnBox {
  let runId: String
  let startedAt = Date()
  let start = OfflineTelemetry.sample()
  private(set) var firstPieceAt: Date?
  private(set) var stopped = false
  private(set) var peakFootprint: UInt64?
  private(set) var minAvailable: UInt64
  private let emit: (String, [String: Any]) -> Void
  private let shouldStop: () -> Bool
  private let onFirstPiece: ((TimeInterval) -> Void)?

  init(runId: String, emit: @escaping (String, [String: Any]) -> Void, shouldStop: @escaping () -> Bool, onFirstPiece: ((TimeInterval) -> Void)? = nil) {
    self.runId = runId
    self.emit = emit
    self.shouldStop = shouldStop
    self.onFirstPiece = onFirstPiece
    peakFootprint = start.footprintBytes
    minAvailable = start.availableBytes
  }

  /// Returns nonzero to end the turn, as TFQwen4Piece expects.
  func piece(_ utf8: UnsafePointer<CChar>?, _ len: Int) -> Int32 {
    if firstPieceAt == nil {
      let now = Date()
      firstPieceAt = now
      onFirstPiece?(now.timeIntervalSince(startedAt))
    }
    if let now = OfflineTelemetry.footprint()?.now { peakFootprint = max(peakFootprint ?? 0, now) }
    minAvailable = min(minAvailable, OfflineTelemetry.availableMemory())
    if let utf8, len > 0 {
      let text = String(decoding: UnsafeRawBufferPointer(start: utf8, count: len), as: UTF8.self)
      emit("onPiece", ["runId": runId, "text": text])
    }
    if shouldStop() {
      stopped = true
      return 1
    }
    return 0
  }
}
