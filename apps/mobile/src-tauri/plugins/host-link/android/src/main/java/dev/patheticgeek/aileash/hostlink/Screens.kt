package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.content.Intent

/** What the app's activities tell the plugin. */
object Screens {
  private const val EXTRA_COMPUTER = "dev.patheticgeek.aileash.COMPUTER"

  private const val EXTRA_THREAD = "dev.patheticgeek.aileash.THREAD"

  private const val EXTRA_RESUME_TAKEOVER = "dev.patheticgeek.aileash.RESUME_TAKEOVER"

  internal fun Intent.resumingTakeover() = putExtra(EXTRA_RESUME_TAKEOVER, true)

  internal fun Intent.about(computer: Computer) = putExtra(EXTRA_COMPUTER, computer.id)

  internal fun Intent.aboutThread(threadId: String) = putExtra(EXTRA_THREAD, threadId)

  /**
   * An activity was opened, or opened again. From a notification or as a
   * takeover it's about one computer, which the screens then show, and from a
   * thread's notification about that thread, which they open. The ongoing
   * notification's button opens it to resume the distraction killer.
   */
  fun opened(context: Context, intent: Intent?) {
    // Out of the recent apps, the intent is one from before.
    val isOld = intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (isOld) return
    Links.init(context)
    val computerId = intent.getStringExtra(EXTRA_COMPUTER)
    computerId?.let(Links::show)
    val threadId = intent.getStringExtra(EXTRA_THREAD)
    if (computerId != null && threadId != null) Links.openThread(computerId, threadId)
    if (intent.getBooleanExtra(EXTRA_RESUME_TAKEOVER, false)) Links.setTakeoverPaused(false)
  }
}
