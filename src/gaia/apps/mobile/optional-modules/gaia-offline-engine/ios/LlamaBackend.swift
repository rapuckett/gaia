// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import Foundation
import os
internal import llama

private let llamaLogger = Logger(subsystem: "ai.amd.gaia.offline-engine", category: "llama")

/// llama.cpp wants its backend started once per process, before the first model loads.
private let llamaStarted: Void = {
  llama_log_set({ level, text, _ in
    guard level.rawValue >= GGML_LOG_LEVEL_WARN.rawValue, level.rawValue != GGML_LOG_LEVEL_CONT.rawValue, let text else { return }
    llamaLogger.log("\(String(cString: text), privacy: .public)")
  }, nil)
  llama_backend_init()
}()

/**
 * A GGUF chat model through llama.cpp, every layer on the GPU (Metal), weights memory-mapped. The conversation lives in
 * llama's memory; each turn adds only its new tokens, formatted by the GGUF's own chat template, with thinking off.
 */
final class LlamaBackend: OfflineBackend {
  static let defaultContext = 4096
  static let defaultBatch = 512
  /// LLAMA_N_GPU_LAYERS below 0 offloads every layer.
  static let settingNames = ["LLAMA_N_BATCH", "LLAMA_N_GPU_LAYERS", "LLAMA_N_THREADS", "LLAMA_SEED"]

  /// What Qwen3.5's template puts after the assistant's opening when enable_thinking isn't true; llama's built-in
  /// formatter doesn't run the template's Jinja, so the backend adds it.
  private static let thinkingOff = Array("<think>\n\n</think>\n\n".utf8)
  /// The same text as it is written inside the template's Jinja source.
  private static let thinkingOffInTemplate = "'<think>\\n\\n</think>\\n\\n'"

  let model = OfflineModelId.qwen35Small
  private(set) var appliedSettings: [String: String] = [:]

  private var modelFile = ""
  private var contextSize = defaultContext
  private var batchSize = defaultBatch
  private var gpuLayers: Int32 = -1
  private var threads: Int32?
  private var seed = UInt32(LLAMA_DEFAULT_SEED)
  /// Heads every conversation: the first turn after a load, a reset or a forgotten conversation opens with it.
  private var system = ""

  private var llamaModel: OpaquePointer?
  private var context: OpaquePointer?
  private var batch: OpaquePointer?
  private var vocab: OpaquePointer?
  private var template = ""
  /// What the template writes after an assistant reply, before the next turn: the model's reply is never closed in memory.
  private var replyClose: [UInt8] = []
  private var addThinkingOff = false

  /// Tokens in llama's memory, which is also the next token's position.
  private var position: Int32 = 0
  /// A sampled token shown to the user but not yet in memory: a turn stopped, or ran out of tokens, after it.
  private var pending: [llama_token] = []
  private var replyOpen = false

  deinit {
    close()
  }

  func prepare(modelDir: String, context: Int, settings: [String: String], system: String) throws {
    guard !modelDir.isEmpty else { throw engineError("InvalidOptions", "modelDir is empty.") }
    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: modelDir, isDirectory: &isDir), isDir.boolValue else {
      throw engineError("NoModel", "There is no model folder at \(modelDir).")
    }
    let ggufs = try FileManager.default.contentsOfDirectory(atPath: modelDir)
      .filter { $0.hasSuffix(".gguf") && !$0.hasPrefix(".") }
    guard ggufs.count == 1, let file = ggufs.first else {
      let found = ggufs.isEmpty ? "none" : ggufs.sorted().joined(separator: ", ")
      throw engineError("NoModel", "The model folder \(modelDir) must hold exactly one .gguf file; it holds \(found).")
    }
    guard context >= 0 else { throw engineError("InvalidOptions", "context must be 0 (the default, \(Self.defaultContext)) or more, not \(context).") }

    for name in settings.keys where !Self.settingNames.contains(name) {
      throw engineError("InvalidSetting", "\(name) is not a llama.cpp setting (\(Self.settingNames.joined(separator: ", "))).")
    }
    func number<T: FixedWidthInteger>(_ name: String, _ type: T.Type, atLeast minimum: T) throws -> T? {
      guard let text = settings[name] else { return nil }
      guard let value = T(text), value >= minimum else {
        throw engineError("InvalidSetting", "\(name) must be a whole number of at least \(minimum), not \"\(text)\".")
      }
      return value
    }
    let batchTokens = try number("LLAMA_N_BATCH", Int.self, atLeast: 1) ?? Self.defaultBatch
    let layers = try number("LLAMA_N_GPU_LAYERS", Int32.self, atLeast: Int32.min) ?? -1
    let threads = try number("LLAMA_N_THREADS", Int32.self, atLeast: 1)
    let seed = try number("LLAMA_SEED", UInt32.self, atLeast: 0) ?? UInt32(LLAMA_DEFAULT_SEED)

    modelFile = (modelDir as NSString).appendingPathComponent(file)
    contextSize = context == 0 ? Self.defaultContext : context
    batchSize = min(batchTokens, contextSize)
    gpuLayers = layers
    self.threads = threads
    self.seed = seed
    self.system = system
    appliedSettings = settings
  }

  func open(modelDir: String, context contextTokens: Int) -> Result<Double, OfflineBackendFailure> {
    _ = llamaStarted
    let started = Date()
    func failed(_ name: String, _ message: String) -> Result<Double, OfflineBackendFailure> {
      close()
      return .failure(OfflineBackendFailure(name: name, code: -1, message: message, loadSeconds: Date().timeIntervalSince(started)))
    }

    var modelParams = llama_model_default_params()
    modelParams.n_gpu_layers = gpuLayers
    modelParams.load_mode = LLAMA_LOAD_MODE_MMAP
    guard let loaded = llama_model_load_from_file(modelFile, modelParams) else {
      return failed("LoadFailed", "llama_model_load_from_file returned no model for \((modelFile as NSString).lastPathComponent)")
    }
    llamaModel = loaded

    var contextParams = llama_context_default_params()
    contextParams.n_ctx = UInt32(contextSize)
    contextParams.n_batch = UInt32(batchSize)
    contextParams.n_ubatch = UInt32(batchSize)
    if let threads {
      contextParams.n_threads = threads
      contextParams.n_threads_batch = threads
    }
    guard let created = llama_init_from_model(loaded, contextParams) else {
      return failed("ContextFailed", "llama_init_from_model returned no context at \(contextSize) tokens")
    }
    context = created
    // llama may adjust what was asked for; the turns go by what it gave.
    contextSize = Int(llama_n_ctx(created))
    batchSize = Int(llama_n_batch(created))
    guard let newBatch = llama_batch_ext_init(created) else {
      return failed("ContextFailed", "llama_batch_ext_init returned no batch")
    }
    batch = newBatch
    vocab = llama_model_get_vocab(loaded)

    guard let builtIn = llama_model_chat_template(loaded, nil) else {
      return failed("NoChatTemplate", "the GGUF has no tokenizer.chat_template")
    }
    template = String(cString: builtIn)
    if template.contains("<think>") {
      guard template.contains(Self.thinkingOffInTemplate) else {
        return failed("TemplateUnsupported", "the chat template thinks, but not in the form Qwen3.5's turns thinking off")
      }
      addThinkingOff = true
    }
    do {
      replyClose = try Self.replyClose(template)
    } catch let failure as OfflineBackendFailure {
      return failed(failure.name, failure.message)
    } catch {
      return failed("TemplateUnsupported", "\(error)")
    }
    position = 0
    pending = []
    replyOpen = false
    return .success(Date().timeIntervalSince(started))
  }

  func generate(text: String, maxNew: Int, temperature: Float, turn: TurnBox) -> OfflineTurnStats {
    guard let context, let batch, let vocab else {
      return OfflineTurnStats(failure: OfflineBackendFailure(name: "NotLoaded", code: -1, message: "no context"))
    }
    var stats = OfflineTurnStats()

    // The GGUF's template trims what the user wrote; llama's formatter doesn't.
    let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let newConversation = position == 0 && pending.isEmpty
    let messages: [(role: String, content: String)] = newConversation && !system.isEmpty ? [("system", system), ("user", said)] : [("user", said)]
    let opening: [UInt8]
    do {
      opening = try Self.render(template, messages, addAssistant: true)
    } catch {
      stats.failure = error as? OfflineBackendFailure ?? OfflineBackendFailure(name: "TemplateFailed", code: -1, message: "\(error)")
      return stats
    }
    let promptBytes = (replyOpen ? replyClose : []) + opening + (addThinkingOff ? Self.thinkingOff : [])
    let tokens: [llama_token]
    do {
      tokens = try pending + tokenize(vocab, promptBytes, addSpecial: newConversation)
    } catch {
      stats.failure = error as? OfflineBackendFailure ?? OfflineBackendFailure(name: "TokenizeFailed", code: -1, message: "\(error)")
      return stats
    }
    stats.promptTokens = tokens.count
    stats.contextTokens = Int(position)
    // Room for the prompt and at least one reply token.
    guard Int(position) + tokens.count < contextSize else {
      stats.failure = OfflineBackendFailure(name: "ContextFull", code: 1, message: "\(Int(position) + tokens.count) of \(contextSize) tokens")
      return stats
    }

    let sampler = makeSampler(temperature)
    defer { llama_sampler_free(sampler) }

    let prefillStart = Date()
    var offset = 0
    while offset < tokens.count {
      let chunk = Array(tokens[offset..<min(offset + batchSize, tokens.count)])
      let rc = process(context, batch, chunk)
      if rc != 0 {
        stats.failure = forget(context, name: rc == 1 ? "ContextFull" : "DecodeFailed", code: Int(rc), during: "prefill")
        return stats
      }
      position += Int32(chunk.count)
      offset += chunk.count
    }
    pending = []
    replyOpen = true
    llama_synchronize(context)
    stats.prefillSeconds = Date().timeIntervalSince(prefillStart)
    stats.prefillTokensPerSecond = stats.prefillSeconds > 0 ? Double(tokens.count) / stats.prefillSeconds : 0
    turn.prefillDone()

    let decodeStart = Date()
    var pieces = Utf8Pieces()
    while true {
      let token = llama_sampler_sample(sampler, context, -1)
      if llama_vocab_is_eog(vocab, token) { break }
      stats.generated += 1
      let bytes = piece(vocab, token)
      if emit(pieces.push(bytes), turn) != 0 {
        pending = [token]
        break
      }
      if stats.generated >= maxNew {
        pending = [token]
        break
      }
      guard Int(position) < contextSize else {
        pending = [token]
        stats.failure = OfflineBackendFailure(name: "ContextFull", code: 1, message: "the reply filled \(contextSize) tokens")
        break
      }
      let rc = process(context, batch, [token])
      if rc != 0 {
        stats.failure = forget(context, name: rc == 1 ? "ContextFull" : "DecodeFailed", code: Int(rc), during: "decode")
        break
      }
      position += 1
    }
    let tail = pieces.finish()
    if !tail.isEmpty { _ = emit(tail, turn) }
    stats.decodeSeconds = Date().timeIntervalSince(decodeStart)
    stats.decodeTokensPerSecond = stats.decodeSeconds > 0 ? Double(stats.generated) / stats.decodeSeconds : 0
    stats.contextTokens = Int(position)
    return stats
  }

  func reset() -> OfflineBackendFailure? {
    guard let context else { return OfflineBackendFailure(name: "NotLoaded", code: -1, message: "no context") }
    llama_memory_clear(llama_get_memory(context), true)
    position = 0
    pending = []
    replyOpen = false
    return nil
  }

  func close() {
    if let batch { llama_batch_ext_free(batch) }
    if let context { llama_free(context) }
    if let llamaModel { llama_model_free(llamaModel) }
    batch = nil
    context = nil
    llamaModel = nil
    vocab = nil
    position = 0
    pending = []
    replyOpen = false
  }

  // MARK: - Turns

  /// Decodes `tokens` at the next positions, with logits for the last one only; llama_process's return code.
  private func process(_ context: OpaquePointer, _ batch: OpaquePointer, _ tokens: [llama_token]) -> Int32 {
    llama_batch_ext_clear(batch)
    for (i, token) in tokens.enumerated() {
      let index = llama_batch_ext_add_token(batch, 0, token)
      guard index >= 0 else { return -100 + index }
      var pos = position + Int32(i)
      _ = llama_batch_ext_set_pos(batch, index, &pos)
    }
    _ = llama_batch_ext_set_output_logits(batch, Int32(tokens.count - 1), true)
    return llama_process(context, LLAMA_PROCESS_TYPE_DECODE, batch)
  }

  /// A failed decode can leave part of the turn in memory, and Qwen3.5's recurrent layers can't take back part of a
  /// sequence, so the conversation starts over; the failure says so.
  private func forget(_ context: OpaquePointer, name: String, code: Int, during step: String) -> OfflineBackendFailure {
    llama_memory_clear(llama_get_memory(context), true)
    position = 0
    pending = []
    replyOpen = false
    return OfflineBackendFailure(name: name, code: code, message: "llama_process failed during \(step) (\(code)); the conversation was forgotten")
  }

  private func makeSampler(_ temperature: Float) -> UnsafeMutablePointer<llama_sampler> {
    let chain = llama_sampler_chain_init(llama_sampler_chain_default_params())!
    if temperature > 0 {
      llama_sampler_chain_add(chain, llama_sampler_init_temp(temperature))
      llama_sampler_chain_add(chain, llama_sampler_init_dist(seed))
    } else {
      llama_sampler_chain_add(chain, llama_sampler_init_greedy())
    }
    return chain
  }

  private func emit(_ bytes: [UInt8], _ turn: TurnBox) -> Int32 {
    bytes.withUnsafeBufferPointer { buffer in
      buffer.withMemoryRebound(to: CChar.self) { turn.piece($0.baseAddress, $0.count) }
    }
  }

  private func piece(_ vocab: OpaquePointer, _ token: llama_token) -> [UInt8] {
    var buffer = [CChar](repeating: 0, count: 64)
    var count = llama_token_to_piece(vocab, token, &buffer, Int32(buffer.count), 0, false)
    if count < 0 {
      buffer = [CChar](repeating: 0, count: Int(-count))
      count = llama_token_to_piece(vocab, token, &buffer, Int32(buffer.count), 0, false)
    }
    return buffer.prefix(Int(max(count, 0))).map { UInt8(bitPattern: $0) }
  }

  private func tokenize(_ vocab: OpaquePointer, _ bytes: [UInt8], addSpecial: Bool) throws -> [llama_token] {
    try bytes.withUnsafeBufferPointer { raw in
      try raw.withMemoryRebound(to: CChar.self) { text in
        var tokens = [llama_token](repeating: 0, count: text.count + 8)
        var count = llama_tokenize(vocab, text.baseAddress, Int32(text.count), &tokens, Int32(tokens.count), addSpecial, true)
        if count < 0 && count != Int32.min {
          tokens = [llama_token](repeating: 0, count: Int(-count))
          count = llama_tokenize(vocab, text.baseAddress, Int32(text.count), &tokens, Int32(tokens.count), addSpecial, true)
        }
        guard count >= 0 else {
          throw OfflineBackendFailure(name: "TokenizeFailed", code: Int(count), message: "llama_tokenize returned \(count)")
        }
        return Array(tokens.prefix(Int(count)))
      }
    }
  }

  // MARK: - Template

  /// `messages` through llama_chat_apply_template with the GGUF's template, as UTF-8.
  static func render(_ template: String, _ messages: [(role: String, content: String)], addAssistant: Bool) throws -> [UInt8] {
    let strings = messages.flatMap { [strdup($0.role), strdup($0.content)] }
    defer { strings.forEach { free($0) } }
    guard !strings.contains(where: { $0 == nil }) else {
      throw OfflineBackendFailure(name: "TemplateFailed", code: -1, message: "out of memory copying the messages")
    }
    let chat = (0..<messages.count).map { i in
      llama_chat_message(role: UnsafePointer(strings[2 * i]), content: UnsafePointer(strings[2 * i + 1]))
    }
    let size = messages.reduce(256) { $0 + 2 * ($1.role.utf8.count + $1.content.utf8.count) }
    var buffer = [CChar](repeating: 0, count: size)
    var count = llama_chat_apply_template(template, chat, chat.count, addAssistant, &buffer, Int32(buffer.count))
    if count > Int32(buffer.count) {
      buffer = [CChar](repeating: 0, count: Int(count))
      count = llama_chat_apply_template(template, chat, chat.count, addAssistant, &buffer, Int32(buffer.count))
    }
    guard count >= 0 else {
      throw OfflineBackendFailure(name: "TemplateUnsupported", code: Int(count), message: "llama_chat_apply_template doesn't know the GGUF's chat template")
    }
    return buffer.prefix(Int(count)).map { UInt8(bitPattern: $0) }
  }

  /// What the template writes after an assistant's words, found by formatting a one-exchange chat with and without them.
  static func replyClose(_ template: String) throws -> [UInt8] {
    let reply = "b"
    let opened = try render(template, [("user", "a")], addAssistant: true)
    let closed = try render(template, [("user", "a"), ("assistant", reply)], addAssistant: false)
    let words = Array(reply.utf8)
    guard closed.starts(with: opened), closed.dropFirst(opened.count).starts(with: words) else {
      throw OfflineBackendFailure(name: "TemplateUnsupported", code: -1, message: "the chat template doesn't add turns one after another")
    }
    let close = Array(closed.dropFirst(opened.count + words.count))
    guard !close.isEmpty else {
      throw OfflineBackendFailure(name: "TemplateUnsupported", code: -1, message: "the chat template writes nothing after a reply")
    }
    return close
  }
}

/// Holds back a piece's last bytes while they are the start of a character the next token finishes.
struct Utf8Pieces {
  private var held: [UInt8] = []

  /// The bytes that end on a whole character; the rest wait for the next piece.
  mutating func push(_ bytes: [UInt8]) -> [UInt8] {
    held += bytes
    let cut = Self.wholePrefix(held)
    let out = Array(held.prefix(cut))
    held.removeFirst(cut)
    return out
  }

  /// Whatever is still held, at the end of the turn.
  mutating func finish() -> [UInt8] {
    defer { held = [] }
    return held
  }

  /// The length of `bytes` up to the start of a trailing character that isn't complete yet.
  static func wholePrefix(_ bytes: [UInt8]) -> Int {
    var start = bytes.count
    var back = 0
    while start > 0 && back < 4 {
      start -= 1
      back += 1
      let byte = bytes[start]
      if byte & 0b1100_0000 != 0b1000_0000 {
        let length = byte >= 0b1111_0000 ? 4 : byte >= 0b1110_0000 ? 3 : byte >= 0b1100_0000 ? 2 : 1
        return back < length ? start : bytes.count
      }
    }
    return bytes.count
  }
}
