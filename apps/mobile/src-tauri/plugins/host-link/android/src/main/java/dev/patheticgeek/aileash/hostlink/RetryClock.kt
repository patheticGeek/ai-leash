package dev.patheticgeek.aileash.hostlink

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat

/**
 * Says when the next try is due, with nothing kept awake until then. A
 * handler is on time but stands still while the phone sleeps; the alarm wakes
 * it, also in Doze, though Android may let it come late. Whichever is first
 * counts. Main thread only.
 */
internal class RetryClock(context: Context, private val onDue: () -> Unit) {
  private val main = Handler(Looper.getMainLooper())
  private val handler = Runnable { onDue() }
  private val alarms = context.getSystemService(AlarmManager::class.java)
  private val alarm = PendingIntent.getBroadcast(
    context, 0, Intent(ACTION).setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE,
  )
  private var at: Long? = null

  init {
    // For as long as the process lives. Without it there's no service to
    // hold a connection, and Android wouldn't let an alarm start one.
    ContextCompat.registerReceiver(
      context,
      object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = onDue()
      },
      IntentFilter(ACTION),
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
  }

  /** @param at in `SystemClock.elapsedRealtime`; null when nothing waits */
  fun set(at: Long?) {
    if (at == this.at) return
    this.at = at
    main.removeCallbacks(handler)
    if (at == null) {
      alarms.cancel(alarm)
      return
    }
    main.postDelayed(handler, (at - SystemClock.elapsedRealtime()).coerceAtLeast(0))
    alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, alarm)
  }

  private companion object {
    const val ACTION = "dev.patheticgeek.aileash.hostlink.RETRY"
  }
}
