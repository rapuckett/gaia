// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import Foundation

/// Where the offline model lives: Documents/OfflineModels/<name>, kept out of iCloud and device backups (47 GB).
enum OfflineModelStore {
  static let modelName = "Qwen4-35B-A3B-NVFP4"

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

/// One file of the model repo, as the download plan lists it.
struct OfflineModelFile {
  let path: String
  let bytes: Int64
  /// The Hugging Face LFS sha256, checked once the file is whole.
  let sha256: String?
}

/// How far a download has come, per file and in total.
struct OfflineModelDownloadProgress {
  let receivedBytes: Int64
  let totalBytes: Int64
  let finishedFiles: [String]
  let pausedForNetwork: Bool
}

/// The model download's contract: resumable, Wi-Fi only, in a background URLSession so it survives the app being
/// suspended. Nothing implements it yet; the model is not downloaded by this build.
protocol OfflineModelDownloading: AnyObject {
  /// Starts or resumes every file not yet whole in `folder`, from `https://huggingface.co/<repo>/resolve/<revision>/<path>`.
  func start(repo: String, revision: String, files: [OfflineModelFile], into folder: URL) throws
  /// Stops and keeps each file's resume data, so `start` picks up where it left off.
  func pause()
  /// Stops and deletes the partial files and their resume data.
  func cancel() throws
  var progress: OfflineModelDownloadProgress { get }
  /// The system relaunched the app for the background session (UIApplicationDelegate's handleEventsForBackgroundURLSession).
  func handleBackgroundEvents(identifier: String, completion: @escaping () -> Void)
}

enum OfflineModelDownloadSession {
  static let identifier = "ai.amd.gaia.offline-model"

  /// Never cellular, never an expensive or constrained network (a hotspot, Low Data Mode).
  static func configuration() -> URLSessionConfiguration {
    let config = URLSessionConfiguration.background(withIdentifier: identifier)
    config.allowsCellularAccess = false
    config.allowsExpensiveNetworkAccess = false
    config.allowsConstrainedNetworkAccess = false
    config.isDiscretionary = false
    config.sessionSendsLaunchEvents = true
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
}
