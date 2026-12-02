// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.transport

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class VoiceCoreTest {
  private class FakeAudio : VoiceAudio {
    val starts = ArrayList<Boolean>()
    var capture = false
    var running = false
    val captureChanges = ArrayList<Boolean>()
    val played = ArrayList<Pair<ShortArray, Int>>()
    var flushes = 0
    var lastGain = -1f
    var stops = 0
    var failStart: VoiceFault? = null

    override fun start(capture: Boolean) {
      failStart?.let { throw it }
      starts.add(capture)
      this.capture = capture
      running = true
    }

    override fun setCapture(on: Boolean): Boolean {
      captureChanges.add(on)
      capture = on
      return false
    }

    override fun play(samples: ShortArray, generation: Int) {
      played.add(samples to generation)
    }

    override fun flushPlayback() {
      flushes += 1
    }

    override fun setGain(gain: Float) {
      lastGain = gain
    }

    override fun stop() {
      stops += 1
      running = false
      capture = false
    }
  }

  private class FakeLink : VoiceLink {
    val texts = ArrayList<String>()
    val binaries = ArrayList<ByteArray>()
    var closes = 0
    var cancels = 0

    override fun sendText(text: String): Boolean {
      texts.add(text)
      return true
    }

    override fun sendBinary(bytes: ByteArray): Boolean {
      binaries.add(bytes)
      return true
    }

    override fun close() {
      closes += 1
    }

    override fun cancel() {
      cancels += 1
    }

    fun types() = texts.map { JSONObject(it).optString("type") }

    fun last(): JSONObject = JSONObject(texts.last())
  }

  private class FakeHost : VoiceHost {
    val events = ArrayList<Pair<String, Map<String, Any?>>>()
    val scheduled = ArrayList<Pair<Long, () -> Unit>>()
    val settled = ArrayList<VoiceFault?>()
    var endedCount = 0

    override fun emit(name: String, body: Map<String, Any?>) {
      events.add(name to body)
    }

    override fun schedule(delayMs: Long, work: () -> Unit) {
      scheduled.add(delayMs to work)
    }

    override fun settleOpen(fault: VoiceFault?) {
      settled.add(fault)
    }

    override fun ended() {
      endedCount += 1
    }

    fun runScheduled(upToMs: Long) {
      val due = scheduled.filter { it.first <= upToMs }
      scheduled.removeAll(due.toSet())
      due.forEach { it.second() }
    }

    fun named(name: String) = events.filter { it.first == name }.map { it.second }
  }

  private class Session(val controller: VoiceController, val audio: FakeAudio, val link: FakeLink, val host: FakeHost)

  private fun open(purpose: String = "voice", muted: Boolean = false, volume: Float = 1f): Session {
    val audio = FakeAudio()
    val host = FakeHost()
    val link = FakeLink()
    val controller = VoiceController("v1", purpose, "en", volume, muted, audio, host)
    controller.start()
    controller.link = link
    controller.socketOpened()
    return Session(controller, audio, link, host)
  }

  private fun tone(count: Int, value: Short = 1000) = ShortArray(count) { value }

  private fun pcm(samples: ShortArray) = VoicePcm.bytes(samples)

  @Test
  fun pcmIsLittleEndianAndLevelIsZeroToOne() {
    assertArrayEquals(byteArrayOf(0x01, 0x00, 0xFE.toByte(), 0xFF.toByte()), VoicePcm.bytes(shortArrayOf(1, -2)))
    assertArrayEquals(shortArrayOf(1, -2), VoicePcm.samples(byteArrayOf(0x01, 0x00, 0xFE.toByte(), 0xFF.toByte(), 0x07)))
    assertEquals(0f, VoicePcm.level(tone(100, 0)))
    assertEquals(1f, VoicePcm.level(tone(100, 32767)))
  }

  @Test
  fun theFramerCutsExactHundredMillisecondFrames() {
    val framer = VoiceFramer()
    assertTrue(framer.push(tone(1000)).isEmpty())
    val frames = framer.push(tone(2500))
    assertEquals(2, frames.size)
    assertTrue(frames.all { it.size == 1600 })
    assertEquals(3200, VoicePcm.bytes(frames[0]).size)
    framer.reset()
    assertTrue("a reset drops the remainder", framer.push(tone(1500)).isEmpty())
  }

  @Test
  fun speechWaitsForTheJitterTargetThenPlaysInOrder() {
    val q = VoiceSpeechQueue()
    val first = q.push(tone(2400, 1))
    assertTrue(first.hand.isEmpty() && first.becameActive && !q.playing)
    val second = q.push(tone(2400, 2))
    assertEquals(listOf<Short>(1, 2), second.hand.map { it[0] })
    assertEquals(listOf<Short>(3), q.push(tone(100, 3)).hand.map { it[0] })
    assertFalse(q.didPlay(4000, q.generation))
    assertEquals(4000L, q.played)
    assertEquals(4900L, q.pushed)
    assertTrue("all played drains", q.didPlay(900, q.generation))
    assertFalse(q.active || q.playing)
  }

  @Test
  fun anUnderrunRebuffersAndSpeakingDonePlaysTheRest() {
    val q = VoiceSpeechQueue()
    q.push(tone(3000))
    assertTrue(q.didPlay(3000, q.generation))
    assertTrue("after an underrun the jitter buffer fills again", q.push(tone(100)).hand.isEmpty())
    assertEquals(1, q.end().size)
    assertTrue(q.playing)
  }

  @Test
  fun flushDropsEverythingAndIgnoresLateReports() {
    val q = VoiceSpeechQueue()
    q.push(tone(4000))
    val generation = q.generation
    assertTrue(q.flush())
    assertEquals(q.played, q.pushed)
    assertEquals(generation + 1, q.generation)
    assertFalse(q.didPlay(100, generation))
    assertFalse("flushing nothing reports nothing", q.flush())
  }

  @Test
  fun aRebuiltOutputGetsWhatWasNotPlayed() {
    val q = VoiceSpeechQueue()
    q.push(tone(3000, 5))
    q.didPlay(1000, q.generation)
    val again = q.rehand()
    assertEquals(1, again.size)
    assertEquals(2000, again[0].size)
    assertTrue(q.didPlay(2000, q.generation))
  }

  @Test
  fun speechPastTheCapOverflows() {
    val q = VoiceSpeechQueue(capSamples = 5000)
    assertFalse(q.push(tone(4000)).overflow)
    assertTrue(q.push(tone(2000)).overflow)
  }

  @Test
  fun openSendsStartAndMicFramesWaitForReady() {
    val s = open()
    assertEquals(listOf(true), s.audio.starts)
    assertEquals(listOf<VoiceFault?>(null), s.host.settled)
    val start = JSONObject(s.link.texts.first())
    assertEquals("start", start.getString("type"))
    assertEquals("voice", start.getString("purpose"))
    assertEquals("en", start.getString("language"))
    s.controller.micSamples(tone(3200))
    assertTrue(s.link.binaries.isEmpty())
    s.controller.socketText("{\"type\":\"ready\",\"speech\":true}")
    s.controller.micSamples(tone(3300))
    assertEquals(2, s.link.binaries.size)
    assertTrue(s.link.binaries.all { it.size == 3200 })
    assertEquals("{\"type\":\"ready\",\"speech\":true}", s.host.named("onVoiceEvent").first()["json"])
  }

  @Test
  fun muteStopsCaptureAndNothingGoesUp() {
    val s = open()
    s.controller.socketText("{\"type\":\"ready\"}")
    s.controller.setMuted(true)
    assertEquals(listOf(false), s.audio.captureChanges)
    assertFalse(s.audio.capture)
    s.controller.micSamples(tone(3200))
    assertTrue(s.link.binaries.isEmpty())
    s.controller.setMuted(false)
    assertEquals(listOf(false, true), s.audio.captureChanges)
    s.controller.micSamples(tone(1600))
    assertEquals(1, s.link.binaries.size)
  }

  @Test
  fun speechSendsPlaybackOnAndFlushDuckAndInterruptActHere() {
    val s = open(volume = 0.8f)
    s.controller.socketText("{\"type\":\"ready\"}")
    s.controller.socketBinary(pcm(tone(4800)))
    assertEquals(1, s.link.types().count { it == "playback" })
    assertTrue(s.link.last().getBoolean("on"))
    assertEquals(4800, s.audio.played.single().first.size)
    assertEquals("playing", s.host.named("onPlayback").last()["state"])

    s.controller.socketText("{\"type\":\"duck\",\"on\":true}")
    s.host.runScheduled(1_000)
    assertEquals(0.2f, s.audio.lastGain, 0.0001f)
    s.controller.socketText("{\"type\":\"flush\"}")
    s.host.runScheduled(1_000)
    assertEquals(1, s.audio.flushes)
    assertEquals(0.8f, s.audio.lastGain, 0.0001f)
    assertFalse(s.link.last().getBoolean("on"))
    assertEquals(true, s.host.named("onPlayback").last()["flushed"])

    s.controller.socketBinary(pcm(tone(4800)))
    s.controller.interrupt()
    assertEquals(2, s.audio.flushes)
    assertEquals(listOf("playback", "interrupt"), s.link.types().takeLast(2))

    s.controller.socketBinary(pcm(tone(2400)))
    assertEquals(2, s.audio.played.size)
    s.controller.socketText("{\"type\":\"speaking_done\"}")
    assertEquals(3, s.audio.played.size)
    s.controller.audioPlayed(2400, s.controller.speech.generation)
    assertFalse(s.link.last().getBoolean("on"))
    assertEquals("idle", s.host.named("onPlayback").last()["state"])
  }

  @Test
  fun aFocusDuckLowersSpeechAndKeepsListening() {
    val s = open(volume = 1f)
    s.controller.focusDuck(true)
    s.host.runScheduled(1_000)
    assertEquals(0.25f, s.audio.lastGain, 0.0001f)
    assertTrue(s.host.named("onPaused").isEmpty())
    s.controller.focusDuck(false)
    s.host.runScheduled(1_000)
    assertEquals(1f, s.audio.lastGain, 0.0001f)
  }

  @Test
  fun anInterruptionPausesAndNeverResumes() {
    val s = open()
    s.controller.socketText("{\"type\":\"ready\"}")
    s.controller.lifecycle(VoiceLifecycle.InterruptionBegan)
    assertEquals(1, s.audio.stops)
    assertFalse(s.audio.running)
    assertEquals("stop", s.link.types().last())
    assertEquals(1, s.link.closes)
    assertEquals("interruption", s.host.named("onPaused").single()["reason"])
    assertEquals(1, s.host.endedCount)
    assertTrue(s.host.scheduled.any { it.first == VOICE_CLOSE_GRACE_MS })
    s.host.runScheduled(VOICE_CLOSE_GRACE_MS)
    assertEquals("a close that hangs is cancelled after 5 s", 1, s.link.cancels)
    s.controller.lifecycle(VoiceLifecycle.InterruptionEnded)
    s.controller.socketText("{\"type\":\"ready\"}")
    s.controller.micSamples(tone(1600))
    assertEquals(1, s.audio.starts.size)
    assertEquals(1, s.host.named("onPaused").size)
    assertEquals(1, s.host.named("onVoiceEvent").size)
    s.controller.socketEnded(1000, "", null, null)
    assertTrue(s.host.named("onClosed").isEmpty())
  }

  @Test
  fun backgroundRouteAndSilencingPauseWithTheirReason() {
    for ((event, reason) in listOf(
      VoiceLifecycle.Background to "background",
      VoiceLifecycle.RouteLost to "route",
      VoiceLifecycle.MicSilenced to "interruption",
    )) {
      val s = open()
      s.controller.lifecycle(event)
      assertEquals(1, s.audio.stops)
      assertEquals("$event", reason, s.host.named("onPaused").single()["reason"])
    }
  }

  @Test
  fun aBusyMicRejectsTheOpen() {
    val audio = FakeAudio().apply { failStart = VoiceFault("mic_busy", "in a call") }
    val host = FakeHost()
    val controller = VoiceController("v", "voice", "en", 1f, false, audio, host)
    assertFalse(controller.start())
    assertEquals("mic_busy", host.settled.single()?.code)
    assertEquals(1, audio.stops)
  }

  @Test
  fun aRefusedHandshakeRejectsTheOpen() {
    val audio = FakeAudio()
    val host = FakeHost()
    val controller = VoiceController("v", "voice", "en", 1f, false, audio, host)
    controller.start()
    controller.socketEnded(1006, "", 403, VoiceFault("refused", "403"))
    assertEquals("refused", host.settled.single()?.code)
    assertTrue(host.named("onClosed").isEmpty())
    assertEquals(1, audio.stops)
  }

  @Test
  fun aRevokeReachesJavaScriptAsItsCloseCode() {
    val s = open(muted = true)
    assertEquals(listOf(false), s.audio.starts)
    s.controller.socketEnded(1008, "device revoked", null, null)
    val closed = s.host.named("onClosed").single()
    assertEquals(1008, closed["code"])
    assertEquals("device revoked", closed["reason"])
    assertNull(closed["error"])
  }

  @Test
  fun dictationNeverPlaysAndStopsSendingAfterThePcsError() {
    val s = open(purpose = "dictation")
    s.controller.socketText("{\"type\":\"ready\",\"speech\":false}")
    s.controller.socketBinary(pcm(tone(4800)))
    assertFalse(s.link.types().contains("playback"))
    assertTrue(s.host.named("onPlayback").isEmpty())
    s.controller.socketText("{\"type\":\"error\",\"code\":\"asr_failed\",\"message\":\"x\"}")
    s.controller.micSamples(tone(3200))
    assertTrue(s.link.binaries.isEmpty())
  }

  @Test
  fun speechPastSixtySecondsEndsLoudly() {
    val s = open()
    s.controller.socketText("{\"type\":\"ready\"}")
    repeat(VOICE_SPEECH_CAP_SAMPLES / 4800 + 1) { s.controller.socketBinary(pcm(tone(4800))) }
    assertEquals("session_lost", s.host.named("onClosed").single()["error"])
    assertEquals(1, s.link.cancels)
  }

  @Test
  fun closeIsIdempotent() {
    val s = open()
    s.controller.close()
    s.controller.close()
    assertEquals(1, s.link.types().count { it == "stop" })
    assertEquals(1, s.link.closes)
  }

  @Test
  fun javascriptMayNotSendTheModulesOwnMessages() {
    assertEquals("speak", voiceClientMessageType("{\"type\":\"speak\",\"text\":\"hi\",\"kind\":\"spoken\"}"))
    for (message in listOf("{\"type\":\"start\"}", "{\"type\":\"stop\"}", "{\"type\":\"playback\",\"on\":true}", "nope")) {
      try {
        voiceClientMessageType(message)
        fail("$message was accepted")
      } catch (e: VoiceFault) {
        assertEquals("bad_request", e.code)
      }
    }
  }
}
