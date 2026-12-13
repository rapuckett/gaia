// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import Foundation
import os

func engineError(_ code: String, _ message: String) -> Exception {
  Exception(name: code, description: message, code: code)
}

/// The offline chat session: one loaded model on its engine. No engine is thread-safe, so every call runs on one serial queue.
final class OfflineEngine {
  private let queue = DispatchQueue(label: "ai.amd.gaia.offline-engine", qos: .userInitiated)
  private let logger = Logger(subsystem: "ai.amd.gaia.offline-engine", category: "run")
  private let emit: (String, [String: Any]) -> Void

  // Touched only on `queue`.
  private var backend: OfflineBackend?
  private var loadSeconds: Double?
  private var systemPrompt: OfflineSystemPrompt?

  private let stopLock = NSLock()
  private var stopRequested = false

  init(emit: @escaping (String, [String: Any]) -> Void) {
    self.emit = emit
  }

  deinit {
    backend?.close()
  }

  func load(_ options: OfflineLoadOptions, _ promise: Promise) {
    queue.async {
      let next: OfflineBackend
      let system: OfflineSystemPrompt?
      do {
        let model = try OfflineModelId.from(options.model)
        guard self.backend == nil else {
          throw engineError("AlreadyLoaded", "The offline model is already loaded. Close it before loading again.")
        }
        system = try OfflineSystemPrompt.from(options.system)
        next = model.makeBackend()
        try next.prepare(modelDir: options.modelDir, context: options.context, settings: options.settings, system: system?.text ?? "")
      } catch {
        OfflineSteps.log(options.model.isEmpty ? OfflineModelId.qwen4.rawValue : options.model, "open", "failed", ["error": offlineErrorCode(error)])
        promise.reject(error)
        return
      }
      let model = next.model.rawValue
      let before = OfflineTelemetry.sample()
      OfflineSteps.log(model, "open", "start", ["context": options.context, "systemPrompt": system?.stamp ?? NSNull()])
      OfflineBreadcrumb.enter("open", model: model)
      let opened = next.open(modelDir: options.modelDir, context: options.context)
      OfflineBreadcrumb.leave()
      switch opened {
      case .failure(let failure):
        OfflineSteps.log(model, "open", "failed", [
          "error": failure.name,
          "code": failure.code,
          "message": failure.message,
          "loadSeconds": failure.loadSeconds.map { $0 as Any } ?? NSNull(),
        ])
        promise.reject(engineError("LoadFailed", "The offline model at \(options.modelDir) did not load: \(failure.name)."))
      case .success(let seconds):
        self.backend = next
        self.loadSeconds = seconds
        self.systemPrompt = system
        OfflineSteps.log(model, "open", "ok", ["loadSeconds": seconds])
        promise.resolve([
          "model": model,
          "loadSeconds": seconds,
          "before": before.dictionary,
          "after": OfflineTelemetry.sample().dictionary,
        ])
      }
    }
  }

  func chat(runId: String, text: String, options: OfflineChatOptions, _ promise: Promise) {
    setStop(false)
    queue.async {
      guard let backend = self.backend else {
        promise.reject(engineError("NotLoaded", "Load the offline model before chatting."))
        return
      }
      guard options.maxNew > 0 else {
        promise.reject(engineError("InvalidOptions", "maxNew must be at least 1, not \(options.maxNew)."))
        return
      }
      let model = backend.model.rawValue
      let turn = TurnBox(
        runId: runId,
        emit: self.emit,
        shouldStop: { self.isStopRequested() },
        onPrefillDone: { seconds in
          OfflineSteps.log(model, "prefill", "done", ["runId": runId, "seconds": seconds])
          OfflineBreadcrumb.enter("stream", model: model)
        },
        onFirstPiece: { seconds in
          OfflineSteps.log(model, "first_token", "done", ["runId": runId, "seconds": seconds])
        }
      )
      OfflineSteps.log(model, "prefill", "start", ["runId": runId, "maxNew": options.maxNew])
      OfflineBreadcrumb.enter("prefill", model: model)
      let stats = backend.generate(text: text, maxNew: options.maxNew, temperature: Float(options.temperature), turn: turn)
      self.logTurnEnd(model: model, runId: runId, turn: turn, stats: stats)
      OfflineBreadcrumb.leave()
      let record = self.record(kind: "chat", model: model, runId: runId, turn: turn, stats: stats, settings: backend.appliedSettings)
      if let failure = stats.failure {
        promise.reject(engineError(failure.name, "The offline reply failed: \(failure.name)."))
      } else {
        promise.resolve(record)
      }
    }
  }

  func stop() {
    setStop(true)
  }

  func reset(_ promise: Promise) {
    queue.async {
      guard let backend = self.backend else {
        promise.reject(engineError("NotLoaded", "There is no offline conversation to forget."))
        return
      }
      if let failure = backend.reset() {
        promise.reject(engineError("ResetFailed", "The engine could not forget the conversation (\(failure.name), code \(failure.code))."))
      } else {
        promise.resolve(nil)
      }
    }
  }

  func close(_ promise: Promise) {
    setStop(true)
    queue.async {
      let model = self.backend?.model.rawValue
      self.backend?.close()
      OfflineSteps.log(model, "close", "done", ["loaded": model != nil])
      self.backend = nil
      self.loadSeconds = nil
      self.systemPrompt = nil
      promise.resolve(nil)
    }
  }

  /// TensorFold's exactness check: a greedy decode with its own model load, compared with a reference by the caller.
  func greedyCheck(_ options: OfflineGreedyOptions, _ promise: Promise) {
    queue.async {
      do {
        guard self.backend == nil else {
          throw engineError("AlreadyLoaded", "Close the offline chat first: the greedy check loads its own copy of the model.")
        }
        let turn = TurnBox(runId: options.runId, emit: self.emit, shouldStop: { false })
        let (stats, ids, settings) = try TensorFoldBackend.greedy(
          modelDir: options.modelDir,
          promptIds: options.promptIds,
          maxNew: options.maxNew,
          context: options.context,
          settings: options.settings
        )
        var record = self.record(kind: "greedy", model: OfflineModelId.qwen4.rawValue, runId: options.runId, turn: turn, stats: stats, settings: settings)
        if let failure = stats.failure {
          throw engineError(failure.name, "The greedy check failed: \(failure.name).")
        }
        record["ids"] = ids
        promise.resolve(record)
      } catch {
        promise.reject(error)
      }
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

  /// A turn whose engine never said prefill ended, and that streamed no piece, ended in prefill.
  private func logTurnEnd(model: String, runId: String, turn: TurnBox, stats: OfflineTurnStats) {
    if turn.firstPieceAt == nil && !turn.prefillMarked {
      if let failure = stats.failure {
        OfflineSteps.log(model, "prefill", "failed", ["runId": runId, "reason": failure.name, "code": failure.code])
        return
      }
      OfflineSteps.log(model, "prefill", "done", ["runId": runId, "seconds": stats.prefillSeconds, "pieces": 0])
    }
    if let failure = stats.failure {
      OfflineSteps.log(model, "stream", "failed", ["runId": runId, "reason": failure.name, "code": failure.code, "tokens": stats.generated])
    } else if turn.stopped {
      OfflineSteps.log(model, "stream", "stopped", ["runId": runId, "tokens": stats.generated])
    } else {
      OfflineSteps.log(model, "stream", "done", [
        "runId": runId,
        "tokens": stats.generated,
        "prefillSeconds": stats.prefillSeconds,
        "decodeSeconds": stats.decodeSeconds,
      ])
    }
  }

  private func record(kind: String, model: String, runId: String, turn: TurnBox, stats: OfflineTurnStats, settings: [String: String]) -> [String: Any] {
    let end = OfflineTelemetry.sample()
    let load: Any = kind == "greedy" ? (stats.loadSeconds ?? 0) : (loadSeconds.map { $0 as Any } ?? NSNull())
    var record: [String: Any] = [
      "runId": runId,
      "kind": kind,
      "model": model,
      "startedAt": ISO8601DateFormatter().string(from: turn.startedAt),
      "ok": stats.failure == nil,
      "error": stats.failure?.name ?? NSNull(),
      "stopped": turn.stopped,
      "ttftSeconds": turn.firstPieceAt.map { $0.timeIntervalSince(turn.startedAt) } ?? NSNull(),
      "totalSeconds": Date().timeIntervalSince(turn.startedAt),
      "loadSeconds": load,
      "prefillSeconds": stats.prefillSeconds,
      "prefillTokensPerSecond": stats.prefillTokensPerSecond,
      "decodeSeconds": stats.decodeSeconds,
      "decodeTokensPerSecond": stats.decodeTokensPerSecond,
      "generated": stats.generated,
      "promptTokens": stats.promptTokens,
      "contextTokens": stats.contextTokens,
      "runPeakFootprintBytes": turn.peakFootprint.map { Double(max($0, end.footprintBytes ?? 0)) } ?? NSNull(),
      "minAvailableBytes": Double(min(turn.minAvailable, end.availableBytes)),
      "start": turn.start.dictionary,
      "end": end.dictionary,
      "settings": settings,
      // A greedy check loads its own model from token ids, with no system message.
      "systemPrompt": kind == "greedy" ? NSNull() : (systemPrompt?.stamp ?? NSNull()),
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
}

/// What one turn's piece callback needs: the events, the stop flag, the step hooks and the memory samples.
final class TurnBox {
  let runId: String
  let startedAt = Date()
  let start = OfflineTelemetry.sample()
  private(set) var firstPieceAt: Date?
  private(set) var prefillMarked = false
  private(set) var stopped = false
  private(set) var peakFootprint: UInt64?
  private(set) var minAvailable: UInt64
  private let emit: (String, [String: Any]) -> Void
  private let shouldStop: () -> Bool
  private let onPrefillDone: ((TimeInterval) -> Void)?
  private let onFirstPiece: ((TimeInterval) -> Void)?

  init(
    runId: String,
    emit: @escaping (String, [String: Any]) -> Void,
    shouldStop: @escaping () -> Bool,
    onPrefillDone: ((TimeInterval) -> Void)? = nil,
    onFirstPiece: ((TimeInterval) -> Void)? = nil
  ) {
    self.runId = runId
    self.emit = emit
    self.shouldStop = shouldStop
    self.onPrefillDone = onPrefillDone
    self.onFirstPiece = onFirstPiece
    peakFootprint = start.footprintBytes
    minAvailable = start.availableBytes
  }

  /// For an engine that knows when prefill ends; one that doesn't (TensorFold) has its first piece end it.
  func prefillDone() {
    guard !prefillMarked else { return }
    prefillMarked = true
    onPrefillDone?(Date().timeIntervalSince(startedAt))
  }

  var stopWanted: Bool { shouldStop() }

  /// Returns nonzero to end the turn, as TFQwen4Piece expects.
  func piece(_ utf8: UnsafePointer<CChar>?, _ len: Int) -> Int32 {
    if firstPieceAt == nil {
      let now = Date()
      firstPieceAt = now
      if !prefillMarked {
        prefillMarked = true
        onPrefillDone?(now.timeIntervalSince(startedAt))
      }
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
