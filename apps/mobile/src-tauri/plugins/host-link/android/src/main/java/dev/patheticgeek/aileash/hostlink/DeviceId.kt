package dev.patheticgeek.aileash.hostlink

import java.security.MessageDigest
import java.util.Random

/**
 * What the phone names itself to a computer, `device.id` in `hello`. A computer
 * that still has this phone in its list lets it in by that alone, so it's a
 * secret: each computer hears one of its own, which is no use at another.
 */
internal object DeviceId {
  fun newSecret(random: Random): String = ByteArray(32).also(random::nextBytes).hex()

  /** @param hostId which computer (`Computer.hostId`); it stays the same when its address changes */
  fun of(secret: String, hostId: String?): String =
    MessageDigest.getInstance("SHA-256").digest("$secret:${hostId.orEmpty()}".toByteArray()).hex()

  private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
}
