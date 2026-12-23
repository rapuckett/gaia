// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.speech

import android.annotation.TargetApi
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.SpeechRecognizer
import android.util.Log

private const val LOG_TAG = "GaiaSpeech"

/** Some recognizer services never answer checkRecognitionSupport; past this the languages are unknown, as on an error. */
private const val SUPPORT_TIMEOUT_MS = 5_000L

/** What the on-device recognizer has for each language, from Android 13's checkRecognitionSupport. */
internal class OnDeviceLanguages(val installed: List<String>, val known: List<String>) {
  /** The installed tag that serves `tag`, or null when it isn't on the phone. */
  fun installedFor(tag: String): String? =
    installed.firstOrNull { it.equals(tag, ignoreCase = true) } ?: installed.firstOrNull { languageServes(it, tag) }
}

/**
 * Asks the on-device recognizer which languages it has. Null when it can't say (below Android 13, or the check failed):
 * the language is then reported ok and a missing one surfaces from the recognizer as listenError.
 */
internal fun onDeviceLanguages(context: Context, done: (OnDeviceLanguages?) -> Unit) {
  if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
    done(null)
    return
  }
  checkSupport(context, done)
}

@TargetApi(Build.VERSION_CODES.TIRAMISU)
private fun checkSupport(context: Context, done: (OnDeviceLanguages?) -> Unit) {
  val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
  val main = Handler(Looper.getMainLooper())
  var answered = false
  val finish: (OnDeviceLanguages?) -> Unit = { result ->
    if (!answered) {
      answered = true
      recognizer.destroy()
      done(result)
    }
  }
  val timeout = Runnable {
    Log.w(LOG_TAG, "The on-device recognizer didn't list its languages in $SUPPORT_TIMEOUT_MS ms; listening will report a missing one.")
    voiceStep("checkSupport", "timeout", mapOf("ms" to SUPPORT_TIMEOUT_MS))
    finish(null)
  }
  main.postDelayed(timeout, SUPPORT_TIMEOUT_MS)
  val intent = recognizeIntent(java.util.Locale.getDefault().toLanguageTag(), partials = false)
  recognizer.checkRecognitionSupport(intent, context.mainExecutor, object : RecognitionSupportCallback {
    override fun onSupportResult(support: RecognitionSupport) {
      main.removeCallbacks(timeout)
      val known = support.installedOnDeviceLanguages + support.pendingOnDeviceLanguages + support.supportedOnDeviceLanguages
      voiceStep("checkSupport", "done", mapOf("installed" to support.installedOnDeviceLanguages.size))
      finish(OnDeviceLanguages(support.installedOnDeviceLanguages, known.distinct()))
    }

    override fun onError(error: Int) {
      main.removeCallbacks(timeout)
      Log.w(LOG_TAG, "The on-device recognizer couldn't list its languages (error $error); listening will report a missing one.")
      voiceStep("checkSupport", "failed", mapOf("error" to error))
      finish(null)
    }
  })
}

/**
 * One listening session at a time on Android 12's on-device recognizer, which never sends audio off the phone. Every
 * call and callback runs on the main thread.
 */
@TargetApi(Build.VERSION_CODES.S)
internal class OnDeviceListening(
  private val context: Context,
  private val emit: (String, Map<String, Any>) -> Unit,
) {
  private var recognizer: SpeechRecognizer? = null
  private var session = 0

  fun start(tag: String, partials: Boolean) {
    cancel()
    val id = ++session
    val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
    recognizer.setRecognitionListener(Listener(id, tag, partials))
    this.recognizer = recognizer
    recognizer.startListening(recognizeIntent(tag, partials))
  }

  /** The recognizer stops listening and sends its final result. */
  fun stop() {
    recognizer?.stopListening()
  }

  fun cancel() {
    session += 1
    recognizer?.let {
      it.cancel()
      it.destroy()
    }
    recognizer = null
  }

  private fun send(id: Int, name: String, body: Map<String, Any>) {
    if (id == session) emit(name, body)
  }

  /** The session's last event: the recognizer is released. */
  private fun end(id: Int, name: String, body: Map<String, Any>) {
    if (id != session) return
    session += 1
    recognizer?.destroy()
    recognizer = null
    emit(name, body)
  }

  private inner class Listener(private val id: Int, private val tag: String, private val partials: Boolean) : RecognitionListener {
    override fun onReadyForSpeech(params: Bundle?) {
      voiceStep("listen", "ready")
    }

    override fun onBeginningOfSpeech() {
      send(id, "speechStart", emptyMap())
    }

    // rmsdB runs about -2 to 10; the UI wants a 0..1 meter.
    override fun onRmsChanged(rmsdB: Float) {
      send(id, "level", mapOf("rms" to ((rmsdB + 2f) / 12f).coerceIn(0f, 1f).toDouble()))
    }

    override fun onBufferReceived(buffer: ByteArray?) {}

    override fun onEndOfSpeech() {}

    override fun onPartialResults(partialResults: Bundle?) {
      if (partials) send(id, "partial", mapOf("text" to text(partialResults)))
    }

    override fun onResults(results: Bundle?) {
      voiceStep("listen", "ended", mapOf("event" to "final"))
      end(id, "final", mapOf("text" to text(results)))
    }

    override fun onError(error: Int) {
      voiceStep("listen", "recognizer_error", mapOf("error" to errorName(error)))
      when (error) {
        // Nothing was heard: an empty result, not a failure.
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> end(id, "final", mapOf("text" to ""))
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> end(id, "listenError", SpeechRefusal.NoPermission("microphone").event)
        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
          end(id, "listenError", SpeechRefusal.LanguageNotOnDevice(tag).event)
        else -> end(id, "listenError", mapOf("reason" to "failed", "detail" to "on-device recognizer error ${errorName(error)}"))
      }
    }

    override fun onEvent(eventType: Int, params: Bundle?) {}

    private fun text(bundle: Bundle?): String =
      bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
  }
}

private fun errorName(error: Int): String =
  when (error) {
    SpeechRecognizer.ERROR_AUDIO -> "audio"
    SpeechRecognizer.ERROR_CLIENT -> "client"
    SpeechRecognizer.ERROR_NETWORK -> "network"
    SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network_timeout"
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
    SpeechRecognizer.ERROR_SERVER -> "server"
    SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> "server_disconnected"
    SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "too_many_requests"
    else -> error.toString()
  }
