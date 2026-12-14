// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import CryptoKit
import Foundation

/// Where each offline model lives: Documents/OfflineModels/<name>, kept out of iCloud and device backups.
enum OfflineModelStore {
  /// The Large model's folder, named as builds 40 to 42 named it so their downloads still open.
  static let modelName = "Qwen4-35B-A3B-NVFP4"
  /// The model the download and its checks are for, as their step lines name it.
  static let modelId = OfflineModelId.qwen4.rawValue

  /// The engine model id for a model folder: the Large folder is Qwen4, any other is the Small model.
  static func modelId(forFolder name: String) -> String {
    name == modelName ? OfflineModelId.qwen4.rawValue : OfflineModelId.qwen35Small.rawValue
  }

  /// A folder name from JavaScript becomes a path, so it is checked before anything is built from it.
  static func checkName(_ name: String) throws {
    guard name.range(of: #"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"#, options: .regularExpression) != nil else {
      throw engineError("InvalidModel", "\(name) is not a model folder name.")
    }
  }

  static func root() throws -> URL {
    guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
      throw engineError("NoDocuments", "The app has no Documents folder to keep the offline model in.")
    }
    var dir = documents.appendingPathComponent("OfflineModels", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try dir.setResourceValues(values)
    return dir
  }

  static func defaultFolder(_ name: String = modelName) throws -> URL {
    try checkName(name)
    return try root().appendingPathComponent(name, isDirectory: true)
  }

  /// Documents/<name>, where Finder's file sharing puts the model folder dragged onto the app; nil when there is none.
  static func copiedFolder(_ name: String = modelName) throws -> URL? {
    try checkName(name)
    guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
      throw engineError("NoDocuments", "The app has no Documents folder to look for a copied model in.")
    }
    let url = documents.appendingPathComponent(name, isDirectory: true)
    var isDir: ObjCBool = false
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) && isDir.boolValue ? url : nil
  }

  /// The phone's installed memory, which decides whether the Large model is offered.
  static func physicalMemory() -> Double {
    Double(ProcessInfo.processInfo.physicalMemory)
  }

  /// Free bytes on the volume that holds the model folder, as iOS counts room it would make for important data.
  static func freeSpace() throws -> Int64 {
    let values = try root().resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    guard let free = values.volumeAvailableCapacityForImportantUsage else {
      throw engineError("NoFreeSpace", "iOS didn't say how much space is free for the offline model.")
    }
    return free
  }

  /// What a load needs, checked before it starts so a missing file is named instead of failing deep in the engine.
  static func status(of path: String) throws -> [String: Any] {
    let url = URL(fileURLWithPath: path, isDirectory: true)
    let files = FileManager.default
    var isDir: ObjCBool = false
    let exists = files.fileExists(atPath: url.path, isDirectory: &isDir) && isDir.boolValue
    var shards = 0
    var ggufs = 0
    var bytes: Int64 = 0
    var names: [String] = []
    if exists {
      for entry in try files.contentsOfDirectory(at: url, includingPropertiesForKeys: [.fileSizeKey]) {
        names.append(entry.lastPathComponent)
        if entry.pathExtension == "safetensors" { shards += 1 }
        if entry.pathExtension == "gguf" { ggufs += 1 }
        // Folders have no size of their own.
        bytes += Int64(try entry.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
      }
    }
    let hasTemplate = names.contains("chat_template.jinja")
      || files.fileExists(atPath: url.appendingPathComponent("tokenizer-compat/chat_template.jinja").path)
    return [
      "path": url.path,
      "exists": exists,
      "hasConfig": names.contains("config.json"),
      "hasTokenizer": names.contains("tokenizer.json"),
      "hasChatTemplate": hasTemplate,
      "shards": shards,
      "ggufs": ggufs,
      "bytes": Double(bytes),
    ]
  }
}

enum OfflineModelDownloadSession {
  static let identifier = "ai.amd.gaia.offline-model"

  /// One background session per model; the Large model keeps the identifier builds 40 to 42 used, so their transfers reattach.
  static func sessionIdentifier(for model: String) -> String {
    model == OfflineModelStore.modelName ? identifier : "\(identifier).\(model)"
  }

  /// The model folder a session identifier is for; nil for a session that isn't a model download.
  static func model(forSessionIdentifier session: String) -> String? {
    if session == identifier { return OfflineModelStore.modelName }
    guard session.hasPrefix("\(identifier).") else { return nil }
    let model = String(session.dropFirst(identifier.count + 1))
    do {
      try OfflineModelStore.checkName(model)
    } catch {
      return nil
    }
    return model
  }

  /// Never cellular, never an expensive or constrained network (a hotspot, Low Data Mode). Background, so a transfer
  /// goes on while the app is suspended or ended by iOS.
  static func configuration(for model: String) -> URLSessionConfiguration {
    let config = URLSessionConfiguration.background(withIdentifier: sessionIdentifier(for: model))
    config.allowsCellularAccess = false
    config.allowsExpensiveNetworkAccess = false
    config.allowsConstrainedNetworkAccess = false
    config.isDiscretionary = false
    // iOS wakes or relaunches the app when a file lands, so the next file starts and the finish is announced.
    config.sessionSendsLaunchEvents = true
    config.httpMaximumConnectionsPerHost = 2
    return config
  }

  /// Resume data per file, in Application Support so a cleared cache doesn't restart a big download.
  static func resumeDataFolder(for model: String) throws -> URL {
    let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let dir = support.appendingPathComponent(model == OfflineModelStore.modelName ? "GaiaOfflineEngine/resume" : "GaiaOfflineEngine/resume-\(model)", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  /// A file's resume data, named by its path's sha256 so a nested path needs no folders.
  static func resumeFile(for path: String, model: String) throws -> URL {
    let name = SHA256.hash(data: Data(path.utf8)).map { String(format: "%02x", $0) }.joined()
    return try resumeDataFolder(for: model).appendingPathComponent("\(name).resume")
  }
}
