package dev.patheticgeek.aileash.hostlink

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.EOFException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

/**
 * One attempt at a connection, carrying the messages of
 * `@ai-leash/core/remote` as JSON text. It never reconnects: `Link` makes a
 * new one.
 */
internal interface Transport {
  fun send(text: String): Boolean

  fun close()

  /**
   * Called from any thread. One of `onClosed` and `onWrongCertificate` comes
   * once, also when it never opened.
   */
  interface Listener {
    /**
     * @param hostId which computer it says it is (`Computer.hostId`)
     * @param certificate the one it showed (`Computer.certificate`); null when
     * the connection isn't encrypted
     */
    fun onOpen(hostId: String?, certificate: String?)

    fun onMessage(text: String)

    /** It isn't the computer this phone knows: nothing was said to it. */
    fun onWrongCertificate()

    fun onClosed(reason: String)
  }
}

/**
 * A WebSocket to the desktop app, encrypted. Only to a computer without a
 * certificate known (`pin`) that can't do that, because its app is too old, is
 * it a plain one.
 */
internal class SocketTransport(
  private val address: String,
  private val pin: String?,
  private val listener: Transport.Listener,
) : Transport {
  private var isOpen = false
  private var isClosed = false
  private var socket: WebSocket

  init {
    // A failure can come before this is through.
    synchronized(this) { socket = openEncrypted() }
  }

  private fun openEncrypted(): WebSocket {
    val certificate = CertificatePin(pin)
    val encrypting = client.newBuilder()
      .sslSocketFactory(certificate.socketFactory(), certificate)
      // The certificate says which computer it is, not the address.
      .hostnameVerifier { _, _ -> true }
      .build()
    return encrypting.newWebSocket(request("wss"), object : Events() {
      override fun onOpen(webSocket: WebSocket, response: Response) =
        opened(response, certificate.seen)

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = when {
        certificate.isWrong -> listener.onWrongCertificate()
        pin == null && certificate.seen == null && isRefusal(t) -> openPlain()
        else -> super.onFailure(webSocket, t, response)
      }
    })
  }

  private fun openPlain() = synchronized(this) {
    if (!isClosed) socket = plain()
  }

  private fun plain(): WebSocket = client.newWebSocket(
    request("ws"),
    object : Events() {
      private var couldEncrypt = false

      override fun onOpen(webSocket: WebSocket, response: Response) {
        couldEncrypt = response.header(TLS_HEADER) != null
        // Something came between. It mustn't hear the token.
        if (couldEncrypt) webSocket.cancel() else opened(response, null)
      }

      override fun onMessage(webSocket: WebSocket, text: String) {
        if (!couldEncrypt) super.onMessage(webSocket, text)
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
        if (couldEncrypt) listener.onClosed("The connection couldn't be encrypted")
        else super.onFailure(webSocket, t, response)
    },
  )

  private fun request(scheme: String) = Request.Builder().url("$scheme://$address/remote").build()

  private fun opened(response: Response, certificate: String?) {
    synchronized(this) { isOpen = true }
    listener.onOpen(response.header(HOST_ID_HEADER), certificate)
  }

  private open inner class Events : WebSocketListener() {
    override fun onMessage(webSocket: WebSocket, text: String) = listener.onMessage(text)

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      webSocket.close(code, null)
    }

    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) =
      listener.onClosed(reason.ifEmpty { "The computer closed the connection" })

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
      listener.onClosed(t.localizedMessage ?: t.javaClass.simpleName)
  }

  override fun send(text: String) = synchronized(this) { socket }.send(text)

  override fun close() {
    synchronized(this) {
      isClosed = true
      // One still connecting would go on with that first.
      if (isOpen) socket.close(NORMAL_CLOSURE, null) else socket.cancel()
    }
  }

  private companion object {
    const val NORMAL_CLOSURE = 1000

    /** Both as in the desktop's `crates/protocol/src/remote.rs`. */
    const val HOST_ID_HEADER = "x-ai-leash-id"
    const val TLS_HEADER = "x-ai-leash-tls"

    /** Something answers there, but hung up on being asked to encrypt. */
    fun isRefusal(t: Throwable) = t is SSLException || t is EOFException ||
      (t is SocketException && t !is ConnectException && t !is NoRouteToHostException)

    // Pings find a connection that died without saying so (out of Wi-Fi
    // range, the laptop asleep).
    val client: OkHttpClient = OkHttpClient.Builder()
      .connectTimeout(Backoff.CONNECT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
      .readTimeout(0, TimeUnit.MILLISECONDS)
      .pingInterval(20, TimeUnit.SECONDS)
      .build()
  }
}
