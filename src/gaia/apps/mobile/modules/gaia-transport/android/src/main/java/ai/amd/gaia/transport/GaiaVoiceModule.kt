// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.transport

import android.Manifest
import android.content.Context
import android.util.Log
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Voice sessions with a paired PC: the mic goes up and GAIA's speech comes down a pinned WebSocket, natively, so no
 * audio frame and no device token crosses into JavaScript. JavaScript sends and receives the JSON messages.
 */
class GaiaVoiceModule : Module() {
  private val sessions = ConcurrentHashMap<String, VoiceSessionHost>()

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val vault: DeviceVault by lazy { deviceVault(context) }

  override fun definition() = ModuleDefinition {
    Name("GaiaVoice")

    Events("onVoiceEvent", "onPlayback", "onLevel", "onPaused", "onClosed")

    AsyncFunction("open") { options: VoiceOpenOptions, promise: Promise ->
      // One audio session at a time: a new open ends any other, and waits for it to give the audio back.
      closeAll(wait = true)
      val session = VoiceSessionHost(
        options,
        context,
        vault,
        promise,
        emit = { name, body -> sendEvent(name, body) },
        onEnded = { id -> sessions.remove(id) },
      )
      sessions[options.id] = session
      session.open()
    }

    Function("send") { id: String, json: String ->
      try {
        voiceClientMessageType(json)
      } catch (e: VoiceFault) {
        throw CodedException(e.code, e.message, null)
      }
      sessions[id]?.run { it.send(json) }
      Unit
    }

    Function("interrupt") { id: String ->
      sessions[id]?.run { it.interrupt() }
      Unit
    }

    Function("setMuted") { id: String, muted: Boolean ->
      sessions[id]?.run { it.setMuted(muted) }
      Unit
    }

    Function("setVolume") { id: String, volume: Double ->
      sessions[id]?.run { it.setVolume(volume.toFloat()) }
      Unit
    }

    AsyncFunction("close") { id: String, promise: Promise ->
      val session = sessions[id]
      if (session == null) {
        promise.resolve(null)
      } else {
        session.run {
          it.close()
          promise.resolve(null)
        }
      }
    }

    AsyncFunction("getMicPermission") { promise: Promise ->
      Permissions.getPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.RECORD_AUDIO)
    }

    AsyncFunction("requestMicPermission") { promise: Promise ->
      Permissions.askForPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.RECORD_AUDIO)
    }

    // Lock, app switch and the home screen all pause; coming back never restarts anything.
    OnActivityEntersBackground {
      sessions.values.forEach { session -> session.run { it.lifecycle(VoiceLifecycle.Background) } }
    }

    OnDestroy {
      closeAll(wait = false)
    }
  }

  private fun closeAll(wait: Boolean) {
    sessions.values.forEach { session -> if (wait) session.closeNow() else session.run { it.close() } }
  }
}

class VoiceOpenOptions : Record {
  @Field val id: String = ""

  @Field val pcId: String = ""

  @Field val url: String = ""

  @Field val purpose: String = "voice"

  @Field val language: String = "en"

  @Field val volume: Double = 1.0

  @Field val muted: Boolean = false
}

/** One session's thread, socket, audio and controller. */
private class VoiceSessionHost(
  private val options: VoiceOpenOptions,
  context: Context,
  private val vault: DeviceVault,
  private var promise: Promise?,
  private val emit: (String, Map<String, Any?>) -> Unit,
  private val onEnded: (String) -> Unit,
) : VoiceHost, VoiceLink {
  private val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { runnable ->
    Thread(runnable, "GaiaVoiceSession").apply { isDaemon = true }
  }
  private val audio: AndroidVoiceAudio
  private val controller: VoiceController
  private var socket: PinnedSocket? = null
  private var ticker: ScheduledFuture<*>? = null

  init {
    audio = AndroidVoiceAudio(
      context.applicationContext,
      options.purpose == "voice",
      VoiceAudioCallbacks(
        onMic = { samples -> post { controller.micSamples(samples) } },
        onPlayed = { count, generation -> post { controller.audioPlayed(count, generation) } },
        onLifecycle = { event -> post { controller.lifecycle(event) } },
        onFocusDuck = { on -> post { controller.focusDuck(on) } },
        onFault = { fault -> post { controller.audioFailed(fault) } },
      ),
    )
    controller = VoiceController(
      options.id, options.purpose, options.language, options.volume.toFloat(), options.muted, audio, this,
    )
  }

  fun run(work: (VoiceController) -> Unit) = post { work(controller) }

  /** Closes on the session's thread and returns once its audio is stopped; never call it from that thread. */
  fun closeNow() {
    try {
      executor.submit { controller.close() }.get(VOICE_CLOSE_GRACE_MS, TimeUnit.MILLISECONDS)
    } catch (e: RejectedExecutionException) {
      Log.d("GaiaVoice", "Voice session ${options.id} had already ended")
    } catch (e: TimeoutException) {
      throw CodedException("mic_busy", "The previous voice session didn't give the audio back within 5 s.", e)
    }
  }

  fun open() = post {
    if (options.purpose != "voice" && options.purpose != "dictation") {
      settleOpen(VoiceFault("bad_request", "A voice session's purpose is voice or dictation."))
      ended()
      return@post
    }
    if (!controller.start()) return@post
    val listener = object : PinnedSocketListener {
      // The socket's event thread only hands off; all work happens on the session's thread.
      override fun onOpen() = post { controller.socketOpened() }

      override fun onText(text: String) = post { controller.socketText(text) }

      override fun onBinary(bytes: ByteArray) = post { controller.socketBinary(bytes) }

      override fun onEnd(end: SocketEnd) = post {
        controller.socketEnded(end.code, end.reason, end.status, end.error?.let { VoiceFault(it.code, it.message ?: it.code) })
      }
    }
    try {
      socket = openPinnedSocket(vault, options.pcId, options.url, listener)
      controller.link = this
      ticker = executor.scheduleWithFixedDelay(
        {
          audio.pollPlayed()
          controller.tick()
        },
        VOICE_TICK_MS,
        VOICE_TICK_MS,
        TimeUnit.MILLISECONDS,
      )
    } catch (e: TransportException) {
      controller.socketEnded(1006, "", null, VoiceFault(e.code, e.message ?: e.code))
    }
  }

  // ── VoiceLink ───────────────────────────────────────────────────────────

  override fun sendText(text: String) = socket?.sendText(text) ?: false

  override fun sendBinary(bytes: ByteArray) = socket?.sendBinary(bytes) ?: false

  override fun close() {
    socket?.close()
  }

  override fun cancel() {
    socket?.cancel()
  }

  // ── VoiceHost ───────────────────────────────────────────────────────────

  override fun emit(name: String, body: Map<String, Any?>) = emit.invoke(name, body)

  override fun schedule(delayMs: Long, work: () -> Unit) {
    try {
      executor.schedule(work, delayMs, TimeUnit.MILLISECONDS)
    } catch (e: RejectedExecutionException) {
      Log.d("GaiaVoice", "Dropped a timer after voice session ${options.id} ended")
    }
  }

  override fun settleOpen(fault: VoiceFault?) {
    val promise = promise ?: return
    this.promise = null
    if (fault == null) promise.resolve(null) else promise.reject(CodedException(fault.code, fault.message, null))
  }

  override fun ended() {
    ticker?.cancel(false)
    ticker = null
    onEnded(options.id)
    // Long enough for the close grace and its cancel to run.
    executor.schedule({ executor.shutdown() }, VOICE_CLOSE_GRACE_MS + 1_000, TimeUnit.MILLISECONDS)
  }

  private fun post(work: () -> Unit) {
    try {
      executor.execute(work)
    } catch (e: RejectedExecutionException) {
      // The session ended and its thread is gone; a late socket or audio callback has nothing left to do.
      Log.d("GaiaVoice", "Dropped a callback after voice session ${options.id} ended")
    }
  }
}
