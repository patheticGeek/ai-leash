package dev.patheticgeek.aileash.hostlink

import dev.patheticgeek.aileash.hostlink.Protocol.Outdated
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class ProtocolTest {
  private fun welcome(file: String) = Fixtures.messages(file).first { it.type == "welcome" }

  @Test
  fun saysTheHelloTheDesktopReads() {
    val hello = Protocol.hello("d1", "Pixel", "0.1.0", "secret", isPairing = true)
    val fixture = Fixtures.messages("client").first { it.type == "hello" }
    assertEquals(plain(fixture), plain(hello))
  }

  @Test
  fun leavesOutWhatItDoesntHave() {
    val hello = Protocol.hello("d1", "Pixel", null, null, isPairing = false)
    assertFalse(hello.has("token") || hello.has("pair"))
    assertFalse(hello.getJSONObject("device").has("version"))
  }

  @Test
  fun talksToOlderAndNewerDesktops() {
    for (file in listOf("host", "older/host", "newer/host")) {
      assertNull(file, Protocol.outdatedIn(welcome(file)))
    }
  }

  @Test
  fun tellsWhatIsForThePageWithoutReadingIt() {
    val forPage = Fixtures.envelope("fromHost")
    val own = Fixtures.messages("host") + Fixtures.messages("newer/host")
    for (message in forPage + own) {
      val type = message.type
      val isForPage = message in forPage
      assertEquals(type, isForPage, Protocol.isForPage(type))
      val rest = JSONObject(message.toString()).apply { remove("type") }.toString()
      val typeFirst = "{\"type\":\"$type\",${rest.drop(1)}"
      assertEquals(type, isForPage, Protocol.isForPageUnread(typeFirst))
      // Anywhere else it takes reading it.
      assertFalse(type, Protocol.isForPageUnread("{\"id\":\"event\",${typeFirst.drop(1)}"))
    }
  }

  @Test
  fun knowsWhoseAppIsTooOld() {
    fun met(newest: Int, oldest: Int?) = Protocol.outdatedIn(
      JSONObject().put("protocol", newest).putOpt("minProtocol", oldest), oldest = 3, newest = 5,
    )
    assertEquals(Outdated.COMPUTER, met(2, null))
    assertEquals(Outdated.COMPUTER, met(2, 1))
    assertNull(met(3, 1))
    assertNull(met(9, 5))
    assertEquals(Outdated.PHONE, met(9, 6))
    assertEquals(Outdated.PHONE, met(6, null))
  }

  @Test
  fun readsWhyItWasRefused() {
    val reasons = Fixtures.messages("host").filter { it.type == "refused" }
      .associate { it.getString("reason") to Protocol.outdatedBy(it.getString("reason")) }
      .filterValues { it != null }
    assertEquals(
      mapOf(
        "phone_too_old" to Outdated.PHONE,
        "desktop_too_old" to Outdated.COMPUTER,
        // All the first desktops say.
        "protocol" to Outdated.COMPUTER,
      ),
      reasons,
    )
    // A newer one's is a refusal like any other.
    assertNull(Protocol.outdatedBy("full_moon"))
  }
}
