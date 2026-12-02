// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.transport

import kotlin.math.min
import kotlin.math.sqrt
import org.json.JSONException
import org.json.JSONObject

// The voice socket's audio formats: PCM16 LE mono, 16 kHz up in 100 ms frames, 24 kHz down.
internal const val VOICE_MIC_RATE = 16_000
internal const val VOICE_SPEECH_RATE = 24_000
internal const val VOICE_MIC_FRAME_SAMPLES = 1_600

/** Speech starts once this much is buffered, or at speaking_done with anything buffered. */
internal const val VOICE_JITTER_SAMPLES = VOICE_SPEECH_RATE * 120 / 1000

/** More unplayed speech than this ends the session: it arrives faster than real time, but never this far ahead. */
internal const val VOICE_SPEECH_CAP_SAMPLES = VOICE_SPEECH_RATE * 60
internal const val VOICE_DUCK_FACTOR = 0.25f
internal const val VOICE_CLOSE_GRACE_MS = 5_000L
internal const val VOICE_TICK_MS = 50L

/** PCM16 little-endian conversions and the level the voice shape follows. */
internal object VoicePcm {
  fun samples(bytes: ByteArray): ShortArray {
    val out = ShortArray(bytes.size / 2)
    for (i in out.indices) {
      out[i] = ((bytes[2 * i].toInt() and 0xFF) or (bytes[2 * i + 1].toInt() shl 8)).toShort()
    }
    return out
  }

  fun bytes(samples: ShortArray): ByteArray {
    val out = ByteArray(samples.size * 2)
    for (i in samples.indices) {
      val bits = samples[i].toInt()
      out[2 * i] = (bits and 0xFF).toByte()
      out[2 * i + 1] = ((bits shr 8) and 0xFF).toByte()
    }
    return out
  }

  /** RMS scaled to roughly 0..1 for speech, as the web's analyser level. */
  fun level(samples: ShortArray): Float {
    if (samples.isEmpty()) return 0f
    var sum = 0.0
    for (sample in samples) {
      val x = sample / 32768.0
      sum += x * x
    }
    return min(1.0, sqrt(sum / samples.size) * 5).toFloat()
  }
}

/** Cuts a stream of mic samples into exact 100 ms frames. */
internal class VoiceFramer(private val frameSamples: Int = VOICE_MIC_FRAME_SAMPLES) {
  private var pending = ShortArray(0)

  fun push(samples: ShortArray): List<ShortArray> {
    val all = pending + samples
    val frames = ArrayList<ShortArray>()
    var start = 0
    while (all.size - start >= frameSamples) {
      frames.add(all.copyOfRange(start, start + frameSamples))
      start += frameSamples
    }
    pending = all.copyOfRange(start, all.size)
    return frames
  }

  fun reset() {
    pending = ShortArray(0)
  }
}

/**
 * GAIA's speech between the socket and the player: a 120 ms jitter start, played and pushed counts for caption
 * timing, an instant flush, and a hard cap. The output reports what it played; chunks handed to it and not yet
 * played can be handed again when the output is rebuilt.
 */
internal class VoiceSpeechQueue(
  private val jitterSamples: Int = VOICE_JITTER_SAMPLES,
  private val capSamples: Int = VOICE_SPEECH_CAP_SAMPLES,
) {
  private class Handed(var samples: ShortArray, var offset: Int, val level: Float)

  class Pushed(val hand: List<ShortArray>, val becameActive: Boolean, val overflow: Boolean)

  /** Samples pushed and played since the session began; a flush sets pushed back to played. */
  var pushed = 0L
    private set
  var played = 0L
    private set

  /** Bumped by every flush and re-hand, so the output's reports about older chunks are ignored. */
  var generation = 0
    private set

  /** Handed to the output and draining. */
  var playing = false
    private set

  /** Anything pushed and not yet played or flushed. */
  var active = false
    private set
  private val waiting = ArrayList<ShortArray>()
  private var waitingSamples = 0
  private val handed = ArrayDeque<Handed>()

  fun push(samples: ShortArray): Pushed {
    if (samples.isEmpty()) return Pushed(emptyList(), false, false)
    pushed += samples.size
    val becameActive = !active
    active = true
    if (pushed - played > capSamples) return Pushed(emptyList(), becameActive, true)
    if (playing) {
      handed.addLast(Handed(samples, 0, VoicePcm.level(samples)))
      return Pushed(listOf(samples), becameActive, false)
    }
    waiting.add(samples)
    waitingSamples += samples.size
    return Pushed(if (waitingSamples >= jitterSamples) startPlaying() else emptyList(), becameActive, false)
  }

  /** No more speech for now: play what is buffered even under the jitter target. */
  fun end(): List<ShortArray> = if (!playing && waitingSamples > 0) startPlaying() else emptyList()

  /** The output played `count` samples of `generation`; true when that drained everything. */
  fun didPlay(count: Int, generation: Int): Boolean {
    if (generation != this.generation || !playing || count <= 0) return false
    var left = count
    while (left > 0 && handed.isNotEmpty()) {
      val head = handed.first()
      val take = min(head.samples.size - head.offset, left)
      head.offset += take
      played += take
      left -= take
      if (head.offset == head.samples.size) handed.removeFirst()
    }
    if (handed.isNotEmpty() || waiting.isNotEmpty()) return false
    playing = false
    active = false
    return true
  }

  /** Drops everything at once; true when anything was queued or playing. */
  fun flush(): Boolean {
    val was = active
    waiting.clear()
    waitingSamples = 0
    handed.clear()
    playing = false
    active = false
    pushed = played
    generation += 1
    return was
  }

  /** What the output had and hadn't played yet, for a rebuilt output; reports about the old one are ignored after. */
  fun rehand(): List<ShortArray> {
    generation += 1
    for (chunk in handed) {
      chunk.samples = chunk.samples.copyOfRange(chunk.offset, chunk.samples.size)
      chunk.offset = 0
    }
    return handed.map { it.samples }
  }

  /** The level of what is playing now. */
  val level: Float get() = if (playing) handed.firstOrNull()?.level ?: 0f else 0f

  private fun startPlaying(): List<ShortArray> {
    playing = true
    val chunks = ArrayList(waiting)
    chunks.forEach { handed.addLast(Handed(it, 0, VoicePcm.level(it))) }
    waiting.clear()
    waitingSamples = 0
    return chunks
  }
}

/** A failure the voice module reports to JavaScript: a stable code and an actionable message. */
internal class VoiceFault(val code: String, override val message: String) : Exception(message)

/** What the platform tells a session about the app and the audio system. */
internal sealed class VoiceLifecycle {
  /** The app left the screen: lock, app switch, the home screen. */
  object Background : VoiceLifecycle()

  /** A call or another app took audio focus. */
  object InterruptionBegan : VoiceLifecycle()

  /** Focus came back. Ignored: voice never resumes on its own. */
  object InterruptionEnded : VoiceLifecycle()

  /** Another app or a call took the microphone away while the session kept it. */
  object MicSilenced : VoiceLifecycle()

  /** The headphones or headset in use went away. */
  object RouteLost : VoiceLifecycle()

  override fun toString(): String = javaClass.simpleName
}

/** The audio side of a session: the platform's capture and playback. */
internal interface VoiceAudio {
  /** Takes the audio and starts it, with capture on or off; throws VoiceFault mic_denied, mic_missing or mic_busy. */
  fun start(capture: Boolean)

  /** Turns capture on or off. True when the output was rebuilt, so unplayed speech must be handed to it again. */
  fun setCapture(on: Boolean): Boolean

  fun play(samples: ShortArray, generation: Int)

  fun flushPlayback()

  fun setGain(gain: Float)

  /** Stops capture and playback and gives the audio back to other apps. Idempotent. */
  fun stop()
}

/** The socket side of a session. */
internal interface VoiceLink {
  /** False once the socket is ending. */
  fun sendText(text: String): Boolean

  fun sendBinary(bytes: ByteArray): Boolean

  fun close()

  fun cancel()
}

/** Where a session's events go, and how it waits. */
internal interface VoiceHost {
  fun emit(name: String, body: Map<String, Any?>)

  /** Runs `work` on the session's thread after `delayMs`. */
  fun schedule(delayMs: Long, work: () -> Unit)

  /** The open promise: null resolves it, a fault rejects it. Called once. */
  fun settleOpen(fault: VoiceFault?)

  /** The session is over; nothing it owns should keep running. */
  fun ended()
}

/**
 * One voice session's rules, independent of the platform: what reaches the PC, what plays, and how it ends.
 * Every method runs on the session's own single thread.
 */
internal class VoiceController(
  val id: String,
  private val purpose: String,
  private val language: String,
  volume: Float,
  muted: Boolean,
  private val audio: VoiceAudio,
  private val host: VoiceHost,
) {
  enum class Phase { OPENING, OPEN, ENDED }

  var phase = Phase.OPENING
    private set
  var muted = muted
    private set
  var gain = volume.coerceIn(0f, 1f)
    private set
  var link: VoiceLink? = null
  val speech = VoiceSpeechQueue()
  private var volume = volume.coerceIn(0f, 1f)
  private val framer = VoiceFramer()
  private var ready = false
  private var playbackOn = false
  private var ducked = false
  private var focusDucked = false

  /** The PC said the session is over (an error other than tts_failed, or closed): no more mic frames go up. */
  private var serverDone = false
  private var micLevel = 0f
  private var lastLevel = Pair(0f, 0f)
  private var ticks = 0
  private var rampToken = 0

  private val speaks get() = purpose == "voice"

  /** Starts the audio; on a fault nothing is left running and the open is rejected. */
  fun start(): Boolean = try {
    audio.start(capture = !muted)
    audio.setGain(gain)
    true
  } catch (e: VoiceFault) {
    audio.stop()
    phase = Phase.ENDED
    host.settleOpen(e)
    host.ended()
    false
  }

  fun socketOpened() {
    if (phase != Phase.OPENING) return
    phase = Phase.OPEN
    link?.sendText(voiceJson("type" to "start", "purpose" to purpose, "language" to language))
    host.settleOpen(null)
  }

  fun socketText(text: String) {
    if (phase != Phase.OPEN) return
    val message = try {
      JSONObject(text)
    } catch (e: JSONException) {
      null
    }
    when (message?.optString("type")) {
      "ready" -> ready = true
      "flush", "barge_in" -> flushSpeech()
      "duck" -> {
        ducked = message.optBoolean("on")
        applyGain()
      }
      "speaking_done" -> hand(speech.end())
      "error" -> if (message.optString("code") != "tts_failed") {
        serverDone = true
        flushSpeech()
      }
      "closed" -> serverDone = true
    }
    host.emit(
      "onVoiceEvent",
      mapOf("id" to id, "json" to text, "pushed" to speech.pushed.toDouble(), "played" to speech.played.toDouble()),
    )
  }

  fun socketBinary(bytes: ByteArray) {
    if (phase != Phase.OPEN || !speaks || serverDone) return
    val pushed = speech.push(VoicePcm.samples(bytes))
    if (pushed.overflow) {
      fail(
        VoiceFault(
          "session_lost",
          "GAIA's speech arrived faster than this phone could play it, so the voice session was stopped.",
        ),
      )
      return
    }
    if (pushed.becameActive) {
      setPlayback(true)
      emitPlayback("playing")
    }
    hand(pushed.hand)
  }

  /** The socket ended. `fault` is null for a clean close the PC or this phone asked for. */
  fun socketEnded(code: Int, reason: String, status: Int?, fault: VoiceFault?) {
    if (phase == Phase.ENDED) return
    val opening = phase == Phase.OPENING
    teardown(cancelSocket = false)
    if (opening) {
      host.settleOpen(fault ?: VoiceFault("network", "The PC closed the voice connection before it opened."))
    } else {
      val body = mutableMapOf<String, Any?>("id" to id, "code" to code, "reason" to reason)
      if (status != null) body["status"] = status
      if (fault != null) {
        body["error"] = fault.code
        body["message"] = fault.message
      }
      host.emit("onClosed", body)
    }
    host.ended()
  }

  fun micSamples(samples: ShortArray) {
    if (phase != Phase.OPEN || !ready || muted || serverDone) return
    for (frame in framer.push(samples)) {
      micLevel = VoicePcm.level(frame)
      if (link?.sendBinary(VoicePcm.bytes(frame)) != true) return
    }
  }

  fun audioPlayed(count: Int, generation: Int) {
    if (phase != Phase.OPEN || !speech.didPlay(count, generation)) return
    setPlayback(false)
    emitPlayback("idle", flushed = false)
  }

  /** Mute stops capture, so the system's mic indicator goes off; playback continues. */
  fun setMuted(on: Boolean) {
    if (phase == Phase.ENDED || on == muted) return
    muted = on
    framer.reset()
    micLevel = 0f
    try {
      if (audio.setCapture(!on)) hand(speech.rehand())
    } catch (e: VoiceFault) {
      pause("interruption", e)
    }
  }

  fun setVolume(value: Float) {
    if (phase == Phase.ENDED) return
    volume = value.coerceIn(0f, 1f)
    applyGain()
  }

  /** Local barge-in: silence GAIA here first, then tell the PC. */
  fun interrupt() {
    if (phase != Phase.OPEN) return
    flushSpeech()
    link?.sendText(voiceJson("type" to "interrupt"))
  }

  /** A JSON message from JavaScript; start, stop and playback are this module's own. */
  fun send(text: String) {
    if (phase != Phase.OPEN || serverDone) return
    link?.sendText(text)
  }

  fun lifecycle(event: VoiceLifecycle) {
    if (phase == Phase.ENDED) return
    when (event) {
      VoiceLifecycle.Background -> pause("background")
      VoiceLifecycle.InterruptionBegan, VoiceLifecycle.MicSilenced -> pause("interruption")
      VoiceLifecycle.InterruptionEnded -> Unit
      VoiceLifecycle.RouteLost -> pause("route")
    }
  }

  /** The other app only wants a moment of quiet (a notification sound): lower GAIA and keep listening. */
  fun focusDuck(on: Boolean) {
    if (phase == Phase.ENDED) return
    focusDucked = on
    applyGain()
  }

  /** Capture or playback broke mid-session; the session ends with the fault. */
  fun audioFailed(fault: VoiceFault) = fail(fault)

  /** JavaScript's close: no event follows. Idempotent. */
  fun close() {
    if (phase == Phase.ENDED) return
    val opening = phase == Phase.OPENING
    teardown(cancelSocket = false)
    if (opening) host.settleOpen(VoiceFault("aborted", "Voice was closed before it connected."))
    host.ended()
  }

  /** Every VOICE_TICK_MS while the session runs: levels and playback progress. */
  fun tick() {
    if (phase != Phase.OPEN) return
    val level = Pair(if (muted) 0f else micLevel, speech.level)
    if (level != lastLevel) {
      lastLevel = level
      host.emit("onLevel", mapOf("id" to id, "mic" to level.first.toDouble(), "speech" to level.second.toDouble()))
    }
    ticks += 1
    if (speech.active && ticks % 2 == 0) emitPlayback("playing")
  }

  /** Stops audio and the socket and emits onPaused. Voice never resumes by itself; a new session does. */
  private fun pause(reason: String, fault: VoiceFault? = null) {
    if (phase == Phase.ENDED) return
    val opening = phase == Phase.OPENING
    teardown(cancelSocket = false)
    val body = mutableMapOf<String, Any?>("id" to id, "reason" to reason)
    if (fault != null) {
      body["error"] = fault.code
      body["message"] = fault.message
    }
    host.emit("onPaused", body)
    if (opening) host.settleOpen(VoiceFault("paused", "Voice paused before it connected ($reason)."))
    host.ended()
  }

  /** Ends the session from this side for a reason JavaScript must show. */
  private fun fail(fault: VoiceFault) {
    if (phase == Phase.ENDED) return
    val opening = phase == Phase.OPENING
    teardown(cancelSocket = true)
    if (opening) {
      host.settleOpen(fault)
    } else {
      host.emit(
        "onClosed",
        mapOf("id" to id, "code" to 1006, "reason" to "", "error" to fault.code, "message" to fault.message),
      )
    }
    host.ended()
  }

  private fun teardown(cancelSocket: Boolean) {
    phase = Phase.ENDED
    audio.stop()
    speech.flush()
    framer.reset()
    val link = link ?: return
    link.sendText(voiceJson("type" to "stop"))
    if (cancelSocket) {
      link.cancel()
    } else {
      link.close()
      host.schedule(VOICE_CLOSE_GRACE_MS) { link.cancel() }
    }
  }

  private fun flushSpeech() {
    val was = speech.flush()
    audio.flushPlayback()
    if (ducked) {
      ducked = false
      applyGain()
    }
    if (!was) return
    setPlayback(false)
    emitPlayback("idle", flushed = true)
  }

  private fun hand(chunks: List<ShortArray>) {
    for (chunk in chunks) audio.play(chunk, speech.generation)
  }

  private fun setPlayback(on: Boolean) {
    if (playbackOn == on) return
    playbackOn = on
    link?.sendText(voiceJson("type" to "playback", "on" to on))
  }

  private fun emitPlayback(state: String, flushed: Boolean? = null) {
    val body = mutableMapOf<String, Any?>(
      "id" to id,
      "state" to state,
      "played" to speech.played.toDouble(),
      "pushed" to speech.pushed.toDouble(),
    )
    if (flushed != null) body["flushed"] = flushed
    host.emit("onPlayback", body)
  }

  /** Moves the gain to volume × duck over about 30 ms, so a duck doesn't click. */
  private fun applyGain() {
    val target = volume * (if (ducked || focusDucked) VOICE_DUCK_FACTOR else 1f)
    val from = gain
    rampToken += 1
    val token = rampToken
    for (step in 1..3) {
      val value = from + (target - from) * step / 3f
      host.schedule(step * 10L) {
        if (rampToken == token && phase != Phase.ENDED) {
          gain = value
          audio.setGain(value)
        }
      }
    }
  }
}

/** A flat JSON object of strings and booleans. */
internal fun voiceJson(vararg pairs: Pair<String, Any>): String {
  val out = JSONObject()
  for ((key, value) in pairs) out.put(key, value)
  return out.toString()
}

/** The type of a JSON message JavaScript may send; throws a VoiceFault saying why it may not. */
internal fun voiceClientMessageType(text: String): String {
  val type = try {
    JSONObject(text).optString("type")
  } catch (e: JSONException) {
    ""
  }
  if (type.isEmpty()) throw VoiceFault("bad_request", "A voice message must be a JSON object with a type.")
  if (type in setOf("start", "stop", "playback")) {
    throw VoiceFault("bad_request", "The voice module sends $type itself; JavaScript may not.")
  }
  return type
}
