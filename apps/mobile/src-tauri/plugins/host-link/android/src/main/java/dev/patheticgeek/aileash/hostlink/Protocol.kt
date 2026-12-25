package dev.patheticgeek.aileash.hostlink

import org.json.JSONArray
import org.json.JSONObject

/**
 * Which messages this app speaks. A computer's app is updated apart from it:
 * `crates/protocol/AGENTS.md` has the rules that keep the two working together,
 * and `Offer` in `crates/protocol/src/remote.rs` is the desktop's side of this.
 */
internal object Protocol {
  /** The newest version it knows, and the oldest it still speaks. */
  const val NEWEST = 1
  private const val OLDEST = 1

  /** The optional parts it can use: a computer sends no others. */
  private val FEATURES =
    listOf(
      "projects",
      "thread_counts",
      "send_to_phones",
      "threads",
      "access",
      "compose",
      "new_thread",
      "thread_actions",
      "usage",
      "board",
      "review",
      "files",
      "git",
      "preferences",
      "drafts",
      "plan_feedback",
    )

  /** What only the page asked for: answers, and events on what it follows. */
  private val FOR_PAGE = setOf("response", "event", "unsubscribed")

  /** How a message begins that has its type first, as a computer writes them. */
  private val TYPE = Regex("^\\s*\\{\\s*\"type\"\\s*:\\s*\"([a-z_]+)\"")

  fun isForPage(type: String) = type in FOR_PAGE

  /**
   * Whether a message is only passed on to the page, told without reading it:
   * it can be long, and there can be many. False if its type isn't at the
   * start; once read, `isForPage` tells.
   */
  fun isForPageUnread(text: String): Boolean =
    TYPE.matchAt(text, 0)?.let { isForPage(it.groupValues[1]) } == true

  /** Whose app has to be updated before the two can talk. */
  enum class Outdated(val id: String, val text: Int) {
    PHONE("phone", R.string.hostlink_update_phone),
    COMPUTER("computer", R.string.hostlink_update_computer),
  }

  fun hello(
    deviceId: String,
    deviceName: String,
    appVersion: String?,
    token: String?,
    isPairing: Boolean,
  ): JSONObject = JSONObject()
    .put("type", "hello")
    .put("protocol", NEWEST)
    .put("minProtocol", OLDEST)
    .put("features", JSONArray(FEATURES))
    .put(
      "device",
      JSONObject().put("id", deviceId).put("name", deviceName).putOpt("version", appVersion),
    )
    .putOpt("token", token)
    .apply { if (isPairing) put("pair", true) }

  /** Null when the two have a version in common. */
  fun outdatedIn(welcome: JSONObject, oldest: Int = OLDEST, newest: Int = NEWEST): Outdated? {
    val theirs = welcome.getInt("protocol")
    return when {
      theirs < oldest -> Outdated.COMPUTER
      // Without it that's the only one the computer speaks.
      welcome.optInt("minProtocol", theirs) > newest -> Outdated.PHONE
      else -> null
    }
  }

  /** @param reason a `refused`'s; null when it's about something else */
  fun outdatedBy(reason: String): Outdated? = when (reason) {
    "phone_too_old" -> Outdated.PHONE
    // The second is what the first desktops say to any newer phone.
    "desktop_too_old", "protocol" -> Outdated.COMPUTER
    else -> null
  }
}
