package dev.patheticgeek.aileash.hostlink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class BackoffTest {
  /** `share` of the jitter: 0 for none, close to 1 for all of it. */
  private fun jitter(share: Double) = object : Random() {
    override fun nextBits(bitCount: Int) = throw UnsupportedOperationException()

    override fun nextDouble() = share

    override fun nextDouble(until: Double) = share * until
  }

  @Test
  fun doublesFromFourSecondsToAnHour() {
    val seconds = (0..12).map { Backoff.delayMs(it, jitter(0.0)) / 1000 }
    assertEquals(
      listOf<Long>(4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 3600, 3600, 3600),
      seconds,
    )
  }

  @Test
  fun jitterOnlyShortensIt() {
    assertEquals(3_200L, Backoff.delayMs(0, jitter(1.0)))
    val capped = List(1_000) { Backoff.delayMs(20) }
    assertTrue(capped.all { it in 2_880_000..Backoff.MAX_MS })
    assertTrue(capped.distinct().size > 1)
  }

  @Test
  fun aComputerOffForDaysIsTriedAboutOnceAnHour() {
    val days = 3
    var waited = 0L
    var tries = 0
    while (waited < days * 24 * Backoff.MAX_MS) waited += Backoff.delayMs(tries++)
    assertTrue("$tries tries", tries in days * 24..days * 24 * 5 / 4 + 11)
    // Never overflows, however long it's off.
    assertTrue(Backoff.delayMs(100_000) in 2_880_000..Backoff.MAX_MS)
  }
}
