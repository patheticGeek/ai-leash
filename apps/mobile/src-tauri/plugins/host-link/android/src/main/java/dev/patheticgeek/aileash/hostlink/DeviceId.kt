package dev.patheticgeek.aileash.hostlink

import java.security.MessageDigest
import java.util.Random

/**
 * What the phone names itself to a computer, `device.id` in `hello`. A computer
 * that still has this phone in its list lets it in by that alone, so it's a
 * secret: each computer hears one of its own, which is no use at another. It goes
 * by the certificate, which no other computer can show, so it's another id than
 * the one an app from before encryption sent over the network.
 */
internal object DeviceId {
  fun newSecret(random: Random): String = ByteArray(32).also(random::nextBytes).hex()

  /**
   * Which computer: neither changes with its address.
   * @param hostId `Computer.hostId`
   * @param certificate `Computer.certificate`
   */
  fun of(secret: String, hostId: String?, certificate: String?): String =
    MessageDigest.getInstance("SHA-256")
      .digest("$secret:${certificate ?: hostId.orEmpty()}".toByteArray()).hex()
}
