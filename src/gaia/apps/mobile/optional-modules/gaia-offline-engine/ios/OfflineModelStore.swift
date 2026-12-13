// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import CryptoKit
import Foundation

/// Where the offline model lives: Documents/OfflineModels/<name>, kept out of iCloud and device backups (47 GB).
enum OfflineModelStore {
  static let modelName = "Qwen4-35B-A3B-NVFP4"
  /// The model the download and its checks are for, as their step lines name it.
  static let modelId = OfflineModelId.qwen4.rawValue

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

  static func defaultFolder() throws -> URL {
    try root().appendingPathComponent(modelName, isDirectory: true)
  }

  /// Documents/<name>, where Finder's file sharing puts the model folder dragged onto the app; nil when there is none.
  static func copiedFolder() throws -> URL? {
    guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
      throw engineError("NoDocuments", "The app has no Documents folder to look for a copied model in.")
    }
    let url = documents.appendingPathComponent(modelName, isDirectory: true)
    var isDir: ObjCBool = false
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) && isDir.boolValue ? url : nil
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
    var bytes: Int64 = 0
    var names: [String] = []
    if exists {
      for entry in try files.contentsOfDirectory(at: url, includingPropertiesForKeys: [.fileSizeKey]) {
        names.append(entry.lastPathComponent)
        if entry.pathExtension == "safetensors" { shards += 1 }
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
      "bytes": Double(bytes),
    ]
  }
}

enum OfflineModelDownloadSession {
  static let identifier = "ai.amd.gaia.offline-model"

  /// Never cellular, never an expensive or constrained network (a hotspot, Low Data Mode). Background, so a transfer
  /// goes on while the app is suspended.
  static func configuration() -> URLSessionConfiguration {
    let config = URLSessionConfiguration.background(withIdentifier: identifier)
    config.allowsCellularAccess = false
    config.allowsExpensiveNetworkAccess = false
    config.allowsConstrainedNetworkAccess = false
    config.isDiscretionary = false
    // A relaunch reattaches and pauses (OfflineModelDownloader), so nothing needs the app woken in the background.
    config.sessionSendsLaunchEvents = false
    config.httpMaximumConnectionsPerHost = 2
    return config
  }

  /// Resume data per file, in Application Support so a cleared cache doesn't restart a 47 GB download.
  static func resumeDataFolder() throws -> URL {
    let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let dir = support.appendingPathComponent("GaiaOfflineEngine/resume", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  /// A file's resume data, named by its path's sha256 so a nested path needs no folders.
  static func resumeFile(for path: String) throws -> URL {
    let name = SHA256.hash(data: Data(path.utf8)).map { String(format: "%02x", $0) }.joined()
    return try resumeDataFolder().appendingPathComponent("\(name).resume")
  }
}
