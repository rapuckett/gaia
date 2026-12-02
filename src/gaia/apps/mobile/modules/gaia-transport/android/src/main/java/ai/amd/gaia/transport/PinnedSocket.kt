// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.transport

import java.util.concurrent.TimeUnit
import okhttp3.EventListener
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

internal const val SOCKET_PING_SECONDS = 15L
internal const val SOCKET_MAX_QUEUED_BYTES = 1L shl 20

/**
 * How a socket ended. `code` and `reason` are the WebSocket close; `status` is the handshake's HTTP status when the
 * PC refused the upgrade; `error` is set for every end the app didn't ask for with a normal close.
 */
internal class SocketEnd(val code: Int, val reason: String, val status: Int?, val error: TransportException?)

/** Callbacks arrive on OkHttp's reader thread, one at a time; `onEnd` comes exactly once and nothing follows it. */
internal interface PinnedSocketListener {
  fun onOpen()
  fun onText(text: String)
  fun onBinary(bytes: ByteArray)
  fun onEnd(end: SocketEnd)
}

/**
 * Opens a WebSocket to the paired PC: `url` must be `wss://` on one of its saved origins, with no query or user info,
 * and the device token goes only in the upgrade's Authorization header.
 */
internal fun openPinnedSocket(
  vault: DeviceVault,
  pcId: String,
  url: String,
  listener: PinnedSocketListener,
): PinnedSocket {
  if (!url.startsWith("wss://", ignoreCase = true)) {
    throw transportError("origin_mismatch", "A voice connection goes to the paired PC's wss:// address only.")
  }
  // The saved origins are https, and OkHttp dials a WebSocket by its https URL.
  val authorized = authorize(vault, pcId, "https://" + url.substring("wss://".length), emptyMap())
  val target = authorized.url
  if (target.query != null || target.fragment != null || target.username.isNotEmpty() || target.password.isNotEmpty()) {
    throw transportError("origin_mismatch", "A voice address carries no query or user info, so the connection wasn't opened.")
  }
  return PinnedSocket(authorized.pin, listener).also { it.open(authorized.url, authorized.headers) }
}

/**
 * A WebSocket over TLS pinned to a PC's certificate, with the same pin check as PinnedRequest. No cookies, Origin,
 * redirects or retries; a ping every `pingSeconds` turns a dead link into a network end. Reconnecting is the caller's.
 */
internal class PinnedSocket(
  private val pin: ByteArray,
  private val listener: PinnedSocketListener,
  private val pingSeconds: Long = SOCKET_PING_SECONDS,
  private val maxQueuedBytes: Long = SOCKET_MAX_QUEUED_BYTES,
  private val setupSeconds: Long = SETUP_SECONDS,
) {
  private val lock = Any()
  private var socket: WebSocket? = null
  private var pinMismatch = false
  private var closing = false
  private var ended = false
  private var peerClose: SocketEnd? = null

  fun open(url: HttpUrl, headers: Headers) {
    // readTimeout bounds the TLS handshake and the upgrade; OkHttp lifts it once the socket is open.
    val client = pinnedClient(pin, setupSeconds, setupSeconds, EventListener.NONE) { synchronized(lock) { pinMismatch = true } }
      .newBuilder()
      .pingInterval(pingSeconds, TimeUnit.SECONDS)
      .build()
    val request = Request.Builder().url(url).headers(headers).build()
    val opened = client.newWebSocket(request, Events())
    val endedEarly = synchronized(lock) {
      socket = opened
      ended
    }
    if (endedEarly) opened.cancel()
  }

  /** False once the socket is ending; past `maxQueuedBytes` waiting to go out, the socket ends as session_lost. */
  fun sendText(text: String): Boolean = send(text.toByteArray(Charsets.UTF_8).size.toLong()) { it.send(text) }

  fun sendBinary(bytes: ByteArray): Boolean = send(bytes.size.toLong()) { it.send(bytes.toByteString()) }

  /** Starts the closing handshake; `onEnd` follows once the PC answers it, or OkHttp gives up waiting. Idempotent. */
  fun close(code: Int = 1000, reason: String = "") {
    val open = synchronized(lock) {
      if (ended || closing) return
      closing = true
      socket
    } ?: return
    open.close(code, reason)
  }

  /** Drops the connection at once, without a closing handshake; `onEnd` reports it as aborted. */
  fun cancel() {
    end(SocketEnd(1006, "", null, transportError("aborted", "The voice connection was closed on this phone.")))
  }

  private fun send(size: Long, write: (WebSocket) -> Boolean): Boolean {
    val open = synchronized(lock) { if (ended || closing) null else socket } ?: return false
    if (open.queueSize() + size > maxQueuedBytes) {
      end(
        SocketEnd(
          1006,
          "",
          null,
          transportError(
            "session_lost",
            "The connection to the PC is too slow to keep up, so the voice session was stopped. Check the Wi-Fi and try again.",
          ),
        ),
      )
      return false
    }
    return write(open)
  }

  private fun end(end: SocketEnd) {
    val open = synchronized(lock) {
      if (ended) return
      ended = true
      socket
    }
    open?.cancel()
    listener.onEnd(end)
  }

  private fun failure(t: Throwable, response: Response?): SocketEnd {
    val status = response?.code
    val error = synchronized(lock) {
      // The PC's own close (a 1008 revoke) stays the reason when the link drops before the close handshake ends.
      peerClose?.let { return it }
      when {
        pinMismatch -> transportError(
          "pin_mismatch",
          "The PC's certificate doesn't match the one this phone paired with. Pair the phone again from the PC.",
        )
        status == 401 || status == 403 -> transportError("refused", "The PC refused the voice connection (HTTP $status).")
        status != null -> transportError("network", "The PC answered the voice connection with HTTP $status instead of opening it.")
        else -> transportError("network", "Lost the connection to the PC: ${t.message ?: t.javaClass.simpleName}")
      }
    }
    return SocketEnd(1006, "", status, error)
  }

  private inner class Events : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      if (synchronized(lock) { !ended }) listener.onOpen()
    }

    override fun onMessage(webSocket: WebSocket, text: String) {
      if (synchronized(lock) { !ended }) listener.onText(text)
    }

    override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
      if (synchronized(lock) { !ended }) listener.onBinary(bytes.toByteArray())
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      synchronized(lock) { peerClose = SocketEnd(code, reason, null, null) }
      // Answer the PC's close (echoing its code where a peer may send it); the end is reported in onClosed.
      webSocket.close(if (code in 1000..1003 || code in 1007..1014 || code in 3000..4999) code else 1000, null)
    }

    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
      end(SocketEnd(code, reason, null, null))
    }

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
      end(failure(t, response))
    }
  }
}
