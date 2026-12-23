package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.content.Intent

/** What the app's activities tell the plugin. */
object Screens {
  private const val EXTRA_COMPUTER = "dev.patheticgeek.aileash.COMPUTER"

  internal fun Intent.about(computer: Computer) = putExtra(EXTRA_COMPUTER, computer.id)

  /**
   * An activity was opened, or opened again. From a notification or as a
   * takeover it's about one computer, which the screens then show.
   */
  fun opened(context: Context, intent: Intent?) {
    // Out of the recent apps, the intent is one from before.
    val isOld = intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (isOld) return
    val id = intent.getStringExtra(EXTRA_COMPUTER) ?: return
    Links.init(context)
    Links.show(id)
  }
}
