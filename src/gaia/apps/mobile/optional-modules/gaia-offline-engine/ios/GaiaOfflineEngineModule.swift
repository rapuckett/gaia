// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import os

struct OfflineLoadOptions: Record {
  /// An OfflineModelId; empty (build 40's JS sends none) is Qwen4 on TensorFold.
  @Field var model: String = ""
  @Field var modelDir: String = ""
  /// Tokens the chat holds; for the llama.cpp model 0 means its default, 4096.
  @Field var context: Int = 0
  /// Qwen4: TF_QWEN4_* / TF_WO_* switches, set in the process environment before the engine loads. The llama.cpp model:
  /// LLAMA_N_BATCH, LLAMA_N_GPU_LAYERS, LLAMA_N_THREADS, LLAMA_SEED.
  @Field var settings: [String: String] = [:]
  /// A system message that heads every conversation of this load; nil, as older JS sends, is none.
  @Field var system: OfflineSystemPromptRecord?
}

struct OfflineSystemPromptRecord: Record {
  @Field var text: String = ""
  /// The sha256 of `text` as UTF-8, checked before the load.
  @Field var sha256: String = ""
  /// The system turn's tokens with the model's tokenizer, measured when the prompt was generated.
  @Field var tokens: Int = 0
}

struct OfflineChatOptions: Record {
  @Field var maxNew: Int = 0
  /// 0 or below is greedy.
  @Field var temperature: Double = 0
}

struct OfflineGreedyOptions: Record {
  @Field var runId: String = ""
  @Field var modelDir: String = ""
  @Field var promptIds: [Int] = []
  @Field var maxNew: Int = 0
  @Field var context: Int = 0
  @Field var settings: [String: String] = [:]
}

/// Chat with no PC: Qwen4-35B-A3B through libtfqwen4.a, or Qwen3.5-2B through llama.cpp, on the phone's GPU. Plain chat only.
public class GaiaOfflineEngineModule: Module {
  private lazy var engine = OfflineEngine(emit: { [weak self] name, body in self?.sendEvent(name, body) })
  private let smokeLogger = Logger(subsystem: "ai.amd.gaia.offline-engine", category: "smoke")

  public func definition() -> ModuleDefinition {
    Name("GaiaOfflineEngine")

    Events("onPiece", "onRun", "onDownload")

    OnCreate { [weak self] in
      // Before anything else writes to runs.jsonl, so the crash is its newest entry.
      OfflineBreadcrumb.checkPreviousRun()
      OfflineModelDownloader.observe { _, state in self?.sendEvent("onDownload", state) }
      // Already done at launch by GaiaOfflineEngineAppDelegate; again here for a JavaScript reload.
      OfflineModelDownloader.reopenAll()
    }

    Function("defaultModelFolder") { (model: String) throws -> String in
      try OfflineModelStore.defaultFolder(model).path
    }

    Function("modelStatus") { (path: String) throws -> [String: Any] in
      try OfflineModelStore.status(of: path)
    }

    Function("telemetry") { () -> [String: Any] in
      OfflineTelemetry.sample().dictionary
    }

    Function("physicalMemory") { () -> Double in
      OfflineModelStore.physicalMemory()
    }

    Function("freeSpace") { () throws -> Double in
      Double(try OfflineModelStore.freeSpace())
    }

    Function("downloadState") { (model: String) throws -> [String: Any] in
      try OfflineModelDownloader.forModel(model).state()
    }

    AsyncFunction("startDownload") { (model: String, plan: OfflineDownloadPlanRecord, notice: OfflineDownloadNoticeRecord?, promise: Promise) in
      do {
        try OfflineModelDownloader.forModel(model).start(try DownloadPlan.from(plan), notice: DownloadNotice.from(notice), promise)
      } catch {
        promise.reject(error)
      }
    }

    Function("copiedModelFolder") { (model: String) throws -> String? in
      try OfflineModelStore.copiedFolder(model)?.path
    }

    AsyncFunction("importCopiedFolder") { (model: String, plan: OfflineDownloadPlanRecord, promise: Promise) in
      do {
        try OfflineModelDownloader.forModel(model).adoptCopied(try DownloadPlan.from(plan), promise)
      } catch {
        promise.reject(error)
      }
    }

    AsyncFunction("pauseDownload") { (model: String, promise: Promise) in
      do {
        try OfflineModelDownloader.forModel(model).pause(promise)
      } catch {
        promise.reject(error)
      }
    }

    AsyncFunction("deleteDownload") { (model: String, promise: Promise) in
      do {
        try OfflineModelDownloader.forModel(model).discard(promise)
      } catch {
        promise.reject(error)
      }
    }

    // The smoke run reads launch arguments only (-GaiaOfflineSmoke <prompt>, -GaiaOfflineSmokeSettings K=V,K=V), never saved defaults.
    Function("smokeRequest") { () throws -> [String: Any]? in
      let args = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
      guard let prompt = args["GaiaOfflineSmoke"] as? String, !prompt.isEmpty else { return nil }
      var settings: [String: String] = [:]
      for pair in ((args["GaiaOfflineSmokeSettings"] as? String) ?? "").split(separator: ",") {
        let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
        guard parts.count == 2, !parts[0].isEmpty else {
          throw engineError("InvalidSmokeSettings", "-GaiaOfflineSmokeSettings takes K=V pairs joined by commas, not \"\(pair)\".")
        }
        settings[parts[0]] = parts[1]
      }
      return ["prompt": prompt, "settings": settings]
    }

    Function("smokeLog") { (step: String, detail: String) in
      self.smokeLogger.log("GAIA_OFFLINE_SMOKE \(step, privacy: .public) \(detail, privacy: .public)")
    }

    Function("runLogPath") { () throws -> String in
      try OfflineRunLog.file().path
    }

    Function("runLogUrl") { () throws -> String? in
      try OfflineRunLog.written()?.absoluteString
    }

    Function("lastCrash") { () throws -> [String: Any]? in
      try OfflineBreadcrumb.lastCrash()
    }

    AsyncFunction("load") { (options: OfflineLoadOptions, promise: Promise) in
      self.engine.load(options, promise)
    }

    AsyncFunction("chat") { (runId: String, text: String, options: OfflineChatOptions, promise: Promise) in
      self.engine.chat(runId: runId, text: text, options: options, promise)
    }

    Function("stop") {
      self.engine.stop()
    }

    AsyncFunction("reset") { (promise: Promise) in
      self.engine.reset(promise)
    }

    AsyncFunction("close") { (promise: Promise) in
      self.engine.close(promise)
    }

    AsyncFunction("greedyCheck") { (options: OfflineGreedyOptions, promise: Promise) in
      self.engine.greedyCheck(options, promise)
    }

    // A JS reload drops the module; the engine closes its session once a running turn sees the stop.
    OnDestroy {
      self.engine.stop()
      OfflineModelDownloader.observe(nil)
    }
  }
}
