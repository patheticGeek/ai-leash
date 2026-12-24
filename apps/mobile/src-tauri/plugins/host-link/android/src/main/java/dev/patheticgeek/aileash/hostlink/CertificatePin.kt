package dev.patheticgeek.aileash.hostlink

import android.annotation.SuppressLint
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.X509TrustManager

/**
 * Which computer an encrypted connection may be to: the one with the
 * certificate `pin`, a SHA-256. Without one yet, any: `seen` is what to pin once
 * the computer lets this phone in. Nobody vouches for the certificate (the
 * computer made it itself), and its names and dates mean nothing. For one
 * connection.
 */
@SuppressLint("CustomX509TrustManager")
internal class CertificatePin(private val pin: String?) : X509TrustManager {
  /** The SHA-256 of what the computer showed; null until it has. */
  @Volatile
  var seen: String? = null
    private set

  /** It's another computer than the one this phone knows. */
  val isWrong: Boolean
    get() = pin != null && seen.let { it != null && it != pin }

  /** New each time: a resumed session wouldn't show the certificate. */
  fun socketFactory(): SSLSocketFactory =
    SSLContext.getInstance("TLS").apply { init(null, arrayOf(this@CertificatePin), null) }
      .socketFactory

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
    seen = MessageDigest.getInstance("SHA-256").digest(chain[0].encoded).hex()
    if (isWrong) throw CertificateException("Not the certificate this phone knows")
  }

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) =
    throw CertificateException("Only computers show one")

  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

internal fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
