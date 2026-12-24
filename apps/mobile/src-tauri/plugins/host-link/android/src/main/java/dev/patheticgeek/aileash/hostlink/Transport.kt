package dev.patheticgeek.aileash.hostlink

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/**
 * One attempt at a connection, carrying the messages of
 * `@ai-leash/core/remote` as JSON text. It never reconnects: `Link` makes a
 * new one.
 */
internal interface Transport {
  fun send(text: String): Boolean

  fun close()

  /** Called from any thread. `onClosed` comes once, also when it never opened. */
  interface Listener {
    /** @param hostId which computer it says it is (`Computer.hostId`) */
    fun onOpen(hostId: String?)

    fun onMessage(text: String)

    fun onClosed(reason: String)
  }
}

/** A WebSocket to the desktop app. */
internal class SocketTransport(url: String, private val listener: Transport.Listener) : Transport {
  @Volatile
  private var isOpen = false

  private val socket: WebSocket = client.newWebSocket(
    Request.Builder().url(url).build(),
    object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        isOpen = true
        listener.onOpen(response.header(HOST_ID_HEADER))
      }

      override fun onMessage(webSocket: WebSocket, text: String) = listener.onMessage(text)

      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(code, null)
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) =
        listener.onClosed(reason.ifEmpty { "The computer closed the connection" })

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
        listener.onClosed(t.localizedMessage ?: t.javaClass.simpleName)
    },
  )

  override fun send(text: String) = socket.send(text)

  override fun close() {
    // One still connecting would go on with that first.
    if (isOpen) socket.close(NORMAL_CLOSURE, null) else socket.cancel()
  }

  private companion object {
    const val NORMAL_CLOSURE = 1000

    /** As in the desktop's `crates/protocol/src/remote.rs`. */
    const val HOST_ID_HEADER = "x-ai-leash-id"

    // Pings find a connection that died without saying so (out of Wi-Fi
    // range, the laptop asleep).
    val client: OkHttpClient = OkHttpClient.Builder()
      .connectTimeout(Backoff.CONNECT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
      .readTimeout(0, TimeUnit.MILLISECONDS)
      .pingInterval(20, TimeUnit.SECONDS)
      .build()
  }
}
