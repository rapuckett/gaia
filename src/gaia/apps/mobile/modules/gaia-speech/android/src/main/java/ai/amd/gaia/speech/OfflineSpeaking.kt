// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.speech

import android.content.Context
import android.media.AudioAttributes
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Log
import java.util.UUID

private const val LOG_TAG = "GaiaSpeech"

/** The phone's text-to-speech, with only the voices that need no network. */
internal class OfflineSpeaking(
  private val context: Context,
  private val emit: (String, Map<String, Any>) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())
  private var tts: TextToSpeech? = null
  private var ready: Boolean? = null
  private val waiting = ArrayList<(TextToSpeech?) -> Unit>()

  /** Runs `action` on the main thread once the engine has started; null when the phone has no working engine. */
  fun whenReady(action: (TextToSpeech?) -> Unit) {
    main.post {
      when (ready) {
        true -> action(tts)
        false -> action(null)
        null -> {
          waiting.add(action)
          if (tts == null) open()
        }
      }
    }
  }

  private fun open() {
    tts = TextToSpeech(context.applicationContext) { status ->
      main.post {
        ready = status == TextToSpeech.SUCCESS
        if (ready == false) Log.w(LOG_TAG, "No text-to-speech engine started (status $status); the phone has no voice to offer.")
        val engine = if (ready == true) tts else null
        engine?.setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build(),
        )
        engine?.setOnUtteranceProgressListener(progress)
        val queued = ArrayList(waiting)
        waiting.clear()
        queued.forEach { it(engine) }
      }
    }
  }

  fun offlineVoices(engine: TextToSpeech?, tag: String?): List<Voice> =
    engine?.voices.orEmpty().filter { voice ->
      isOffline(voice) && (tag == null || languageServes(voice.locale.toLanguageTag(), tag))
    }.sortedBy { it.name }

  fun refusal(engine: TextToSpeech?, tag: String): SpeechRefusal? =
    if (offlineVoices(engine, tag).isEmpty()) SpeechRefusal.NoOfflineVoice(tag) else null

  /** Queues `text`; a refusal when the voice, or every voice for `tag`, needs the network. */
  fun speak(engine: TextToSpeech?, text: String, voiceId: String?, tag: String, rate: Double): SpeechRefusal? {
    val voice = if (voiceId != null) {
      val found = engine?.voices.orEmpty().firstOrNull { it.name == voiceId }
        ?: throw SpeechException("unknown_voice", "The voice $voiceId isn't on this phone any more. Choose another in Settings › Voice.")
      if (!isOffline(found)) return SpeechRefusal.NoOfflineVoice(tag)
      found
    } else {
      offlineVoices(engine, tag).maxByOrNull { it.quality } ?: return SpeechRefusal.NoOfflineVoice(tag)
    }
    val tts = engine ?: return SpeechRefusal.NoOfflineVoice(tag)
    if (tts.setVoice(voice) != TextToSpeech.SUCCESS) {
      throw SpeechException("speak_failed", "The phone's text-to-speech engine refused the voice ${voice.name}.")
    }
    tts.setSpeechRate(rate.toFloat())
    if (tts.speak(text, TextToSpeech.QUEUE_ADD, Bundle(), UUID.randomUUID().toString()) != TextToSpeech.SUCCESS) {
      throw SpeechException("speak_failed", "The phone's text-to-speech engine didn't take the text.")
    }
    return null
  }

  fun stop() {
    whenReady { it?.stop() }
  }

  fun shutdown() {
    main.post {
      tts?.shutdown()
      tts = null
      ready = null
    }
  }

  private val progress = object : UtteranceProgressListener() {
    override fun onStart(utteranceId: String) {
      emit("speakStart", mapOf("utteranceId" to utteranceId))
    }

    override fun onDone(utteranceId: String) {
      emit("speakEnd", mapOf("utteranceId" to utteranceId))
    }

    override fun onStop(utteranceId: String, interrupted: Boolean) {
      emit("speakEnd", mapOf("utteranceId" to utteranceId))
    }

    @Deprecated("Deprecated in Java")
    override fun onError(utteranceId: String) {
      onError(utteranceId, TextToSpeech.ERROR)
    }

    override fun onError(utteranceId: String, errorCode: Int) {
      Log.e(LOG_TAG, "Text-to-speech failed on an utterance (error $errorCode).")
      emit("speakEnd", mapOf("utteranceId" to utteranceId))
    }
  }
}

internal fun isOffline(voice: Voice): Boolean =
  !voice.isNetworkConnectionRequired && !voice.features.orEmpty().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)

internal fun qualityOf(voice: Voice): String =
  when {
    voice.quality >= Voice.QUALITY_VERY_HIGH -> "premium"
    voice.quality >= Voice.QUALITY_HIGH -> "enhanced"
    else -> "default"
  }

internal fun describe(voice: Voice): Map<String, Any> =
  mapOf("id" to voice.name, "name" to voice.name, "language" to voice.locale.toLanguageTag(), "quality" to qualityOf(voice))
