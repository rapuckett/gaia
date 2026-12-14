// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import CryptoKit
import ExpoModulesCore
import Foundation
import Network
import UIKit
import UserNotifications
import os

struct OfflineDownloadFileRecord: Record {
  @Field var path: String = ""
  @Field var bytes: Double = 0
  @Field var sha256: String?
}

struct OfflineDownloadCopyRecord: Record {
  @Field var from: String = ""
  @Field var to: String = ""
}

/// The local notification's words, from JavaScript in the app's language, posted when the download finishes or fails.
struct OfflineDownloadNoticeRecord: Record {
  @Field var readyTitle: String = ""
  @Field var readyBody: String = ""
  @Field var failedTitle: String = ""
  @Field var failedBody: String = ""
}

struct DownloadNotice: Codable, Equatable {
  let readyTitle: String
  let readyBody: String
  let failedTitle: String
  let failedBody: String

  static func from(_ record: OfflineDownloadNoticeRecord?) -> DownloadNotice? {
    guard let record else { return nil }
    return DownloadNotice(readyTitle: record.readyTitle, readyBody: record.readyBody, failedTitle: record.failedTitle, failedBody: record.failedBody)
  }
}

struct OfflineDownloadPlanRecord: Record {
  @Field var repo: String = ""
  @Field var revision: String = ""
  @Field var files: [OfflineDownloadFileRecord] = []
  @Field var copies: [OfflineDownloadCopyRecord] = []
}

/// One file of the pinned repo.
struct DownloadFile: Codable, Equatable {
  let path: String
  let bytes: Int64
  /// The Hugging Face LFS sha256; files kept in Git have only a size.
  let sha256: String?
}

/// A file the engine reads from a place the repo doesn't keep it, copied once the download checks out.
struct DownloadCopy: Codable, Equatable {
  let from: String
  let to: String
}

struct DownloadPlan: Codable, Equatable {
  let repo: String
  let revision: String
  let files: [DownloadFile]
  let copies: [DownloadCopy]

  var totalBytes: Int64 { files.reduce(0) { $0 + $1.bytes } }

  /// Checks what JavaScript sent before anything is fetched: a pinned commit, safe relative paths, whole sizes.
  static func from(_ record: OfflineDownloadPlanRecord) throws -> DownloadPlan {
    guard record.repo.range(of: #"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$"#, options: .regularExpression) != nil else {
      throw engineError("InvalidPlan", "\(record.repo) is not a Hugging Face repo id.")
    }
    guard record.revision.range(of: "^[0-9a-f]{40}$", options: .regularExpression) != nil else {
      throw engineError("InvalidPlan", "The download needs a 40-character commit id, not \"\(record.revision)\".")
    }
    guard !record.files.isEmpty else { throw engineError("InvalidPlan", "The download lists no files.") }
    var seen = Set<String>()
    let files = try record.files.map { file -> DownloadFile in
      try checkPath(file.path)
      guard seen.insert(file.path).inserted else { throw engineError("InvalidPlan", "\(file.path) is listed twice.") }
      guard let bytes = Int64(exactly: file.bytes), bytes >= 0 else {
        throw engineError("InvalidPlan", "\(file.path) has no whole size (\(file.bytes)).")
      }
      if let sha = file.sha256, sha.range(of: "^[0-9a-f]{64}$", options: .regularExpression) == nil {
        throw engineError("InvalidPlan", "\(file.path)'s sha256 is not 64 hex digits.")
      }
      return DownloadFile(path: file.path, bytes: bytes, sha256: file.sha256)
    }
    let copies = try record.copies.map { copy -> DownloadCopy in
      try checkPath(copy.from)
      try checkPath(copy.to)
      guard seen.contains(copy.from) else { throw engineError("InvalidPlan", "\(copy.from) is copied but never downloaded.") }
      guard seen.insert(copy.to).inserted else { throw engineError("InvalidPlan", "\(copy.to) is both downloaded and copied.") }
      return DownloadCopy(from: copy.from, to: copy.to)
    }
    return DownloadPlan(repo: record.repo, revision: record.revision, files: files, copies: copies)
  }

  private static func checkPath(_ path: String) throws {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard !path.isEmpty, parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else {
      throw engineError("InvalidPlan", "\(path) is not a path inside the model folder.")
    }
  }

  func url(for file: DownloadFile) throws -> URL {
    var allowed = CharacterSet.urlPathAllowed
    allowed.remove(charactersIn: "/")
    let parts = try file.path.split(separator: "/").map { part -> String in
      guard let encoded = String(part).addingPercentEncoding(withAllowedCharacters: allowed) else {
        throw engineError("InvalidPlan", "\(file.path) can't go in a URL.")
      }
      return encoded
    }
    guard let url = URL(string: "https://huggingface.co/\(repo)/resolve/\(revision)/\(parts.joined(separator: "/"))") else {
      throw engineError("InvalidPlan", "\(file.path) can't go in a URL.")
    }
    return url
  }
}

enum DownloadPhase: String, Codable {
  case none, downloading, paused, checking, stopped, ready
}

/// What survives an app restart, in Application Support/GaiaOfflineEngine/download.json.
private struct SavedDownload: Codable {
  var plan: DownloadPlan?
  var phase: DownloadPhase = .none
  var error: String?
  /// A file's bytes so far when it stopped, for the progress line; its resume data holds the bytes themselves.
  var partial: [String: Int64] = [:]
  /// Files whose sha256 already matched, so a check that starts again skips them.
  var verified: [String] = []
  /// What to post when the download finishes or fails; nil (a file builds before 47 wrote, or a copied folder) posts nothing.
  var notice: DownloadNotice?
}

private struct DownloadFailure: Error {
  let reason: String
}

private func reasonOf(_ error: Error) -> String {
  if let failure = error as? DownloadFailure { return failure.reason }
  if let exception = error as? Exception { return exception.reason }
  return error.localizedDescription
}

/**
 * One offline model's download: its own background URLSession, Wi-Fi only (OfflineModelDownloadSession), one file at a
 * time from a pinned Hugging Face commit into Documents/OfflineModels/<model>, with each file's resume data kept in
 * Application Support. A file is size-checked as it lands and sha256-checked at the end; one that doesn't match is
 * fetched again. It runs while the app is in the background, suspended or ended by iOS: iOS keeps the transfer going and
 * wakes the app for each finished file, and a launch reattaches to whatever was running. A local notification says when
 * it finishes or fails. Each model has its own instance and saved state, so one can be ready while another downloads.
 */
final class OfflineModelDownloader: NSObject, URLSessionDownloadDelegate {
  private static let registryLock = NSLock()
  private static var registry: [String: OfflineModelDownloader] = [:]
  private static var observer: ((String, [String: Any]) -> Void)?
  /// iOS's completion handlers for background events, by model; under registryLock.
  private static var eventHandlers: [String: () -> Void] = [:]
  /// How long a relaunch lets the events iOS held for the session land before it starts anything new.
  private static let settleSeconds = 1.0

  /// The downloader for a model folder name, made on first use.
  static func forModel(_ model: String) throws -> OfflineModelDownloader {
    try OfflineModelStore.checkName(model)
    registryLock.lock()
    defer { registryLock.unlock() }
    if let found = registry[model] { return found }
    let made = OfflineModelDownloader(model: model)
    registry[model] = made
    return made
  }

  /// Opens every model with saved state, so a transfer iOS kept going since the last launch is reattached and goes on.
  static func reopenAll() {
    var names = [OfflineModelStore.modelName]
    if let support = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: false),
      let entries = try? FileManager.default.contentsOfDirectory(atPath: support.appendingPathComponent("GaiaOfflineEngine", isDirectory: true).path) {
      for entry in entries where entry.hasPrefix("download-") && entry.hasSuffix(".json") {
        names.append(String(entry.dropFirst("download-".count).dropLast(".json".count)))
      }
    }
    for name in names { _ = try? forModel(name) }
  }

  /// iOS woke or relaunched the app for a session's events; false when the session isn't one of these downloads.
  static func handleBackgroundEvents(sessionIdentifier: String, completion: @escaping () -> Void) -> Bool {
    guard let model = OfflineModelDownloadSession.model(forSessionIdentifier: sessionIdentifier) else { return false }
    registryLock.lock()
    eventHandlers[model] = completion
    registryLock.unlock()
    do {
      _ = try forModel(model)
    } catch {
      Logger(subsystem: "ai.amd.gaia.offline-engine", category: "download").error("Background events for \(model, privacy: .public) can't be handled: \(reasonOf(error), privacy: .public)")
      takeEventHandler(model)?()
    }
    return true
  }

  private static func takeEventHandler(_ model: String) -> (() -> Void)? {
    registryLock.lock()
    defer { registryLock.unlock() }
    return eventHandlers.removeValue(forKey: model)
  }

  /// One listener for every model's changes, called with the model folder name and its state.
  static func observe(_ listener: ((String, [String: Any]) -> Void)?) {
    registryLock.lock()
    observer = listener
    registryLock.unlock()
  }

  private static func notify(_ model: String, _ state: [String: Any]) {
    registryLock.lock()
    let listener = observer
    registryLock.unlock()
    listener?(model, state)
  }

  let model: String
  /// The engine model id its step lines carry.
  private var modelId: String { OfflineModelStore.modelId(forFolder: model) }

  /// Never start a download unless the phone keeps 2 GB free after it (src/features/offline/engineConfig.ts mirrors it).
  static let marginBytes: Int64 = 2_000_000_000

  private let queue = DispatchQueue(label: "ai.amd.gaia.offline-download")
  private let checkQueue = DispatchQueue(label: "ai.amd.gaia.offline-download.check", qos: .utility)
  private let logger = Logger(subsystem: "ai.amd.gaia.offline-engine", category: "download")
  private let monitor = NWPathMonitor()
  private var session: URLSession!

  // Touched only on `queue`.
  private var saved = SavedDownload()
  private var folder: URL?
  private var onWifi = false
  private var task: URLSessionDownloadTask?
  private var received: Int64 = 0
  private var checked = 0
  private var refetching: String?
  private var refetches: [String: Int] = [:]
  /// Bumped by every pause, stop and delete, so a check or callback from before it does nothing.
  private var generation = 0
  /// Files whose resume data is still on its way from a cancel; the next file waits for it.
  private var awaitingResume = Set<String>()
  private var pendingFailure: String?
  private var lastEmit = Date.distantPast
  private var lastPersist = Date.distantPast
  /// True from launch until the session's leftover transfers are reattached; nothing new starts before then.
  private var attaching = true
  /// iOS has delivered every event it held for the session; its completion handler runs once attaching is done.
  private var eventsDelivered = false
  /// Touched only on the main thread: the background time checks ask for, so a finished file is checked in the background,
  /// and how many checks still want it (a superseded check ends while its successor runs).
  private var checkHold = UIBackgroundTaskIdentifier.invalid
  private var checkHolders = 0

  private init(model: String) {
    self.model = model
    super.init()
    do {
      folder = try OfflineModelStore.defaultFolder(model)
      saved = try Self.load(model)
    } catch {
      saved = SavedDownload(phase: .stopped, error: reasonOf(error))
    }
    let delegateQueue = OperationQueue()
    delegateQueue.maxConcurrentOperationCount = 1
    delegateQueue.underlyingQueue = queue
    // The session's own rules (no cellular, hotspot or Low Data Mode) hold for a reattached transfer as for a new one.
    session = URLSession(configuration: OfflineModelDownloadSession.configuration(for: model), delegate: self, delegateQueue: delegateQueue)
    session.getAllTasks { tasks in
      // Events iOS held for the session arrive as it reconnects; letting them land first keeps a finished file from being fetched again.
      self.queue.asyncAfter(deadline: .now() + Self.settleSeconds) { self.attach(tasks) }
    }
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: nil) { [weak self] _ in
      guard let self else { return }
      self.queue.async { self.wake() }
    }
    monitor.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let wifi = path.status == .satisfied && path.usesInterfaceType(.wifi) && !path.isExpensive && !path.isConstrained
      guard wifi != self.onWifi else { return }
      self.onWifi = wifi
      self.emit(force: true)
    }
    monitor.start(queue: queue)
  }

  // MARK: - Called from the module

  func state() -> [String: Any] {
    queue.sync { snapshot() }
  }

  /// Starts, or resumes from each file's resume data. A nil notice keeps the one the download already has.
  func start(_ plan: DownloadPlan, notice: DownloadNotice?, _ promise: Promise) {
    queue.async {
      do {
        try self.begin(plan, notice: notice)
        promise.resolve(nil)
      } catch {
        promise.reject(engineError("DownloadRefused", reasonOf(error)))
      }
    }
  }

  func pause(_ promise: Promise) {
    queue.async {
      self.halt(to: .paused, reason: nil)
      promise.resolve(nil)
    }
  }

  /// Cancel and "Delete the model": stops the download and deletes the model folder and every file's resume data.
  func discard(_ promise: Promise) {
    queue.async {
      do {
        try self.deleteAll()
        promise.resolve(nil)
      } catch {
        promise.reject(engineError("DeleteFailed", "The offline model couldn't be deleted: \(reasonOf(error))."))
      }
    }
  }

  /// "Use the copied model folder": moves the folder Finder copied into Documents into place, then checks it as a download is.
  func adoptCopied(_ plan: DownloadPlan, _ promise: Promise) {
    queue.async {
      do {
        try self.adopt(plan)
        promise.resolve(nil)
      } catch {
        OfflineSteps.log(self.modelId, "import", "failed", ["reason": reasonOf(error)])
        promise.reject(engineError("ImportRefused", reasonOf(error)))
      }
    }
  }

  // MARK: - Launch and background

  /// After a launch: a transfer iOS kept going becomes the running one again; a download with none starts its next file,
  /// and a check that was cut off starts again (files already verified are skipped).
  private func attach(_ tasks: [URLSessionTask]) {
    attaching = false
    for case let leftover as URLSessionDownloadTask in tasks where leftover.state == .running || leftover.state == .suspended {
      let file = planFile(leftover.taskDescription)
      if saved.phase == .downloading, task == nil, let file, !isWhole(file) {
        task = leftover
        received = max(saved.partial[file.path] ?? 0, min(leftover.countOfBytesReceived, file.bytes))
        if leftover.state == .suspended { leftover.resume() }
        OfflineSteps.log(modelId, "download", "reattached", ["file": file.path, "received": received])
      } else if let file {
        // Paused, stopped or deleted meanwhile: keep its bytes for a later resume.
        awaitingResume.insert(file.path)
        leftover.cancel(byProducingResumeData: { data in self.queue.async { self.resumeArrived(data, for: file.path) } })
      } else {
        leftover.cancel()
      }
    }
    switch saved.phase {
    case .downloading: startNext()
    case .checking: if let plan = saved.plan { startCheck(plan) }
    case .none, .paused, .stopped, .ready: break
    }
    emit(force: true)
    finishBackgroundEvents()
  }

  /// Back in the foreground: a download that should be running but has no transfer (iOS ended it while away) goes on.
  private func wake() {
    if saved.phase == .downloading, task == nil { startNext() }
    emit(force: true)
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    eventsDelivered = true
    finishBackgroundEvents()
  }

  /// iOS's handler runs once its events are delivered and the next file has started, so it can suspend the app again.
  private func finishBackgroundEvents() {
    guard eventsDelivered, !attaching else { return }
    eventsDelivered = false
    if let handler = Self.takeEventHandler(model) { DispatchQueue.main.async(execute: handler) }
  }

  /// The finished or failed notification. Without notification permission iOS drops it, and the download goes on regardless.
  private func announce(ready: Bool) {
    guard let notice = saved.notice else { return }
    let content = UNMutableNotificationContent()
    content.title = ready ? notice.readyTitle : notice.failedTitle
    content.body = ready ? notice.readyBody : notice.failedBody
    content.sound = .default
    // Tapping it opens the offline chat (pushRoutes.ts).
    content.userInfo = ["route": "/offline"]
    let request = UNNotificationRequest(identifier: "ai.amd.gaia.offline-download.\(model)", content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request) { error in
      if let error { self.logger.error("The download notification couldn't be posted: \(error.localizedDescription, privacy: .public)") }
    }
  }

  private func holdForCheck() {
    DispatchQueue.main.async {
      self.checkHolders += 1
      guard self.checkHold == .invalid else { return }
      self.checkHold = UIApplication.shared.beginBackgroundTask(withName: "GAIA offline model check") { self.endCheckHold() }
    }
  }

  private func releaseCheckHold() {
    DispatchQueue.main.async {
      self.checkHolders = max(0, self.checkHolders - 1)
      if self.checkHolders == 0 { self.endCheckHold() }
    }
  }

  /// Main thread only. iOS suspends a check it gives no more time; the check goes on when the app is next active.
  private func endCheckHold() {
    guard checkHold != .invalid else { return }
    UIApplication.shared.endBackgroundTask(checkHold)
    checkHold = .invalid
  }

  // MARK: - State

  private func adopt(_ plan: DownloadPlan) throws {
    switch saved.phase {
    case .downloading, .checking: throw DownloadFailure(reason: "the model is downloading or being checked; pause it first")
    case .ready: throw DownloadFailure(reason: "the model is already in place")
    case .none, .paused, .stopped: break
    }
    guard let folder else { throw DownloadFailure(reason: saved.error ?? "the app has no Documents folder") }
    guard let source = try OfflineModelStore.copiedFolder(model) else {
      throw DownloadFailure(reason: "there is no \(model) folder in the app's files")
    }
    let merge = Self.lexists(folder)
    OfflineSteps.log(self.modelId, "import", "found", ["folder": model, "merge": merge])
    generation += 1
    let files = FileManager.default
    try files.createDirectory(at: folder.deletingLastPathComponent(), withIntermediateDirectories: true)
    OfflineSteps.log(self.modelId, "import", "move", ["mode": merge ? "merge" : "rename"])
    if merge {
      // A part-done download meets the copy: keep the better of each file, so only what neither has is fetched.
      for file in plan.files {
        let from = source.appendingPathComponent(file.path)
        guard Self.isPlainFile(from) else { continue }
        let to = folder.appendingPathComponent(file.path)
        let placed = Self.isPlainFile(to) && Self.size(of: to) == file.bytes
        let keepPlaced = placed && (saved.verified.contains(file.path) || Self.size(of: from) != file.bytes)
        if keepPlaced { continue }
        try files.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        if Self.lexists(to) { try files.removeItem(at: to) }
        // Documents and OfflineModels share a volume, so each move is a rename, not a copy.
        try files.moveItem(at: from, to: to)
        try forgetProgress(of: file.path)
      }
      try files.removeItem(at: source)
    } else {
      try files.moveItem(at: source, to: folder)
      for file in plan.files { try forgetProgress(of: file.path) }
    }
    var target = folder
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try target.setResourceValues(values)
    try Self.prune(folder, keeping: plan)
    saved.plan = plan
    saved.error = nil
    saved.notice = nil
    refetching = nil
    refetches = [:]
    persist()
    OfflineSteps.log(self.modelId, "import", "done", ["files": plan.files.count])
    startCheck(plan)
  }

  /// A file that arrived by copy starts its check afresh and drops any half-downloaded bytes.
  private func forgetProgress(of path: String) throws {
    saved.partial[path] = nil
    saved.verified.removeAll { $0 == path }
    let resume = try OfflineModelDownloadSession.resumeFile(for: path, model: model)
    if FileManager.default.fileExists(atPath: resume.path) { try FileManager.default.removeItem(at: resume) }
  }

  /// True for anything at `url`, a dangling link included.
  private static func lexists(_ url: URL) -> Bool {
    var info = stat()
    return lstat(url.path, &info) == 0
  }

  private static func isPlainFile(_ url: URL) -> Bool {
    var info = stat()
    return lstat(url.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFREG
  }

  /// Deletes what the plan doesn't list (Hugging Face's .cache/, a tokenizer.json link, .DS_Store); the check makes the copies fresh.
  private static func prune(_ folder: URL, keeping plan: DownloadPlan) throws {
    let keep = Set(plan.files.map(\.path))
    var dirs = Set<String>()
    for file in plan.files {
      var prefix = ""
      for part in file.path.split(separator: "/").dropLast() {
        prefix = prefix.isEmpty ? String(part) : "\(prefix)/\(part)"
        dirs.insert(prefix)
      }
    }
    try prune(folder, relative: "", keep: keep, dirs: dirs)
  }

  private static func prune(_ dir: URL, relative: String, keep: Set<String>, dirs: Set<String>) throws {
    let files = FileManager.default
    let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey]
    for entry in try files.contentsOfDirectory(at: dir, includingPropertiesForKeys: Array(keys)) {
      let name = relative.isEmpty ? entry.lastPathComponent : "\(relative)/\(entry.lastPathComponent)"
      let values = try entry.resourceValues(forKeys: keys)
      // A link is never kept: the check would size the link, not the file.
      let isLink = values.isSymbolicLink ?? false
      let isDir = !isLink && (values.isDirectory ?? false)
      if isDir, dirs.contains(name) {
        try prune(entry, relative: name, keep: keep, dirs: dirs)
      } else if !isDir, !isLink, keep.contains(name) {
        continue
      } else {
        try files.removeItem(at: entry)
      }
    }
  }

  private func begin(_ plan: DownloadPlan, notice: DownloadNotice?) throws {
    if let current = saved.plan, current != plan, saved.phase != .none {
      throw DownloadFailure(reason: "another revision of the model is part-downloaded; delete it first")
    }
    switch saved.phase {
    case .downloading, .checking, .ready: return
    case .none, .paused, .stopped: break
    }
    guard folder != nil else { throw DownloadFailure(reason: saved.error ?? "the app has no Documents folder") }
    var remaining: Int64 = 0
    for file in plan.files where !isWhole(file) {
      remaining += max(0, file.bytes - (saved.partial[file.path] ?? 0))
    }
    let free = try OfflineModelStore.freeSpace()
    guard free >= remaining + Self.marginBytes else {
      throw DownloadFailure(reason: "this phone needs \(remaining + Self.marginBytes) bytes free and has \(free)")
    }
    saved.plan = plan
    saved.phase = .downloading
    saved.error = nil
    if let notice { saved.notice = notice }
    refetching = nil
    refetches = [:]
    generation += 1
    persist()
    emit(force: true)
    startNext()
  }

  private func startNext() {
    guard !attaching, saved.phase == .downloading, task == nil, let plan = saved.plan else { return }
    guard let file = plan.files.first(where: { !isWhole($0) }) else { return startCheck(plan) }
    guard !awaitingResume.contains(file.path) else { return }
    do {
      let resume = try OfflineModelDownloadSession.resumeFile(for: file.path, model: model)
      let next: URLSessionDownloadTask
      if FileManager.default.fileExists(atPath: resume.path) {
        next = session.downloadTask(withResumeData: try Data(contentsOf: resume))
      } else {
        next = session.downloadTask(with: try plan.url(for: file))
      }
      next.taskDescription = file.path
      next.countOfBytesClientExpectsToReceive = file.bytes
      task = next
      received = saved.partial[file.path] ?? 0
      next.resume()
      emit(force: true)
    } catch {
      stop(reasonOf(error))
    }
  }

  /// Pauses, or stops on an error; the running file keeps its resume data either way.
  private func halt(to phase: DownloadPhase, reason: String?) {
    guard saved.phase == .downloading || saved.phase == .checking else { return }
    generation += 1
    saved.phase = phase
    saved.error = reason
    if let running = task, let path = running.taskDescription {
      task = nil
      saved.partial[path] = received
      awaitingResume.insert(path)
      running.cancel(byProducingResumeData: { data in self.queue.async { self.resumeArrived(data, for: path) } })
    }
    persist()
    emit(force: true)
  }

  private func stop(_ reason: String) {
    logger.error("The offline model download stopped: \(reason, privacy: .public)")
    let wasRunning = saved.phase == .downloading || saved.phase == .checking
    halt(to: .stopped, reason: reason)
    if wasRunning { announce(ready: false) }
  }

  private func deleteAll() throws {
    generation += 1
    if let running = task {
      task = nil
      running.cancel()
    }
    awaitingResume.removeAll()
    refetching = nil
    refetches = [:]
    checked = 0
    received = 0
    saved = SavedDownload()
    let files = FileManager.default
    if let folder, files.fileExists(atPath: folder.path) { try files.removeItem(at: folder) }
    let resume = try OfflineModelDownloadSession.resumeDataFolder(for: model)
    for entry in try files.contentsOfDirectory(at: resume, includingPropertiesForKeys: nil) {
      try files.removeItem(at: entry)
    }
    persist()
    emit(force: true)
  }

  /// A file that landed the wrong size or failed its sha256 downloads again on its own, twice at most.
  private func refetch(_ file: DownloadFile, because why: String) throws {
    let count = (refetches[file.path] ?? 0) + 1
    refetches[file.path] = count
    guard count <= 2 else { throw DownloadFailure(reason: "\(why), again after downloading it twice") }
    logger.error("Downloading \(file.path, privacy: .public) again: \(why, privacy: .public)")
    refetching = file.path
    saved.verified.removeAll { $0 == file.path }
    saved.partial[file.path] = nil
  }

  private func resumeArrived(_ data: Data?, for path: String) {
    awaitingResume.remove(path)
    // After a delete, or for a file the plan no longer has, there is nothing to resume.
    if let data, saved.phase != .none, saved.plan?.files.contains(where: { $0.path == path }) == true {
      do {
        try data.write(to: try OfflineModelDownloadSession.resumeFile(for: path, model: model), options: .atomic)
      } catch {
        logger.error("Resume data for \(path, privacy: .public) couldn't be saved: \(reasonOf(error), privacy: .public)")
      }
    }
    startNext()
  }

  // MARK: - URLSessionDownloadDelegate (on `queue`)

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
    guard downloadTask === task, let file = planFile(downloadTask.taskDescription) else { return }
    received = min(totalBytesWritten, file.bytes)
    let now = Date()
    if now.timeIntervalSince(lastPersist) >= 5 {
      saved.partial[file.path] = received
      persist()
    }
    emit()
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didResumeAtOffset fileOffset: Int64, expectedTotalBytes: Int64) {
    guard downloadTask === task else { return }
    received = fileOffset
    emit()
  }

  // iOS deletes `location` when this returns, so the file is moved into place here.
  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    guard let file = planFile(downloadTask.taskDescription) else { return }
    do {
      let resume = try OfflineModelDownloadSession.resumeFile(for: file.path, model: model)
      if FileManager.default.fileExists(atPath: resume.path) { try FileManager.default.removeItem(at: resume) }
      saved.partial[file.path] = nil
      let status = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0
      guard (200..<300).contains(status) else { throw DownloadFailure(reason: "Hugging Face answered HTTP \(status) for \(file.path)") }
      let dest = try destination(file.path)
      try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
      if FileManager.default.fileExists(atPath: dest.path) { try FileManager.default.removeItem(at: dest) }
      try FileManager.default.moveItem(at: location, to: dest)
      let size = Self.size(of: dest)
      if size != file.bytes {
        try FileManager.default.removeItem(at: dest)
        try refetch(file, because: "\(file.path) is \(size ?? 0) bytes, not \(file.bytes)")
      } else if refetching == file.path {
        refetching = nil
      }
    } catch {
      if downloadTask === task { pendingFailure = reasonOf(error) } else { logger.error("\(reasonOf(error), privacy: .public)") }
    }
    persist()
  }

  func urlSession(_ session: URLSession, task finished: URLSessionTask, didCompleteWithError error: Error?) {
    let nsError = error as NSError?
    if let path = finished.taskDescription, let data = nsError?.userInfo[NSURLSessionDownloadTaskResumeData] as? Data, !awaitingResume.contains(path) {
      // A transfer iOS ended (a force quit, a lost connection) still leaves its resume data.
      awaitingResume.insert(path)
      resumeArrived(data, for: path)
    }
    // A paused, deleted or leftover task: whoever ended it has said what happens next. One iOS finished while the app was
    // gone leaves no running task, so the next file starts here.
    guard finished === task else {
      if task == nil { startNext() }
      return
    }
    task = nil
    if let failure = pendingFailure {
      pendingFailure = nil
      return stop(failure)
    }
    if let nsError {
      if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCancelled { return }
      return stop(nsError.localizedDescription)
    }
    startNext()
  }

  // MARK: - Checking

  private enum CheckOutcome {
    case ok, mismatch(String), superseded
  }

  /// Every file's size, then its sha256 where the repo lists one, then the copies the engine needs; on `checkQueue`.
  private func startCheck(_ plan: DownloadPlan) {
    guard let folder else { return stop("the app has no Documents folder") }
    saved.phase = .checking
    checked = 0
    persist()
    emit(force: true)
    holdForCheck()
    let gen = generation
    let verified = Set(saved.verified)
    OfflineSteps.log(self.modelId, "check", "start", ["files": plan.files.count, "copies": plan.copies.count, "alreadyVerified": verified.count])
    checkQueue.async {
      // Queued after whatever the check ends with (ready, a refetch, a stop), so the background time lasts until it lands.
      defer { self.queue.async { self.releaseCheckHold() } }
      for (index, file) in plan.files.enumerated() {
        guard self.isCurrent(gen) else { return }
        self.queue.async {
          guard self.generation == gen else { return }
          self.checked = index + 1
          self.emit(force: true)
        }
        let url = folder.appendingPathComponent(file.path)
        let outcome: CheckOutcome
        do {
          outcome = try self.check(file, at: url, skipHash: verified.contains(file.path), generation: gen)
        } catch {
          OfflineSteps.log(self.modelId, "check", "failed", ["file": file.path, "reason": reasonOf(error)])
          self.queue.async { if self.generation == gen { self.stop(reasonOf(error)) } }
          return
        }
        if case .ok = outcome, (index + 1) % 5 == 0 {
          OfflineSteps.log(self.modelId, "check", "progress", ["checked": index + 1, "of": plan.files.count])
        }
        switch outcome {
        case .superseded:
          return
        case .ok:
          guard file.sha256 != nil, !verified.contains(file.path) else { continue }
          self.queue.async {
            guard self.generation == gen else { return }
            self.saved.verified.append(file.path)
            self.persist()
          }
        case .mismatch(let why):
          OfflineSteps.log(self.modelId, "check", "mismatch", ["file": file.path, "why": why])
          self.queue.async {
            guard self.generation == gen else { return }
            do {
              if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
              try self.refetch(file, because: why)
              self.saved.phase = .downloading
              self.persist()
              self.emit(force: true)
              self.startNext()
            } catch {
              self.stop(reasonOf(error))
            }
          }
          return
        }
      }
      for (index, copy) in plan.copies.enumerated() {
        guard self.isCurrent(gen) else { return }
        self.queue.async {
          guard self.generation == gen else { return }
          self.checked = plan.files.count + index + 1
          self.emit(force: true)
        }
        do {
          try Self.place(copy, in: folder, modelId: self.modelId)
        } catch {
          OfflineSteps.log(self.modelId, "tokenizer", "failed", ["from": copy.from, "to": copy.to, "reason": reasonOf(error)])
          self.queue.async { if self.generation == gen { self.stop(reasonOf(error)) } }
          return
        }
      }
      self.queue.async {
        guard self.generation == gen else { return }
        self.saved.phase = .ready
        self.saved.error = nil
        self.saved.partial = [:]
        self.refetching = nil
        self.persist()
        OfflineSteps.log(self.modelId, "check", "done", ["files": plan.files.count, "copies": plan.copies.count])
        self.emit(force: true)
        self.announce(ready: true)
      }
    }
  }

  private func isCurrent(_ gen: Int) -> Bool {
    queue.sync { generation == gen }
  }

  private func check(_ file: DownloadFile, at url: URL, skipHash: Bool, generation gen: Int) throws -> CheckOutcome {
    guard let size = Self.size(of: url) else { return .mismatch("\(file.path) is missing") }
    guard size == file.bytes else { return .mismatch("\(file.path) is \(size) bytes, not \(file.bytes)") }
    guard let expected = file.sha256, !skipHash else { return .ok }
    let handle = try FileHandle(forReadingFrom: url)
    defer {
      do { try handle.close() } catch { logger.error("Couldn't close \(file.path, privacy: .public): \(reasonOf(error), privacy: .public)") }
    }
    var hasher = SHA256()
    var chunks = 0
    while true {
      let data = try autoreleasepool { try handle.read(upToCount: 8 << 20) }
      guard let data, !data.isEmpty else { break }
      hasher.update(data: data)
      chunks += 1
      if chunks % 32 == 0, !isCurrent(gen) { return .superseded }
    }
    let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
    return digest == expected ? .ok : .mismatch("\(file.path) failed its sha256 check")
  }

  /// A copy, not a link, so it moves and stays out of backups with the folder; redone only when its size differs.
  private static func place(_ copy: DownloadCopy, in folder: URL, modelId: String) throws {
    let source = folder.appendingPathComponent(copy.from)
    let dest = folder.appendingPathComponent(copy.to)
    guard let bytes = Self.size(of: source) else { throw DownloadFailure(reason: "\(copy.from) is missing") }
    if Self.size(of: dest) == bytes {
      OfflineSteps.log(modelId, "tokenizer", "placed", ["from": copy.from, "to": copy.to, "bytes": bytes, "copied": false])
      return
    }
    let files = FileManager.default
    try files.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
    if files.fileExists(atPath: dest.path) { try files.removeItem(at: dest) }
    try files.copyItem(at: source, to: dest)
    OfflineSteps.log(modelId, "tokenizer", "placed", ["from": copy.from, "to": copy.to, "bytes": bytes, "copied": true])
  }

  // MARK: - Helpers

  private func planFile(_ path: String?) -> DownloadFile? {
    guard let path else { return nil }
    return saved.plan?.files.first { $0.path == path }
  }

  private func destination(_ path: String) throws -> URL {
    guard let folder else { throw DownloadFailure(reason: "the app has no Documents folder") }
    return folder.appendingPathComponent(path)
  }

  private func isWhole(_ file: DownloadFile) -> Bool {
    guard let folder else { return false }
    return Self.size(of: folder.appendingPathComponent(file.path)) == file.bytes
  }

  /// nil when there is no file there.
  private static func size(of url: URL) -> Int64? {
    guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path) else { return nil }
    return (attributes[.size] as? NSNumber)?.int64Value
  }

  private func snapshot() -> [String: Any] {
    let plan = saved.plan
    var whole: Int64 = 0
    var partial: Int64 = 0
    var done = 0
    for file in plan?.files ?? [] {
      if isWhole(file) {
        whole += file.bytes
        done += 1
      } else if let running = task, file.path == running.taskDescription {
        // The transfer's own count, in case its progress events are still queued from a suspension.
        partial += max(received, min(running.countOfBytesReceived, file.bytes))
      } else {
        partial += saved.partial[file.path] ?? 0
      }
    }
    let phase = saved.phase == .downloading && !onWifi ? "waitingWifi" : saved.phase.rawValue
    return [
      "model": model,
      "phase": phase,
      "receivedBytes": Double(whole + partial),
      "totalBytes": Double(plan?.totalBytes ?? 0),
      "fileCount": (plan?.files.count ?? 0) + (plan?.copies.count ?? 0),
      "filesDone": done,
      "checked": checked,
      "error": saved.error ?? NSNull(),
      "refetching": refetching ?? NSNull(),
    ]
  }

  private func emit(force: Bool = false) {
    let now = Date()
    guard force || now.timeIntervalSince(lastEmit) >= 0.25 else { return }
    lastEmit = now
    Self.notify(model, snapshot())
  }

  private static func recordFile(_ model: String) throws -> URL {
    let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let dir = support.appendingPathComponent("GaiaOfflineEngine", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    // The Large model keeps the file builds 40 to 42 wrote.
    return dir.appendingPathComponent(model == OfflineModelStore.modelName ? "download.json" : "download-\(model).json")
  }

  private static func load(_ model: String) throws -> SavedDownload {
    let file = try recordFile(model)
    guard FileManager.default.fileExists(atPath: file.path) else { return SavedDownload() }
    do {
      return try JSONDecoder().decode(SavedDownload.self, from: Data(contentsOf: file))
    } catch {
      throw DownloadFailure(reason: "the saved download state at \(file.path) couldn't be read (\(reasonOf(error))); Resume checks every file again")
    }
  }

  private func persist() {
    lastPersist = Date()
    do {
      try JSONEncoder().encode(saved).write(to: try Self.recordFile(model), options: .atomic)
    } catch {
      logger.error("The download state couldn't be saved: \(reasonOf(error), privacy: .public)")
    }
  }
}
