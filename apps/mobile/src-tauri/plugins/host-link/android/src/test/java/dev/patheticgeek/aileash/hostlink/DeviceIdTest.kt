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

    val id = DeviceId.of(secret, "attic")
    assertEquals(64, id.length)
    assertEquals(id, DeviceId.of(secret, "attic"))
    assertNotEquals(id, DeviceId.of(secret, "laptop"))
    assertNotEquals(id, DeviceId.of(secret, null))
    assertNotEquals(id, DeviceId.of(DeviceId.newSecret(SecureRandom()), "attic"))
    assertNotEquals(secret, DeviceId.of(secret, null))
  }
}
