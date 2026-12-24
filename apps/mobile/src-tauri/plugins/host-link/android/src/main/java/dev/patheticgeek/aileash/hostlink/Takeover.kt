package dev.patheticgeek.aileash.hostlink

import android.app.ActivityManager
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.provider.Settings
import dev.patheticgeek.aileash.hostlink.Screens.about

/**
 * The full-screen prompt. The activity is the app's (`TakeoverActivity`, a
 * Tauri one); this only knows the intent that opens it.
 *
 * Android has two ways to come up over what the user is doing. With the
 * screen off or locked, a notification's full-screen intent opens it
 * (`Notifications.showPrompt`). Over another app in use, that only makes a
 * heads-up notification, so the activity is started directly, which Android
 * allows in the background only with "Display over other apps".
 */
internal object Takeover {
  private const val ACTION = "dev.patheticgeek.aileash.TAKEOVER"

  /** What waits at `computer` comes first in it. */
  fun intent(context: Context, computer: Computer): Intent = Intent(ACTION)
    .setPackage(context.packageName)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    .about(computer)

  fun open(context: Context, computer: Computer) {
    if (isAppInFront() || Settings.canDrawOverlays(context)) {
      context.startActivity(intent(context, computer))
    }
  }

  /**
   * `open` works and the user is looking, so they need no notification that
   * pops up too: it would lie over the takeover's top bar.
   */
  fun opensInSight(context: Context): Boolean {
    if (isAppInFront()) return true
    val isInUse = context.getSystemService(PowerManager::class.java).isInteractive &&
      !context.getSystemService(KeyguardManager::class.java).isKeyguardLocked
    return isInUse && Settings.canDrawOverlays(context)
  }

  /** One of the app's screens is what the user sees (a service alone isn't). */
  fun isAppInFront(): Boolean {
    val process = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(process)
    return process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }
}
