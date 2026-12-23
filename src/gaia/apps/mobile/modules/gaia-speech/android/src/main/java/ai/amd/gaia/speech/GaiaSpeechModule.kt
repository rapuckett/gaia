// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.speech

import android.Manifest
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.SpeechRecognizer
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.Locale

internal class SpeechException(code: String, message: String) : CodedException(code, message, null)

/**
 * Speech recognition and text-to-speech on the phone itself. Recognition is only ever Android 12's on-device recognizer
 * (createOnDeviceSpeechRecognizer), never the network one; speech only uses voices that need no network. When the phone
 * can't do it on the device, the call says why instead.
 */
class GaiaSpeechModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val main = Handler(Looper.getMainLooper())
  private var listening: OnDeviceListening? = null
  private val speaking by lazy { OfflineSpeaking(context) { name, body -> sendEvent(name, body) } }

  override fun definition() = ModuleDefinition {
    Name("GaiaSpeech")

    Events("speechStart", "partial", "final", "listenError", "level", "speakStart", "speakEnd")

    Function("logStep") { line: String ->
      voiceStep(line)
    }

    AsyncFunction("languages") { promise: Promise ->
      speaking.whenReady { engine ->
        val voiceTags = speaking.offlineVoices(engine, null).map { it.locale.toLanguageTag() }
        recognitionLanguages { onDevice ->
          val tags = (onDevice?.known.orEmpty() + voiceTags + Locale.getDefault().toLanguageTag()).distinct().sorted()
          promise.resolve(
            tags.map { tag ->
              val recognition = when {
                onDevice == null -> genericRecognition(tag)
                onDevice.installedFor(tag) == null -> SpeechRefusal.LanguageNotOnDevice(tag)
                else -> null
              }
              mapOf(
                "tag" to tag,
                "name" to displayName(tag),
                "recognition" to available(recognition),
                "speech" to available(speaking.refusal(engine, tag)),
              )
            },
          )
        }
      }
    }

    AsyncFunction("recognitionAvailability") { tag: String, promise: Promise ->
      voiceStep("recognitionAvailability", "start", mapOf("tag" to tag))
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        promise.resolve(TOO_OLD.availability)
        return@AsyncFunction
      }
      micRefusal { refused ->
        if (refused != null) {
          voiceStep("recognitionAvailability", "refused", refused.event)
          promise.resolve(refused.availability)
        } else {
          recognitionFor(tag) { _, refusal ->
            voiceStep("recognitionAvailability", "done", refusal?.event ?: OK)
            promise.resolve(available(refusal))
          }
        }
      }
    }

    AsyncFunction("speechAvailability") { tag: String, promise: Promise ->
      speaking.whenReady { engine -> promise.resolve(available(speaking.refusal(engine, tag))) }
    }

    AsyncFunction("requestPermissions") { promise: Promise ->
      voiceStep("requestPermissions", "start")
      askMic { refused ->
        voiceStep("requestPermissions", "done", refused?.event ?: OK)
        promise.resolve(available(refused))
      }
    }

    AsyncFunction("listen") { options: ListenOptions, promise: Promise ->
      if (options.tag.isEmpty()) throw SpeechException("bad_request", "listen needs a language tag.")
      voiceStep("listen", "start", mapOf("tag" to options.tag))
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        promise.resolve(TOO_OLD.availability)
        return@AsyncFunction
      }
      askMic { refused ->
        if (refused != null) {
          voiceStep("listen", "refused", refused.event)
          promise.resolve(refused.availability)
          return@askMic
        }
        recognitionFor(options.tag) { tag, refusal ->
          if (refusal != null) {
            voiceStep("listen", "refused", refusal.event)
            promise.resolve(refusal.availability)
          } else {
            listener().start(tag, options.partials)
            voiceStep("listen", "started", mapOf("tag" to tag))
            promise.resolve(OK)
          }
        }
      }
    }

    AsyncFunction("stopListening") {
      main.post { listening?.stop() }
    }

    AsyncFunction("cancelListening") {
      main.post { listening?.cancel() }
    }

    AsyncFunction("voices") { tag: String?, promise: Promise ->
      speaking.whenReady { engine -> promise.resolve(speaking.offlineVoices(engine, tag).map(::describe)) }
    }

    AsyncFunction("speak") { text: String, options: SpeakOptions, promise: Promise ->
      if (options.tag.isEmpty()) throw SpeechException("bad_request", "speak needs a language tag.")
      speaking.whenReady { engine ->
        try {
          promise.resolve(available(speaking.speak(engine, text, options.voiceId, options.tag, options.rate)))
        } catch (e: CodedException) {
          promise.reject(e)
        }
      }
    }

    AsyncFunction("stopSpeaking") {
      speaking.stop()
    }

    AsyncFunction("talkBackBlocker") {
      val blocker = talkBackBlocker()
      voiceStep("talkBackBlocker", "done", mapOf("blocker" to (blocker ?: "none")))
      blocker
    }

    // The mic stops in the background; what was heard so far becomes the final result.
    OnActivityEntersBackground {
      main.post { listening?.stop() }
    }

    OnDestroy {
      main.post { listening?.cancel() }
      speaking.shutdown()
    }
  }

  /** What would make an unasked reading intrude: a call, silent or vibrate, or other audio. Reads AudioManager only, so no permission. */
  private fun talkBackBlocker(): String? {
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    return when {
      audio.mode == AudioManager.MODE_IN_CALL ||
        audio.mode == AudioManager.MODE_IN_COMMUNICATION ||
        audio.mode == AudioManager.MODE_RINGTONE -> "call"
      audio.ringerMode != AudioManager.RINGER_MODE_NORMAL -> "silent"
      audio.isMusicActive -> "otherAudio"
      else -> null
    }
  }

  @android.annotation.TargetApi(Build.VERSION_CODES.S)
  private fun listener(): OnDeviceListening =
    listening ?: OnDeviceListening(context) { name, body -> sendEvent(name, body) }.also { listening = it }

  /** Below Android 13 nothing lists languages: too old, or ok when the on-device recognizer exists at all. */
  private fun genericRecognition(tag: String): SpeechRefusal? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return TOO_OLD
    return if (SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) null else SpeechRefusal.LanguageNotOnDevice(tag)
  }

  private fun recognitionLanguages(done: (OnDeviceLanguages?) -> Unit) {
    main.post {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) done(null) else onDeviceLanguages(context, done)
    }
  }

  /** On the main thread: the tag to listen with (the installed one that serves it), or why it can't. Android 12+. */
  @android.annotation.TargetApi(Build.VERSION_CODES.S)
  private fun recognitionFor(tag: String, done: (String, SpeechRefusal?) -> Unit) {
    main.post {
      if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
        done(tag, SpeechRefusal.LanguageNotOnDevice(tag))
        return@post
      }
      onDeviceLanguages(context) { onDevice ->
        if (onDevice == null) {
          done(tag, null)
        } else {
          val installed = onDevice.installedFor(tag)
          done(installed ?: tag, if (installed == null) SpeechRefusal.LanguageNotOnDevice(tag) else null)
        }
      }
    }
  }

  /** A refused mic; one never asked doesn't count, since `listen` asks. */
  private fun micRefusal(done: (SpeechRefusal?) -> Unit) {
    val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
    permissions.getPermissions(
      PermissionsResponseListener { result ->
        val denied = result[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.DENIED
        done(if (denied) SpeechRefusal.NoPermission("microphone") else null)
      },
      Manifest.permission.RECORD_AUDIO,
    )
  }

  private fun askMic(done: (SpeechRefusal?) -> Unit) {
    val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
    permissions.askForPermissions(
      PermissionsResponseListener { result ->
        val granted = result[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED
        done(if (granted) null else SpeechRefusal.NoPermission("microphone"))
      },
      Manifest.permission.RECORD_AUDIO,
    )
  }
}

class ListenOptions : Record {
  @Field val tag: String = ""

  @Field val partials: Boolean = false
}

class SpeakOptions : Record {
  @Field val voiceId: String? = null

  @Field val tag: String = ""

  @Field val rate: Double = 1.0

  /** iOS only: Android's silent mode is checked by talkBackBlocker instead. */
  @Field val ambient: Boolean = false
}
