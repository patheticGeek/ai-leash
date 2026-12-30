package dev.patheticgeek.aileash.hostlink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ComputerTest {
  private val laptop = Computer(
    id = "a",
    address = "192.168.1.20:4000",
    token = "secret",
    name = "studio-laptop",
    hostId = "laptop",
    certificate = "c1",
    isTakeoverOn = true,
  )
  private val demo = Computer(Computer.DEMO_ID, "", isDemo = true)

  @Test
  fun comesBackAsItWasWritten() {
    val computers = listOf(laptop, demo)
    assertEquals(computers, Computer.read(Computer.write(computers)))
  }

  @Test
  fun aKnownComputerAtAnotherAddressTakesItsOldPlace() {
    val moved = Computer("b", "100.101.102.103:4000", token = "new", hostId = "laptop", certificate = "c1")
    assertEquals(
      moved.copy(id = "a", isTakeoverOn = true),
      moved.inPlaceOf(listOf(demo, laptop)),
    )
  }

  @Test
  fun anotherComputerIsNewWhetherOrNotItNamesItself() {
    val other = Computer("b", "192.168.1.7:4000", hostId = "attic")
    assertEquals(other, other.inPlaceOf(listOf(laptop)))
    val older = Computer("c", "192.168.1.8:4000")
    assertEquals(older, older.inPlaceOf(listOf(demo, laptop)))
  }

  @Test
  fun oneWithAnotherCertificateDoesNotTakeAKnownOnesPlace() {
    for (certificate in listOf("c2", null)) {
      val other = Computer(
        "b", "192.168.1.7:4000", hostId = "laptop", certificate = certificate,
      )
      assertEquals(other, other.inPlaceOf(listOf(laptop)))
    }
    // Known from before it could encrypt.
    val updated = laptop.copy(id = "b", address = "192.168.1.7:4000")
    assertEquals("a", updated.inPlaceOf(listOf(laptop.copy(certificate = null))).id)
  }

  /** So it asks again, once, and doesn't say its old token. */
  @Test
  fun onlyAPairingFromBeforeEncryptionIsAskedAgain() {
    assertTrue(laptop.copy(certificate = null).isFromBeforeEncryption)
    // Paired over TLS, never paired, or no computer at all.
    assertFalse(laptop.isFromBeforeEncryption)
    assertFalse(laptop.copy(certificate = null, token = null).isFromBeforeEncryption)
    assertFalse(demo.copy(token = "secret").isFromBeforeEncryption)
  }

  @Test
  fun readsAComputerSavedBeforeThereWereCertificates() {
    val saved = Computer.write(listOf(laptop)).replace("\"certificate\":\"c1\",", "")
      .replace(",\"certificate\":\"c1\"", "")
    assertEquals(listOf(laptop.copy(certificate = null)), Computer.read(saved))
  }
}
