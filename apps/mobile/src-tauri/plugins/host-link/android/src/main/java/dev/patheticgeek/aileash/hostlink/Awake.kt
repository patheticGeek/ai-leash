package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.os.PowerManager

/**
 * Keeps the CPU on for a moment with the screen off: a message that woke the
 * phone is handled, a connection attempt gets its time. Never for as long as
 * the connection lasts, which would drain the battery.
 */
internal object Awake {
  private var lock: PowerManager.WakeLock? = null

  fun hold(context: Context, ms: Long) {
    val lock = lock ?: context.getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ai-leash:link")
      .also { lock = it }
    lock.acquire(ms)
  }
}
