// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.speech

import android.content.Intent
import android.speech.RecognizerIntent
import android.util.Log
import java.util.Locale

/** One `GAIA_VOICE_STEP` line in logcat, so a device run shows where a mic tap stopped. Never audio, transcripts or tokens. */
internal fun voiceStep(line: String) {
  Log.i("GaiaSpeech", "GAIA_VOICE_STEP $line")
}

/** A native step: `native.<step> <phase> <fields>`. */
internal fun voiceStep(step: String, phase: String, fields: Map<String, Any> = emptyMap()) {
  voiceStep("native.$step $phase ${org.json.JSONObject(fields)}")
}

/** Why the phone can't do it on the device; the JS side names the fix. */
internal sealed class SpeechRefusal(private val fields: Map<String, Any>) {
  class OsTooOld(minimum: String) : SpeechRefusal(mapOf("reason" to "os_too_old", "minimum" to minimum))
  class LanguageNotOnDevice(language: String) : SpeechRefusal(mapOf("reason" to "language_not_on_device", "language" to language))
  class NoPermission(which: String) : SpeechRefusal(mapOf("reason" to "no_permission", "which" to which))
  class NoOfflineVoice(language: String) : SpeechRefusal(mapOf("reason" to "no_offline_voice", "language" to language))

  /** The listenError payload. */
  val event: Map<String, Any> get() = fields

  val availability: Map<String, Any> get() = fields + ("ok" to false)
}

internal val OK: Map<String, Any> = mapOf("ok" to true)

internal fun available(refusal: SpeechRefusal?): Map<String, Any> = refusal?.availability ?: OK

/** On-device recognition needs createOnDeviceSpeechRecognizer, which Android 12 (API 31) added. */
internal val TOO_OLD = SpeechRefusal.OsTooOld("Android 12")

/** `language` (a tag the OS gave) serves `tag`: the same tag, or the same language when `tag` names no region. */
internal fun languageServes(language: String, tag: String): Boolean {
  val have = language.replace('_', '-').lowercase(Locale.ROOT)
  val want = tag.replace('_', '-').lowercase(Locale.ROOT)
  return have == want || (!want.contains('-') && have.substringBefore('-') == want)
}

internal fun displayName(tag: String): String {
  val name = Locale.forLanguageTag(tag).getDisplayName(Locale.getDefault())
  return name.ifEmpty { tag }
}

internal fun recognizeIntent(tag: String, partials: Boolean): Intent =
  Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    putExtra(RecognizerIntent.EXTRA_LANGUAGE, tag)
    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, partials)
    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
  }
