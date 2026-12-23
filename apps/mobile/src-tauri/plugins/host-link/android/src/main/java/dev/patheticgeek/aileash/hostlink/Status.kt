package dev.patheticgeek.aileash.hostlink

/**
 * What the ongoing notification says: connected or not, and nothing of the
 * tries in between. It's there for days, so it changes only when that does.
 */
internal data class Status(
  /** How many computers. */
  val connected: Int,
  /** Epoch ms; only with none connected, and if it's a while off. */
  val nextTryAt: Long? = null,
) {
  /** @param time words a moment as the phone's clock does */
  fun text(string: (Int, Any?) -> String, time: (Long) -> String): String = when {
    connected == 1 -> string(R.string.hostlink_connected_one, null)
    connected > 1 -> string(R.string.hostlink_connected_many, connected)
    nextTryAt != null -> string(R.string.hostlink_disconnected_until, time(nextTryAt))
    else -> string(R.string.hostlink_disconnected, null)
  }

  companion object {
    /** Sooner than this, the time would be over before it's read. */
    private const val WORTH_SAYING_MS = 60_000L

    /** @param tries when those that wait are tried again, in epoch ms */
    fun of(connected: Int, tries: List<Long>, now: Long) = Status(
      connected,
      tries.minOrNull()?.takeIf { connected == 0 && it - now >= WORTH_SAYING_MS },
    )
  }
}
