package dev.patheticgeek.aileash.hostlink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import java.security.SecureRandom

class DeviceIdTest {
  @Test
  fun `each computer hears its own id, always the same`() {
    val secret = DeviceId.newSecret(SecureRandom())
    assertEquals(64, secret.length)
    assertNotEquals(secret, DeviceId.newSecret(SecureRandom()))

    val id = DeviceId.of(secret, "attic", null)
    assertEquals(64, id.length)
    assertEquals(id, DeviceId.of(secret, "attic", null))
    assertNotEquals(id, DeviceId.of(secret, "laptop", null))
    assertNotEquals(id, DeviceId.of(secret, null, null))
    assertNotEquals(id, DeviceId.of(DeviceId.newSecret(SecureRandom()), "attic", null))
    assertNotEquals(secret, DeviceId.of(secret, null, null))
  }

  /** Any computer can say it's the attic; none can show its certificate. */
  @Test
  fun `a certificate says which computer it is`() {
    val id = DeviceId.of("secret", "attic", "c1")
    assertEquals(id, DeviceId.of("secret", "renamed", "c1"))
    assertNotEquals(id, DeviceId.of("secret", "attic", "c2"))
    // One it said unencrypted is of no use any more.
    assertNotEquals(id, DeviceId.of("secret", "attic", null))
  }
}
