// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import Foundation
import os

private let stepLogger = Logger(subsystem: "ai.amd.gaia.offline-engine", category: "step")

private let timestamps: ISO8601DateFormatter = {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return formatter
}()

func offlineTimestamp(_ date: Date = Date()) -> String {
  timestamps.string(from: date)
}

/// The code an error carries into a step line: an Exception's code, else its type, never its message.
func offlineErrorCode(_ error: Error) -> String {
  if let exception = error as? Exception { return exception.code }
  return String(describing: type(of: error))
}

/// Application Support/GaiaOfflineEngine/runs.jsonl: run records, step lines and suspected crashes, one JSON object a line.
enum OfflineRunLog {
  /// Runs, the download and the check append from different queues.
  private static let lock = NSLock()

  static func folder() throws -> URL {
    let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let dir = support.appendingPathComponent("GaiaOfflineEngine", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  static func file() throws -> URL {
    let file = try folder().appendingPathComponent("runs.jsonl")
    if !FileManager.default.fileExists(atPath: file.path) {
      guard FileManager.default.createFile(atPath: file.path, contents: nil) else {
        throw engineError("RunLog", "Could not create \(file.path).")
      }
    }
    return file
  }

  /// runs.jsonl as a file URL once something has written to it; nil before that.
  static func written() throws -> URL? {
    let file = try folder().appendingPathComponent("runs.jsonl")
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    let size = (try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.int64Value ?? 0
    return size > 0 ? file : nil
  }

  /// Appends one line; a line a killed process left unfinished gets its newline first, so the new one stays whole.
  static func append(_ line: Data) throws {
    lock.lock()
    defer { lock.unlock() }
    let handle = try FileHandle(forUpdating: try file())
    do {
      let end = try handle.seekToEnd()
      var bytes = line + Data("\n".utf8)
      if end > 0 {
        try handle.seek(toOffset: end - 1)
        if try handle.read(upToCount: 1) != Data("\n".utf8) { bytes = Data("\n".utf8) + bytes }
        try handle.seekToEnd()
      }
      try handle.write(contentsOf: bytes)
    } catch {
      try handle.close()
      throw error
    }
    try handle.close()
  }

  /// The last line, parsed; nil when the log is empty or absent.
  static func newest() throws -> [String: Any]? {
    lock.lock()
    defer { lock.unlock() }
    guard let file = try written() else { return nil }
    let handle = try FileHandle(forReadingFrom: file)
    let tail: Data
    do {
      let end = try handle.seekToEnd()
      try handle.seek(toOffset: end > 65_536 ? end - 65_536 : 0)
      tail = try handle.readToEnd() ?? Data()
    } catch {
      try handle.close()
      throw error
    }
    try handle.close()
    guard let line = tail.split(separator: UInt8(ascii: "\n")).last else { return nil }
    guard let entry = try JSONSerialization.jsonObject(with: Data(line)) as? [String: Any] else {
      throw engineError("RunLog", "The newest line of runs.jsonl is not a JSON object.")
    }
    return entry
  }
}

/**
 * One line per step of a run, in the unified log (GAIA_OFFLINE_STEP) and runs.jsonl, naming the model it is for (null for a
 * close with nothing loaded). Never pass prompt or reply text.
 */
enum OfflineSteps {
  static func log(_ model: String?, _ step: String, _ phase: String, _ fields: [String: Any] = [:]) {
    var entry = fields
    entry["kind"] = "step"
    entry["model"] = model ?? NSNull()
    entry["step"] = step
    entry["phase"] = phase
    entry["at"] = offlineTimestamp()
    write(entry, prefix: "\(step) \(phase)")
  }

  /// The previous process ended during `step`, as its breadcrumb says.
  fileprivate static func crashSuspected(_ crumb: [String: Any]) {
    var entry: [String: Any] = ["kind": "crash_suspected", "at": offlineTimestamp()]
    for key in ["step", "model", "startedAt", "build"] { entry[key] = crumb[key] ?? NSNull() }
    write(entry, prefix: "crash_suspected \(crumb["step"] as? String ?? "unknown")")
  }

  private static func write(_ entry: [String: Any], prefix: String) {
    // JSONSerialization raises an Objective-C exception, not a Swift error, on a non-finite number.
    guard JSONSerialization.isValidJSONObject(entry) else {
      stepLogger.error("GAIA_OFFLINE_STEP \(prefix, privacy: .public) has a value JSON can't hold")
      return
    }
    do {
      let data = try JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys])
      stepLogger.log("GAIA_OFFLINE_STEP \(prefix, privacy: .public) \(String(decoding: data, as: UTF8.self), privacy: .public)")
      try OfflineRunLog.append(data)
    } catch {
      stepLogger.error("GAIA_OFFLINE_STEP \(prefix, privacy: .public) could not be written: \(error.localizedDescription, privacy: .public)")
    }
  }
}

/**
 * Application Support/GaiaOfflineEngine/last-step.json, written before a step that can take the process down (open,
 * prefill, stream) on either engine, naming the model, and removed when it ends. Found at the next launch, it names the
 * step the last process died in. Every write is synchronous, so a crash right after `enter` still leaves it on disk.
 */
enum OfflineBreadcrumb {
  /// Set per process, so a JS reload's new module doesn't take a turn still running for a crash.
  private static let launch = UUID().uuidString

  private static func file() throws -> URL {
    try OfflineRunLog.folder().appendingPathComponent("last-step.json")
  }

  private static var build: String {
    let info = Bundle.main.infoDictionary
    let version = info?["CFBundleShortVersionString"] as? String ?? "?"
    let number = info?["CFBundleVersion"] as? String ?? "?"
    return "\(version) (\(number))"
  }

  static func enter(_ step: String, model: String) {
    let crumb: [String: Any] = ["step": step, "model": model, "startedAt": offlineTimestamp(), "build": build, "launch": launch]
    do {
      try JSONSerialization.data(withJSONObject: crumb, options: [.sortedKeys]).write(to: try file(), options: .atomic)
    } catch {
      stepLogger.error("The breadcrumb for \(step, privacy: .public) could not be written: \(error.localizedDescription, privacy: .public)")
    }
  }

  static func leave() {
    do {
      let url = try file()
      if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
    } catch {
      stepLogger.error("The breadcrumb could not be cleared: \(error.localizedDescription, privacy: .public)")
    }
  }

  /// At module init: a breadcrumb another process left means it died during that step; record it once and clear it.
  static func checkPreviousRun() {
    do {
      let url = try file()
      guard FileManager.default.fileExists(atPath: url.path) else { return }
      let crumb = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] ?? [:]
      if crumb["launch"] as? String == launch { return }
      OfflineSteps.crashSuspected(crumb)
      try FileManager.default.removeItem(at: url)
    } catch {
      stepLogger.error("The last run's breadcrumb could not be read: \(error.localizedDescription, privacy: .public)")
    }
  }

  /// The newest runs.jsonl entry when it is a suspected crash; nil otherwise.
  static func lastCrash() throws -> [String: Any]? {
    guard let entry = try OfflineRunLog.newest(), entry["kind"] as? String == "crash_suspected" else { return nil }
    return ["step": entry["step"] as? String ?? "unknown", "model": entry["model"] ?? NSNull(), "startedAt": entry["startedAt"] ?? NSNull()]
  }
}
