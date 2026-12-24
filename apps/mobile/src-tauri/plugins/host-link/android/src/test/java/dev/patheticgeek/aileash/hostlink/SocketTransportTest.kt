package dev.patheticgeek.aileash.hostlink

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import kotlin.concurrent.thread

class SocketTransportTest {
  private val computers = mutableListOf<FakeComputer>()

  @After
  fun close() = computers.forEach { it.server.close() }

  @Test
  fun `takes the certificate of a computer it doesn't know yet`() {
    val computer = encrypted()
    assertEquals(listOf("open h1 ${computer.certificate}"), heardFrom(computer, pin = null))
  }

  @Test
  fun `talks to the computer it knows`() {
    val computer = encrypted()
    val pin = computer.certificate
    assertEquals(listOf("open h1 $pin"), heardFrom(computer, pin))
  }

  @Test
  fun `says nothing to one with another certificate`() {
    val computer = encrypted()
    assertEquals(listOf("wrong certificate"), heardFrom(computer, pin = "c1"))
    assertTrue(computer.requests.isEmpty())
  }

  @Test
  fun `tells a computer too old to encrypt, and says nothing to it`() {
    val computer = plain()
    assertEquals(listOf("computer too old"), heardFrom(computer, pin = null))
  }

  @Test
  fun `never asks one it knows a certificate of unencrypted`() {
    val computer = plain()
    val heard = heardFrom(computer, pin = "c1").single()
    assertTrue(heard, heard.startsWith("closed"))
    assertTrue(computer.requests.isEmpty())
  }

  /** Someone on the network broke the encrypted connection off. */
  @Test
  fun `says nothing to one that could encrypt but didn't`() {
    val computer = plain("x-ai-leash-tls: 1")
    assertEquals(
      listOf("closed The connection couldn't be encrypted"),
      heardFrom(computer, pin = null),
    )
  }

  @Test
  fun `tries a computer that's off once`() {
    val computer = plain()
    computer.server.close()
    val heard = heardFrom(computer, pin = null).single()
    assertTrue(heard, heard.startsWith("closed"))
  }

  /** All that comes, with a moment for what mustn't. */
  private fun heardFrom(computer: FakeComputer, pin: String?): List<String> {
    val heard = LinkedBlockingQueue<String>()
    val listener = object : Transport.Listener {
      override fun onOpen(hostId: String?, certificate: String?) {
        heard.add("open $hostId $certificate")
      }

      override fun onMessage(text: String) {
        heard.add("message $text")
      }

      override fun onWrongCertificate() {
        heard.add("wrong certificate")
      }

      override fun onComputerTooOld() {
        heard.add("computer too old")
      }

      override fun onClosed(reason: String) {
        heard.add("closed $reason")
      }
    }
    val transport = SocketTransport("127.0.0.1:${computer.server.localPort}", pin, listener)
    val all = listOfNotNull(
      heard.poll(10, TimeUnit.SECONDS),
      heard.poll(300, TimeUnit.MILLISECONDS),
    )
    transport.close()
    return all
  }

  private fun plain(vararg headers: String) =
    FakeComputer(ServerSocket(0, 5, LOCAL), null, headers.toList()).also(computers::add)

  private fun encrypted(): FakeComputer {
    val keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
    keys.init(keyStore, PASSWORD.toCharArray())
    val context = SSLContext.getInstance("TLS").apply { init(keys.keyManagers, null, null) }
    val certificate = keyStore.getCertificate(keyStore.aliases().nextElement()).encoded
    return FakeComputer(
      context.serverSocketFactory.createServerSocket(0, 5, LOCAL),
      MessageDigest.getInstance("SHA-256").digest(certificate).hex(),
      emptyList(),
    ).also(computers::add)
  }

  /** Opens the WebSocket, and says nothing more. */
  private class FakeComputer(
    val server: ServerSocket,
    val certificate: String?,
    private val headers: List<String>,
  ) {
    /** The first line of each. */
    val requests = CopyOnWriteArrayList<String>()

    /** Held: one that's garbage is closed. */
    private val sockets = CopyOnWriteArrayList<Socket>()

    init {
      thread(isDaemon = true) {
        while (!server.isClosed) {
          runCatching { answer(server.accept()) }
        }
      }
    }

    private fun answer(socket: Socket) {
      sockets.add(socket)
      val input = socket.getInputStream()
      val first = input.read()
      // What an old one makes of a TLS handshake.
      if (first != 'G'.code) return socket.close()
      val lines = input.bufferedReader()
      val request = generateSequence { lines.readLine() }.takeWhile { it.isNotEmpty() }.toList()
      requests.add("G${request[0]}")
      val key = request.first { it.startsWith("Sec-WebSocket-Key: ") }.substringAfter(": ")
      val accept = MessageDigest.getInstance("SHA-1")
        .digest("${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11".toByteArray())
      val answer = listOf(
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Accept: ${Base64.getEncoder().encodeToString(accept)}",
        "x-ai-leash-id: h1",
      ) + headers + listOf("", "")
      socket.getOutputStream().run {
        write(answer.joinToString("\r\n").toByteArray())
        flush()
      }
    }
  }

  private companion object {
    const val PASSWORD = "only for this test"
    val LOCAL: InetAddress = InetAddress.getByName("127.0.0.1")

    /** A self-signed certificate, made for this run by the JDK's own tool. */
    val keyStore: KeyStore by lazy {
      val file = File.createTempFile("computer", ".p12").apply { delete() }
      val tool = File(System.getProperty("java.home"), "bin/keytool").path
      val made = ProcessBuilder(
        tool, "-genkeypair", "-alias", "computer", "-keyalg", "EC", "-groupname", "secp256r1",
        "-dname", "CN=computer", "-storetype", "PKCS12", "-storepass", PASSWORD,
        "-keystore", file.path,
      ).redirectErrorStream(true).start()
      val output = made.inputStream.bufferedReader().readText()
      check(made.waitFor() == 0) { output }
      KeyStore.getInstance("PKCS12").apply {
        file.inputStream().use { load(it, PASSWORD.toCharArray()) }
        file.delete()
      }
    }
  }
}
