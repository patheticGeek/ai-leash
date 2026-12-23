package dev.patheticgeek.aileash.hostlink

import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/**
 * How long to wait before connecting again: 4 s, then twice as long after each
 * failure, up to an hour. A computer can be off for days, and trying costs
 * battery; what makes a try worthwhile sooner (the app opened, a network
 * gained) starts this over (`Link.retryNow`).
 */
internal object Backoff {
  private const val INITIAL_MS = 4_000.0
  const val MAX_MS = 3_600_000L

  /** Up to this much less, so several computers' tries don't stay in step. */
  private const val JITTER = 0.2

  /** What gRPC gives one attempt at least. */
  const val CONNECT_TIMEOUT_MS = 20_000L

  /** @param retries how many attempts have failed since the last connection, less one */
  fun delayMs(retries: Int, random: Random = Random.Default): Long {
    val base = min(INITIAL_MS * 2.0.pow(retries), MAX_MS.toDouble())
    return (base * (1 - random.nextDouble(JITTER))).toLong()
  }
}
