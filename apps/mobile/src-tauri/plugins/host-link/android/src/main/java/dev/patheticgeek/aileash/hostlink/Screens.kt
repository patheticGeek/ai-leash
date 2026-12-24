package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.content.Intent

/** What the app's activities tell the plugin. */
object Screens {
  private const val EXTRA_COMPUTER = "dev.patheticgeek.aileash.COMPUTER"

  private const val EXTRA_RESUME_TAKEOVER = "dev.patheticgeek.aileash.RESUME_TAKEOVER"

  internal fun Intent.resumingTakeover() = putExtra(EXTRA_RESUME_TAKEOVER, true)

  internal fun Intent.about(computer: Computer) = putExtra(EXTRA_COMPUTER, computer.id)

  /**
   * An activity was opened, or opened again. From a notification or as a
   * takeover it's about one computer, which the screens then show. The ongoing
   * notification's button opens it to resume the distraction killer.
   */
  fun opened(context: Context, intent: Intent?) {
    // Out of the recent apps, the intent is one from before.
    val isOld = intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (isOld) return
    Links.init(context)
    intent.getStringExtra(EXTRA_COMPUTER)?.let(Links::show)
    if (intent.getBooleanExtra(EXTRA_RESUME_TAKEOVER, false)) Links.setTakeoverPaused(false)
  }
}
