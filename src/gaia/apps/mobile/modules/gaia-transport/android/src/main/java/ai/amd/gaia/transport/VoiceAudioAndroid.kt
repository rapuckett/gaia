// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.transport

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Process
import android.util.Log
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

private const val LOG_TAG = "GaiaVoice"

/** Callbacks from the audio system to a session; each may arrive on any thread, so the session hops to its own. */
internal class VoiceAudioCallbacks(
  val onMic: (ShortArray) -> Unit,
  val onPlayed: (Int, Int) -> Unit,
  val onLifecycle: (VoiceLifecycle) -> Unit,
  val onFocusDuck: (Boolean) -> Unit,
  val onFault: (VoiceFault) -> Unit,
)

/**
 * Capture with AudioRecord on VOICE_COMMUNICATION (the platform's echo canceller, plus AEC and noise suppression
 * where the phone has them) and playback with AudioTrack as voice communication, in MODE_IN_COMMUNICATION on the
 * loudspeaker or the headset. Muting releases the AudioRecord, so the system's mic indicator goes out.
 */
internal class AndroidVoiceAudio(
  private val context: Context,
  private val speaks: Boolean,
  private val callbacks: VoiceAudioCallbacks,
) : VoiceAudio {
  private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val attributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
    .build()
  private val lock = Any()
  private var started = false
  private var stopped = false
  private var previousMode = AudioManager.MODE_NORMAL
  private var previousSpeaker = false
  private var focusRequest: AudioFocusRequest? = null
  private var routeDevice: AudioDeviceInfo? = null

  private var record: AudioRecord? = null
  private var recordThread: Thread? = null
  private val effects = ArrayList<AudioEffect>()
  private var recordingCallback: AudioManager.AudioRecordingCallback? = null

  private var track: AudioTrack? = null
  private var writer: Thread? = null
  private val chunks = LinkedBlockingQueue<Chunk>()
  private var epoch = 0
  private var lastHead = 0L
  private var lastGeneration = 0

  private class Chunk(val samples: ShortArray, val epoch: Int)

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    when (change) {
      AudioManager.AUDIOFOCUS_LOSS, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT ->
        callbacks.onLifecycle(VoiceLifecycle.InterruptionBegan)
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> callbacks.onFocusDuck(true)
      AudioManager.AUDIOFOCUS_GAIN -> callbacks.onFocusDuck(false)
    }
  }

  private val devices = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
      synchronized(lock) { if (started && !stopped) pickRoute() }
    }

    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
      val inUse = synchronized(lock) { routeDevice }
      if (inUse != null && isHeadset(inUse) && removedDevices.any { it.id == inUse.id }) {
        callbacks.onLifecycle(VoiceLifecycle.RouteLost)
      }
    }
  }

  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) callbacks.onLifecycle(VoiceLifecycle.RouteLost)
    }
  }

  override fun start(capture: Boolean) {
    synchronized(lock) {
      if (capture) checkMic()
      started = true
      previousMode = audioManager.mode
      @Suppress("DEPRECATION")
      previousSpeaker = audioManager.isSpeakerphoneOn
      requestFocus()
      audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
      pickRoute()
      audioManager.registerAudioDeviceCallback(devices, null)
      val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        context.registerReceiver(noisy, filter)
      }
      if (speaks) openTrack()
      if (capture) openRecord()
    }
  }

  override fun setCapture(on: Boolean): Boolean {
    synchronized(lock) {
      if (on) {
        if (record == null) {
          checkMic()
          openRecord()
        }
      } else {
        closeRecord()
      }
    }
    return false
  }

  override fun play(samples: ShortArray, generation: Int) {
    if (track == null || samples.isEmpty()) return
    val current = synchronized(lock) {
      lastGeneration = generation
      epoch
    }
    chunks.put(Chunk(samples, current))
  }

  override fun flushPlayback() {
    synchronized(lock) {
      val track = track ?: return
      epoch += 1
      chunks.clear()
      track.pause()
      track.flush()
      track.play()
      lastHead = track.playbackHeadPosition.toLong() and 0xFFFFFFFFL
    }
  }

  override fun setGain(gain: Float) {
    synchronized(lock) { track?.setVolume(gain) }
  }

  /** Reports what the track has played since the last call; the session's ticker calls it. */
  fun pollPlayed() {
    val (delta, generation) = synchronized(lock) {
      val track = track ?: return
      val head = track.playbackHeadPosition.toLong() and 0xFFFFFFFFL
      // The head is an unsigned 32-bit frame count that wraps.
      val delta = (head - lastHead) and 0xFFFFFFFFL
      lastHead = head
      Pair(delta.toInt(), lastGeneration)
    }
    if (delta > 0) callbacks.onPlayed(delta, generation)
  }

  override fun stop() {
    val threads = synchronized(lock) {
      if (!started || stopped) return
      stopped = true
      closeRecord()
      val writer = writer
      this.writer = null
      epoch += 1
      chunks.clear()
      track?.let {
        it.pause()
        it.flush()
        it.release()
      }
      track = null
      audioManager.unregisterAudioDeviceCallback(devices)
      try {
        context.unregisterReceiver(noisy)
      } catch (e: IllegalArgumentException) {
        Log.w(LOG_TAG, "The headphone receiver was already gone: ${e.message}")
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        audioManager.clearCommunicationDevice()
      } else {
        @Suppress("DEPRECATION")
        audioManager.isSpeakerphoneOn = previousSpeaker
      }
      routeDevice = null
      audioManager.mode = previousMode
      abandonFocus()
      listOfNotNull(writer)
    }
    threads.forEach { it.interrupt() }
  }

  // ── Private ─────────────────────────────────────────────────────────────

  private fun checkMic() {
    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE)) {
      throw VoiceFault("mic_missing", "This phone has no microphone GAIA can use.")
    }
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      throw VoiceFault("mic_denied", "GAIA isn't allowed to record audio. Turn on Microphone for GAIA in Settings › Apps › GAIA › Permissions.")
    }
  }

  private fun requestFocus() {
    val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(attributes)
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener(focusListener)
        .build()
      focusRequest = request
      audioManager.requestAudioFocus(request)
    } else {
      @Suppress("DEPRECATION")
      audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN)
    }
    if (granted != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
      throw VoiceFault("mic_busy", "The phone's audio is in use by a call or another app. End it and try again.")
    }
  }

  private fun abandonFocus() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
      focusRequest = null
    } else {
      @Suppress("DEPRECATION")
      audioManager.abandonAudioFocus(focusListener)
    }
  }

  /** A headset if one is connected, else the loudspeaker: MODE_IN_COMMUNICATION would pick the earpiece. */
  private fun pickRoute() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val available = audioManager.availableCommunicationDevices
      val pick = HEADSET_ORDER.firstNotNullOfOrNull { type -> available.firstOrNull { it.type == type } }
        ?: available.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
      if (pick != null && pick.id != routeDevice?.id) {
        if (!audioManager.setCommunicationDevice(pick)) Log.w(LOG_TAG, "Couldn't route voice to ${pick.productName}")
        routeDevice = pick
      }
    } else {
      val headset = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull(::isHeadset)
      @Suppress("DEPRECATION")
      audioManager.isSpeakerphoneOn = headset == null
      routeDevice = headset
    }
  }

  private fun isHeadset(device: AudioDeviceInfo) = device.type in HEADSET_ORDER

  @SuppressLint("MissingPermission") // checkMic checked RECORD_AUDIO
  private fun openRecord() {
    val minBytes = AudioRecord.getMinBufferSize(VOICE_MIC_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minBytes <= 0) throw VoiceFault("mic_missing", "This phone's microphone doesn't record 16 kHz mono.")
    val record = AudioRecord(
      MediaRecorder.AudioSource.VOICE_COMMUNICATION,
      VOICE_MIC_RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      maxOf(minBytes, VOICE_MIC_FRAME_SAMPLES * 2 * 4),
    )
    if (record.state != AudioRecord.STATE_INITIALIZED) {
      record.release()
      throw VoiceFault("mic_busy", "The microphone couldn't be opened; another app may be using it.")
    }
    attachEffects(record.audioSessionId)
    record.startRecording()
    if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
      releaseEffects()
      record.release()
      throw VoiceFault("mic_busy", "The microphone is in use by a call or another app. End it and try again.")
    }
    this.record = record
    watchSilencing(record.audioSessionId)
    recordThread = Thread({ readMic(record) }, "GaiaVoiceMic").apply {
      isDaemon = true
      start()
    }
  }

  private fun readMic(record: AudioRecord) {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
    val buffer = ShortArray(VOICE_MIC_FRAME_SAMPLES)
    while (true) {
      val count = record.read(buffer, 0, buffer.size)
      if (synchronized(lock) { this.record !== record }) return
      if (count < 0) {
        callbacks.onFault(VoiceFault("mic_busy", "The microphone stopped recording (AudioRecord error $count)."))
        return
      }
      if (count > 0) callbacks.onMic(buffer.copyOf(count))
    }
  }

  private fun closeRecord() {
    val record = record ?: return
    this.record = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      recordingCallback?.let { audioManager.unregisterAudioRecordingCallback(it) }
    }
    recordingCallback = null
    record.stop()
    releaseEffects()
    record.release()
    recordThread = null
  }

  private fun attachEffects(session: Int) {
    if (AcousticEchoCanceler.isAvailable()) {
      AcousticEchoCanceler.create(session)?.also { it.enabled = true; effects.add(it) }
    } else {
      Log.w(LOG_TAG, "No acoustic echo canceler on this phone; GAIA may hear itself on the speaker")
    }
    if (NoiseSuppressor.isAvailable()) {
      NoiseSuppressor.create(session)?.also { it.enabled = true; effects.add(it) }
    } else {
      Log.w(LOG_TAG, "No noise suppressor on this phone")
    }
    if (AutomaticGainControl.isAvailable()) {
      AutomaticGainControl.create(session)?.also { it.enabled = true; effects.add(it) }
    }
  }

  private fun releaseEffects() {
    effects.forEach { it.release() }
    effects.clear()
  }

  /** A call or another app silencing this recording pauses voice, as a lost focus does. */
  private fun watchSilencing(session: Int) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    val callback = object : AudioManager.AudioRecordingCallback() {
      override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {
        if (configs.any { it.clientAudioSessionId == session && it.isClientSilenced }) {
          callbacks.onLifecycle(VoiceLifecycle.MicSilenced)
        }
      }
    }
    audioManager.registerAudioRecordingCallback(callback, null)
    recordingCallback = callback
  }

  private fun openTrack() {
    val minBytes = AudioTrack.getMinBufferSize(VOICE_SPEECH_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minBytes <= 0) throw VoiceFault("mic_busy", "This phone can't play 24 kHz speech.")
    val track = AudioTrack.Builder()
      .setAudioAttributes(attributes)
      .setAudioFormat(
        AudioFormat.Builder()
          .setSampleRate(VOICE_SPEECH_RATE)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .build(),
      )
      .setTransferMode(AudioTrack.MODE_STREAM)
      .setBufferSizeInBytes(maxOf(minBytes * 2, VOICE_SPEECH_RATE / 5 * 2))
      .build()
    if (track.state != AudioTrack.STATE_INITIALIZED) {
      track.release()
      throw VoiceFault("mic_busy", "The phone's speaker couldn't be opened for GAIA's voice.")
    }
    track.play()
    this.track = track
    lastHead = track.playbackHeadPosition.toLong() and 0xFFFFFFFFL
    writer = Thread({ writeSpeech(track) }, "GaiaVoiceSpeech").apply {
      isDaemon = true
      start()
    }
  }

  private fun writeSpeech(track: AudioTrack) {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
    try {
      while (true) {
        val chunk = chunks.poll(250, TimeUnit.MILLISECONDS) ?: if (synchronized(lock) { stopped }) return else continue
        var offset = 0
        while (offset < chunk.samples.size) {
          val written = synchronized(lock) {
            if (stopped || chunk.epoch != epoch) return@synchronized -1
            track.write(chunk.samples, offset, chunk.samples.size - offset, AudioTrack.WRITE_NON_BLOCKING)
          }
          if (written == -1) break
          if (written < 0) {
            callbacks.onFault(VoiceFault("session_lost", "GAIA's voice stopped playing (AudioTrack error $written)."))
            return
          }
          offset += written
          if (offset < chunk.samples.size) Thread.sleep(10)
        }
      }
    } catch (e: InterruptedException) {
      // stop() interrupts the writer; the track is already released.
    }
  }

  companion object {
    // Newer types are plain ints that an older phone never reports.
    @SuppressLint("InlinedApi")
    private val HEADSET_ORDER = listOf(
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      AudioDeviceInfo.TYPE_BLE_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_USB_HEADSET,
    )
  }
}
