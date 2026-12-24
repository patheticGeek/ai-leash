package dev.patheticgeek.aileash.hostlink

import org.junit.Assert.assertTrue
import org.junit.Test

class BackoffTest {
  @Test
  fun growsFromOneSecondToTwoMinutes() {
    assertTrue(Backoff.delayMs(0) in 800..1_200)
    assertTrue(Backoff.delayMs(1) in 1_280..1_920)
    assertTrue(Backoff.delayMs(50) in 96_000..144_000)
    // Never overflows, however long the computer is off.
    assertTrue(Backoff.delayMs(100_000) in 96_000..144_000)
  }
}
