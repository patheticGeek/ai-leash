package dev.patheticgeek.aileash.hostlink

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

class StatusTest {
  private val now = 1_800_000_000_000L
  private val minute = 60_000L

  /** The app's own words, by the id Android looks them up with. */
  private val strings: Map<Int, String> = run {
    val file = File("src/main/res/values/strings.xml")
    val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file)
      .getElementsByTagName("string")
    (0 until nodes.length).map(nodes::item).associate {
      val name = it.attributes.getNamedItem("name").nodeValue
      R.string::class.java.getField(name).getInt(null) to it.textContent
    }
  }

  private fun text(connected: Int, vararg tries: Long) =
    Status.of(connected, tries.toList(), now).text(
      { id, arg -> strings.getValue(id).format(arg) },
      { "in ${(it - now) / minute} min" },
    )

  @Test
  fun countsTheComputersItsConnectedTo() {
    assertEquals("Connected to 1 computer", text(1))
    assertEquals("Connected to 3 computers", text(3))
    // One that's off is no news while another is connected.
    assertEquals("Connected to 1 computer", text(1, now + 30 * minute))
  }

  @Test
  fun saysDisconnectedWithTheSoonestTryWhenThatIsAWhileOff() {
    assertEquals("Disconnected", text(0))
    assertEquals("Disconnected · next try in 30 min", text(0, now + 50 * minute, now + 30 * minute))
    assertEquals("Disconnected", text(0, now + 50 * minute, now + 4_000))
  }

  @Test
  fun offersToPauseTheDistractionKillerWhereAComputerUsesIt() {
    fun words(isTakeoverOn: Boolean?) = Status.of(1, emptyList(), now, isTakeoverOn)
      .run { listOf(detail, takeoverAction).map { id -> id?.let(strings::getValue) } }
    assertEquals(listOf(null, "Pause distraction killer"), words(true))
    assertEquals(listOf("Distraction killer paused", "Resume distraction killer"), words(false))
    assertEquals(listOf(null, null), words(null))
  }

  @Test
  fun resumesInTheAppOnlyWhereAndroidHasToBeAsked() {
    fun resumesInApp(isOn: Boolean?, isAllowed: Boolean) =
      Status.of(1, emptyList(), now, isOn, isAllowed).resumesInApp
    assertEquals(true, resumesInApp(isOn = false, isAllowed = false))
    assertEquals(false, resumesInApp(isOn = false, isAllowed = true))
    // Pausing never needs it.
    assertEquals(false, resumesInApp(isOn = true, isAllowed = false))
    assertEquals(false, resumesInApp(isOn = null, isAllowed = false))
  }

  /** Nothing to update, so nothing is posted: the first tries go unseen. */
  @Test
  fun theFirstTriesDoNotChangeIt() {
    val connecting = Status.of(0, emptyList(), now)
    for (retries in 0..3) {
      assertEquals(connecting, Status.of(0, listOf(now + Backoff.delayMs(retries)), now))
    }
  }
}
