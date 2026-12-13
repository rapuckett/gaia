// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import Foundation

/// The models a load can name; each runs on its own engine.
enum OfflineModelId: String, CaseIterable {
  /// Qwen4-35B-A3B NVFP4 on TensorFold. A load that names no model gets this one, as build 40's JS expects.
  case qwen4 = "qwen4-35b-a3b"
  /// Qwen3.5-2B, a Q4 GGUF, on llama.cpp.
  case qwen35Small = "qwen3.5-2b-q4"

  static func from(_ name: String) throws -> OfflineModelId {
    if name.isEmpty { return .qwen4 }
    guard let model = OfflineModelId(rawValue: name) else {
      let known = allCases.map(\.rawValue).joined(separator: ", ")
      throw engineError("UnknownModel", "\"\(name)\" is not an offline model; the engine runs \(known).")
    }
    return model
  }

  func makeBackend() -> OfflineBackend {
    switch self {
    case .qwen4: return TensorFoldBackend()
    case .qwen35Small: return LlamaBackend()
    }
  }
}

/// Why an engine call failed, in the engine's own words: a name for the step logs and records, and its numeric code.
struct OfflineBackendFailure: Error {
  let name: String
  let code: Int
  let message: String
  var loadSeconds: Double?
}

/// What one turn measured, whatever engine ran it.
struct OfflineTurnStats {
  var failure: OfflineBackendFailure?
  var generated = 0
  var promptTokens = 0
  var contextTokens = 0
  var prefillSeconds = 0.0
  var prefillTokensPerSecond = 0.0
  var decodeSeconds = 0.0
  var decodeTokensPerSecond = 0.0
  /// Set only by a turn that loads its own model (the greedy check).
  var loadSeconds: Double?
}

/**
 * One engine behind the offline chat. Every call comes from OfflineEngine's serial queue, so a backend needs no locking
 * of its own. A turn streams through `turn`, which samples telemetry, writes the step lines and says when to stop.
 */
protocol OfflineBackend: AnyObject {
  var model: OfflineModelId { get }
  /// The switches the last load applied, as the run records show them.
  var appliedSettings: [String: String] { get }
  /// Checks the folder and switches before anything loads; throws the Exception the load is rejected with.
  func prepare(modelDir: String, context: Int, settings: [String: String]) throws
  /// Loads the model; returns its load seconds.
  func open(modelDir: String, context: Int) -> Result<Double, OfflineBackendFailure>
  /// Streams one reply to `text` through `turn`.
  func generate(text: String, maxNew: Int, temperature: Float, turn: TurnBox) -> OfflineTurnStats
  /// Forgets the conversation; the model stays loaded.
  func reset() -> OfflineBackendFailure?
  func close()
}
