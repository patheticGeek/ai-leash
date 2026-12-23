package dev.patheticgeek.aileash.hostlink

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.text.format.DateUtils
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import dev.patheticgeek.aileash.hostlink.Screens.about
import org.json.JSONObject

/**
 * The app's notifications: the ongoing one that the service runs behind, one
 * per thread that waits on the user, and one per thread for how its last turn
 * ended. Those two name the thread's computer, and open the app on it. Each kind has a channel, so it can be silenced on its own in Android's
 * settings.
 */
internal object Notifications {
  const val STATUS_ID = 1
  private const val PROMPT_ID = 2
  private const val TURN_END_ID = 3

  private const val CHANNEL_CONNECTION = "connection"
  private const val CHANNEL_PROMPTS = "prompts"
  private const val CHANNEL_FINISHED = "finished"
  private const val CHANNEL_FAILED = "failed"
  private const val CHANNEL_USAGE_LIMIT = "usage_limit"

  /** As the desktop's: a request's title can be a whole command. */
  private const val TITLE_CHARS = 60

  fun createChannels(context: Context) {
    fun channel(id: String, importance: Int, name: Int, description: Int) =
      NotificationChannelCompat.Builder(id, importance)
        .setName(context.getString(name))
        .setDescription(context.getString(description))
    NotificationManagerCompat.from(context).createNotificationChannelsCompat(
      listOf(
        channel(
          CHANNEL_PROMPTS,
          NotificationManagerCompat.IMPORTANCE_HIGH,
          R.string.hostlink_channel_prompts,
          R.string.hostlink_channel_prompts_description,
        ).setVibrationEnabled(true).build(),
        channel(
          CHANNEL_FINISHED,
          NotificationManagerCompat.IMPORTANCE_DEFAULT,
          R.string.hostlink_channel_finished,
          R.string.hostlink_channel_finished_description,
        ).build(),
        channel(
          CHANNEL_FAILED,
          NotificationManagerCompat.IMPORTANCE_DEFAULT,
          R.string.hostlink_channel_failed,
          R.string.hostlink_channel_failed_description,
        ).build(),
        channel(
          CHANNEL_USAGE_LIMIT,
          NotificationManagerCompat.IMPORTANCE_DEFAULT,
          R.string.hostlink_channel_usage_limit,
          R.string.hostlink_channel_usage_limit_description,
        ).build(),
        channel(
          CHANNEL_CONNECTION,
          NotificationManagerCompat.IMPORTANCE_LOW,
          R.string.hostlink_channel_connection,
          R.string.hostlink_channel_connection_description,
        ).setShowBadge(false).build(),
      ),
    )
  }

  fun status(context: Context): Notification {
    return NotificationCompat.Builder(context, CHANNEL_CONNECTION)
      .setSmallIcon(R.drawable.hostlink_status)
      .setContentTitle(statusText(context, Links.inStatus))
      .setContentIntent(openApp(context, null))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .addAction(
        0,
        context.getString(R.string.hostlink_disconnect),
        PendingIntent.getService(
          context, 0, LinkService.disconnectIntent(context), PendingIntent.FLAG_IMMUTABLE,
        ),
      )
      .build()
  }

  private fun statusText(context: Context, links: List<Link>): String {
    val link = links.singleOrNull()
    if (link == null) {
      val connected = links.count { it.phase == Link.Phase.CONNECTED }
      return if (connected == links.size) {
        context.getString(R.string.hostlink_connected_all, connected)
      } else {
        context.getString(R.string.hostlink_connected_some, connected, links.size)
      }
    }
    return when (link.phase) {
      Link.Phase.CONNECTED -> context.getString(R.string.hostlink_connected, link.hostName)
      Link.Phase.RETRYING -> context.getString(R.string.hostlink_retrying)
      Link.Phase.REFUSED -> context.getString(R.string.hostlink_refused, link.hostName)
      Link.Phase.PAIRING -> context.getString(R.string.hostlink_pairing, link.hostName)
      Link.Phase.CONNECTING, Link.Phase.OFF ->
        context.getString(R.string.hostlink_connecting, link.hostName)
    }
  }

  fun updateStatus(context: Context) = post(context, null, STATUS_ID, status(context))

  /** One per thread, so a burst of requests makes one notification. */
  fun showPrompt(context: Context, link: Link, threadId: String, title: String, prompt: JSONObject) {
    val request = prompt.getJSONObject("request")
    val text = if (prompt.getString("kind") == "permission") {
      context.getString(R.string.hostlink_needs_permission, oneLine(request.getString("title")))
    } else {
      context.getString(R.string.hostlink_asked)
    }
    val open = open(context, Takeover.intent(context, link.computer), link)
    val notification = NotificationCompat.Builder(context, CHANNEL_PROMPTS)
      .setSmallIcon(R.drawable.hostlink_status)
      .setContentTitle(title)
      .setContentText(text)
      .setSubText(link.hostName)
      .setContentIntent(open)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .apply {
        if (!link.computer.isTakeoverOn) return@apply
        if (Takeover.opensInSight(context)) setSilent(true) else setFullScreenIntent(open, true)
      }
      .build()
    post(context, tag(link, threadId), PROMPT_ID, notification)
  }

  fun cancelPrompt(context: Context, link: Link, threadId: String) =
    NotificationManagerCompat.from(context).cancel(tag(link, threadId), PROMPT_ID)

  /** @param end the computer's `turn_finished` */
  fun showTurnEnd(context: Context, link: Link, threadId: String, title: String, end: JSONObject) {
    val (channel, text) = when (end.getString("outcome")) {
      "failed" -> CHANNEL_FAILED to
        if (end.has("error")) {
          context.getString(R.string.hostlink_failed_with, end.getString("error"))
        } else {
          context.getString(R.string.hostlink_failed)
        }
      "rate_limited" -> CHANNEL_USAGE_LIMIT to
        if (end.has("resetsAt")) {
          context.getString(
            R.string.hostlink_usage_limit_until, moment(context, end.getLong("resetsAt") * 1000),
          )
        } else {
          context.getString(R.string.hostlink_usage_limit)
        }
      else -> CHANNEL_FINISHED to context.getString(R.string.hostlink_finished)
    }
    val notification = NotificationCompat.Builder(context, channel)
      .setSmallIcon(R.drawable.hostlink_status)
      .setContentTitle(title)
      .setContentText(text)
      // An error can take more than the one line.
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setSubText(link.hostName)
      .setContentIntent(openApp(context, link))
      .setAutoCancel(true)
      .build()
    post(context, tag(link, threadId), TURN_END_ID, notification)
  }

  /** The time, with the day when it isn't today. */
  private fun moment(context: Context, ms: Long): String {
    val day = if (DateUtils.isToday(ms)) {
      0
    } else {
      DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_ABBREV_ALL
    }
    return DateUtils.formatDateTime(context, ms, DateUtils.FORMAT_SHOW_TIME or day)
  }

  /** Two computers can have a thread of the same id: one's data copied. */
  private fun tag(link: Link, threadId: String) = "${link.computer.id}/$threadId"

  /** Without the permission Android drops it; the app's settings say so. */
  private fun post(context: Context, tag: String?, id: Int, notification: Notification) {
    try {
      NotificationManagerCompat.from(context).notify(tag, id, notification)
    } catch (_: SecurityException) {
    }
  }

  /** On the threads of `link`, or whichever were shown last. */
  private fun openApp(context: Context, link: Link?): PendingIntent {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)!!
    return open(context, if (link == null) intent else intent.about(link.computer), link)
  }

  /** Intents that differ only in their extra need a request code each. */
  private fun open(context: Context, intent: Intent, link: Link?): PendingIntent =
    PendingIntent.getActivity(
      context,
      link?.computer?.id.hashCode(),
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  private fun oneLine(text: String): String {
    val flat = text.trim().replace(Regex("\\s+"), " ")
    return if (flat.length <= TITLE_CHARS) flat else flat.take(TITLE_CHARS).trimEnd() + "…"
  }
}
