package dev.patheticgeek.aileash.hostlink

import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/**
 * How long to wait before connecting again. The numbers are gRPC's
 * (https://github.com/grpc/grpc/blob/master/doc/connection-backoff.md):
 * from 1 s, 1.6 times longer each time, up to 2 minutes, 20% of jitter.
 */
internal object Backoff {
  private const val INITIAL_MS = 1_000.0
  private const val MULTIPLIER = 1.6
  private const val MAX_MS = 120_000.0
  private const val JITTER = 0.2

  /** gRPC's minimum time to give one attempt. */
  const val CONNECT_TIMEOUT_MS = 20_000L

  /** @param retries how many attempts have failed since the last connection, less one */
  fun delayMs(retries: Int, random: Random = Random.Default): Long {
    val base = min(INITIAL_MS * MULTIPLIER.pow(retries), MAX_MS)
    return (base * (1 + random.nextDouble(-JITTER, JITTER))).toLong()
  }
}
