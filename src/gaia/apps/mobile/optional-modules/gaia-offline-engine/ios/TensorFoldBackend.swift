// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import Foundation
internal import CTFQwen4

/// The engine reads these at load and refuses to stream experts without them (tfqwen4.h).
private let requiredSettings = ["TF_QWEN4_ROUTED", "TF_QWEN4_RESIDENT_Q8", "TF_QWEN4_EXPERT_CACHE_MB"]
/// tf_qwen4_open reads the system message that heads every conversation from here (tfqwen4.h).
private let systemVariable = "TF_QWEN4_SYSTEM"

/// Qwen4-35B-A3B through libtfqwen4.a, on the phone's GPU. The engine keeps the conversation inside its session.
final class TensorFoldBackend: OfflineBackend {
  let model = OfflineModelId.qwen4
  private(set) var appliedSettings: [String: String] = [:]
  private var session: OpaquePointer?

  deinit {
    if let session { tf_qwen4_close(session) }
  }

  func prepare(modelDir: String, context: Int, settings: [String: String], system: String) throws {
    try Self.validate(modelDir: modelDir, context: context)
    try apply(settings, system: system)
  }

  func open(modelDir: String, context: Int) -> Result<Double, OfflineBackendFailure> {
    var stats = TFQwen4Stats()
    let opened = modelDir.withCString { tf_qwen4_open($0, context, &stats) }
    guard let opened else {
      return .failure(OfflineBackendFailure(
        name: Self.errorName(stats),
        code: Int(stats.error_code),
        message: "tf_qwen4_open returned no session",
        loadSeconds: stats.load_seconds
      ))
    }
    session = opened
    return .success(stats.load_seconds)
  }

  func generate(text: String, maxNew: Int, temperature: Float, turn: TurnBox) -> OfflineTurnStats {
    guard let session else {
      return OfflineTurnStats(failure: OfflineBackendFailure(name: "NotLoaded", code: -1, message: "no session"))
    }
    let user = Unmanaged.passRetained(turn).toOpaque()
    var stats = TFQwen4Stats()
    let rc = text.withCString { cText in
      tf_qwen4_chat(session, cText, strlen(cText), maxNew, temperature, { user, utf8, len in
        let turn = Unmanaged<TurnBox>.fromOpaque(user!).takeUnretainedValue()
        return turn.piece(utf8, len)
      }, user, &stats)
    }
    Unmanaged<TurnBox>.fromOpaque(user).release()
    return Self.turnStats(stats, rc: rc)
  }

  func reset() -> OfflineBackendFailure? {
    guard let session else { return OfflineBackendFailure(name: "NotLoaded", code: -1, message: "no session") }
    let rc = tf_qwen4_reset(session)
    return rc == 0 ? nil : OfflineBackendFailure(name: "ResetFailed", code: Int(rc), message: "code \(rc)")
  }

  func close() {
    if let session { tf_qwen4_close(session) }
    session = nil
  }

  /// The engine's exactness check: a greedy decode with its own model load. Only this engine has one.
  static func greedy(modelDir: String, promptIds: [Int], maxNew: Int, context: Int, settings: [String: String]) throws -> (OfflineTurnStats, [Int], [String: String]) {
    let backend = TensorFoldBackend()
    try validate(modelDir: modelDir, context: context)
    guard !promptIds.isEmpty, maxNew > 0 else {
      throw engineError("InvalidOptions", "The greedy check needs at least one prompt id and maxNew of at least 1.")
    }
    try backend.apply(settings, system: "")
    let prompt = try promptIds.map { id -> UInt32 in
      guard let value = UInt32(exactly: id) else { throw engineError("InvalidOptions", "Prompt id \(id) is not a token id.") }
      return value
    }
    var out = [UInt32](repeating: 0, count: maxNew)
    var stats = TFQwen4Stats()
    let rc = modelDir.withCString { dir in
      tf_qwen4_greedy(dir, prompt, prompt.count, &out, maxNew, context, &stats)
    }
    var turn = turnStats(stats, rc: rc)
    turn.loadSeconds = stats.load_seconds
    let ids = rc == 0 ? out.prefix(Int(stats.generated)).map { Int($0) } : []
    return (turn, ids, backend.appliedSettings)
  }

  // MARK: - Settings

  /// The process environment the engine reads; shared by every TensorFold load in this process.
  private static var processApplied: [String: String] = [:]

  /// Sets exactly `settings` and the system message for the next load, clearing what the last load set; the engine reads
  /// them at load time.
  private func apply(_ settings: [String: String], system: String) throws {
    for name in settings.keys where !(name.hasPrefix("TF_QWEN4_") || name.hasPrefix("TF_WO_")) {
      throw engineError("InvalidSetting", "\(name) is not an engine setting (TF_QWEN4_* or TF_WO_*).")
    }
    if settings[systemVariable] != nil {
      throw engineError("InvalidSetting", "\(systemVariable) comes from the load's system prompt, so its run records name it; it is not a setting.")
    }
    if let missing = requiredSettings.first(where: { settings[$0] == nil }) {
      throw engineError("MissingSetting", "\(missing) must be set before the model loads.")
    }
    for name in Self.processApplied.keys { unsetenv(name) }
    for (name, value) in settings { setenv(name, value, 1) }
    if system.isEmpty { unsetenv(systemVariable) } else { setenv(systemVariable, system, 1) }
    Self.processApplied = settings
    appliedSettings = settings
  }

  static func validate(modelDir: String, context: Int) throws {
    guard !modelDir.isEmpty else { throw engineError("InvalidOptions", "modelDir is empty.") }
    guard context > 0 else { throw engineError("InvalidOptions", "context must be at least 1 token, not \(context).") }
    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: modelDir, isDirectory: &isDir), isDir.boolValue else {
      throw engineError("NoModel", "There is no model folder at \(modelDir).")
    }
  }

  private static func turnStats(_ stats: TFQwen4Stats, rc: Int32) -> OfflineTurnStats {
    OfflineTurnStats(
      failure: rc == 0 ? nil : OfflineBackendFailure(name: errorName(stats), code: Int(stats.error_code), message: "rc \(rc)"),
      generated: Int(stats.generated),
      promptTokens: Int(stats.prompt_tokens),
      contextTokens: Int(stats.context_tokens),
      prefillSeconds: stats.prefill_seconds,
      prefillTokensPerSecond: stats.prefill_tokens_per_second,
      decodeSeconds: stats.decode_seconds,
      decodeTokensPerSecond: stats.decode_tokens_per_second
    )
  }

  static func errorName(_ stats: TFQwen4Stats) -> String {
    let name = withUnsafeBytes(of: stats.error_name) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    return name.isEmpty ? "EngineError\(stats.error_code)" : name
  }
}
