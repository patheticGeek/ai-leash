package dev.patheticgeek.aileash.hostlink

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.text.format.DateUtils
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import dev.patheticgeek.aileash.hostlink.Screens.about
import dev.patheticgeek.aileash.hostlink.Screens.aboutThread
import dev.patheticgeek.aileash.hostlink.Screens.resumingTakeover
import org.json.JSONObject

/**
 * The app's notifications: the ongoing one that the service runs behind, one
 * per thread that waits on the user, and one per thread for how its last turn
 * ended. Those two name the thread's computer, and open the app on that
 * thread. Each kind has a channel, so it can be silenced on its own in Android's
 * settings.
 */
internal object Notifications {
  const val STATUS_ID = 1
  private const val PROMPT_ID = 2
  private const val TURN_END_ID = 3

  /** Apart from `open`'s, whose intents differ from it only in their extras. */
  private const val RESUME_REQUEST = 1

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

  /** The ongoing one as it was last put up. */
  private var shownStatus: Status? = null

  /** For the service to run behind. */
  fun status(context: Context): Notification = build(context, Links.status)

  /** In its place and silently, and only when it says something else. */
  fun updateStatus(context: Context) {
    val status = Links.status
    if (status != shownStatus) post(context, null, STATUS_ID, build(context, status))
  }

  private fun build(context: Context, status: Status): Notification {
    shownStatus = status
    val text = status.text(
      { id, arg -> if (arg == null) context.getString(id) else context.getString(id, arg) },
      { DateUtils.formatDateTime(context, it, DateUtils.FORMAT_SHOW_TIME) },
    )
    val stop =
      if (status.connected > 0) R.string.hostlink_disconnect else R.string.hostlink_stop_trying
    return NotificationCompat.Builder(context, CHANNEL_CONNECTION)
      .setSmallIcon(R.drawable.hostlink_status)
      .setContentTitle(text)
      .setContentText(status.detail?.let(context::getString))
      .setContentIntent(openApp(context, null))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(false)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .apply {
        status.takeoverAction?.let {
          if (status.resumesInApp) {
            // Android lets a button open a screen only by itself, not through
            // the service.
            addAction(0, context.getString(it), resumeInApp(context))
          } else {
            val isPaused = status.isTakeoverOn == true
            addAction(it, LinkService.pauseTakeoverIntent(context, isPaused), context)
          }
        }
      }
      .addAction(stop, LinkService.disconnectIntent(context), context)
      .build()
  }

  private fun NotificationCompat.Builder.addAction(label: Int, intent: Intent, context: Context) =
    addAction(
      0,
      context.getString(label),
      PendingIntent.getService(context, 0, intent, PendingIntent.FLAG_IMMUTABLE),
    )

  /** One per thread, so a burst of requests makes one notification. */
  fun showPrompt(context: Context, link: Link, threadId: String, title: String, prompt: JSONObject) {
    val request = prompt.getJSONObject("request")
    val text = when (prompt.optString("kind")) {
      "permission" ->
        context.getString(R.string.hostlink_needs_permission, oneLine(request.getString("title")))
      "question" -> context.getString(R.string.hostlink_asked)
      else -> context.getString(R.string.hostlink_answer_on_computer)
    }
    val takeover = if (prompt.isAnswerable) {
      open(context, Takeover.intent(context, link.computer), link)
    } else {
      null
    }
    val notification = NotificationCompat.Builder(context, CHANNEL_PROMPTS)
      .setSmallIcon(R.drawable.hostlink_status)
      .setContentTitle(title)
      .setContentText(text)
      .setSubText(link.hostName)
      .setContentIntent(openThread(context, link, threadId))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .apply {
        if (takeover == null || !Links.takesOver(link.computer)) return@apply
        if (Takeover.opensInSight(context)) {
          setSilent(true)
        } else {
          setFullScreenIntent(takeover, true)
        }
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
    val isFinished = channel == CHANNEL_FINISHED
    val conversation = Conversation(if (isFinished) end.optText("reply") else null)
    val notification = turnEnd(context, link, threadId, title, channel, text)
      .say(context, title, conversation)
      .apply {
        if (isFinished) hideWhenLocked(context, link, title)
        if (isFinished && link.canSend == true) {
          addReply(context, link, threadId, title, conversation)
        }
      }
      .build()
    post(context, tag(link, threadId), TURN_END_ID, notification)
  }

  /** A reply went out: it shows under what the agent said. */
  fun replied(context: Context, link: Link, reply: Reply) {
    val text = context.getString(R.string.hostlink_finished)
    val conversation = reply.conversation.with(reply.text)
    val notification =
      turnEnd(context, link, reply.threadId, reply.title, CHANNEL_FINISHED, text)
        .say(context, reply.title, conversation)
        .hideWhenLocked(context, link, reply.title)
        .setOnlyAlertOnce(true)
        .apply {
          if (link.canSend == true) {
            addReply(context, link, reply.threadId, reply.title, conversation)
          }
        }
        .build()
    post(context, tag(link, reply.threadId), TURN_END_ID, notification)
  }

  /** It didn't: why, with what was written, to send again. */
  fun replyFailed(context: Context, link: Link, reply: Reply, why: String) {
    val text = context.getString(R.string.hostlink_reply_failed, why)
    val unsent = "$text\n\n${reply.text}"
    val before = reply.conversation
    val notification =
      turnEnd(context, link, reply.threadId, reply.title, CHANNEL_FINISHED, text)
        .apply {
          if (before.said != null) {
            say(context, reply.title, before.with(unsent))
          } else {
            say(context, reply.title, before)
            setStyle(NotificationCompat.BigTextStyle().bigText(unsent))
          }
          hideWhenLocked(context, link, reply.title)
          // Unless the computer has said no: it was offered to begin with.
          if (link.canSend != false) {
            addReply(context, link, reply.threadId, reply.title, before)
          }
        }
        .build()
    post(context, tag(link, reply.threadId), TURN_END_ID, notification)
  }

  fun cancelTurnEnd(context: Context, computerId: String, threadId: String) =
    NotificationManagerCompat.from(context).cancel("$computerId/$threadId", TURN_END_ID)

  private fun turnEnd(
    context: Context,
    link: Link,
    threadId: String,
    title: String,
    channel: String,
    text: String,
  ) = NotificationCompat.Builder(context, channel)
    .setSmallIcon(R.drawable.hostlink_status)
    .setContentTitle(title)
    .setContentText(text)
    // An error can take more than the one line.
    .setStyle(NotificationCompat.BigTextStyle().bigText(text))
    .setSubText(link.hostName)
    .setContentIntent(openThread(context, link, threadId))
    .setAutoCancel(true)

  /**
   * As a chat with the thread, when the agent said something: that, then the
   * user's answers. Else the notification keeps its own words, with the answers
   * under them.
   */
  private fun NotificationCompat.Builder.say(
    context: Context,
    title: String,
    conversation: Conversation,
  ): NotificationCompat.Builder {
    val (said, sent) = conversation
    if (said == null) {
      // The latest first.
      return setRemoteInputHistory(sent.reversed().toTypedArray<CharSequence>())
    }
    val now = System.currentTimeMillis()
    val you = Person.Builder().setName(context.getString(R.string.hostlink_you)).build()
    val style = NotificationCompat.MessagingStyle(you)
      .addMessage(said, now, Person.Builder().setName(title).build())
    // No sender: the user's own.
    sent.forEach { style.addMessage(it, now, null as Person?) }
    return setContentText(said).setStyle(style)
  }

  /**
   * On a locked screen, where the user's settings for notifications there hide
   * private content: only that the thread finished, not what was said.
   */
  private fun NotificationCompat.Builder.hideWhenLocked(
    context: Context,
    link: Link,
    title: String,
  ): NotificationCompat.Builder {
    val plain = NotificationCompat.Builder(context, CHANNEL_FINISHED)
      .setSmallIcon(R.drawable.hostlink_status)
      .setContentTitle(title)
      .setContentText(context.getString(R.string.hostlink_finished))
      .setSubText(link.hostName)
      .build()
    return setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(plain)
  }

  /** A field to write the next message in, which the service sends. */
  private fun NotificationCompat.Builder.addReply(
    context: Context,
    link: Link,
    threadId: String,
    title: String,
    conversation: Conversation,
  ) {
    val label = context.getString(R.string.hostlink_reply)
    val send = PendingIntent.getForegroundService(
      context,
      requestCode(link, threadId),
      LinkService.replyIntent(context, link.computer.id, threadId, title, conversation),
      // Android writes the reply into it.
      PendingIntent.FLAG_UPDATE_CURRENT or
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0,
    )
    addAction(
      NotificationCompat.Action.Builder(0, label, send)
        .addRemoteInput(RemoteInput.Builder(LinkService.KEY_REPLY).setLabel(label).build())
        .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
        .setShowsUserInterface(false)
        .build(),
    )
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

  /** On that thread. */
  private fun openThread(context: Context, link: Link, threadId: String): PendingIntent =
    PendingIntent.getActivity(
      context,
      requestCode(link, threadId),
      launchIntent(context).about(link.computer).aboutThread(threadId),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  /** Intents that differ only in their extras need one each. */
  private fun requestCode(link: Link, threadId: String) = tag(link, threadId).hashCode()

  /** Two computers can have a thread of the same id: one's data copied. */
  private fun tag(link: Link, threadId: String) = "${link.computer.id}/$threadId"

  /** Without the permission Android drops it; the app's settings say so. */
  private fun post(context: Context, tag: String?, id: Int, notification: Notification) {
    try {
      NotificationManagerCompat.from(context).notify(tag, id, notification)
    } catch (_: SecurityException) {
    }
  }

  private fun launchIntent(context: Context): Intent =
    context.packageManager.getLaunchIntentForPackage(context.packageName)!!

  private fun resumeInApp(context: Context): PendingIntent =
    PendingIntent.getActivity(
      context,
      RESUME_REQUEST,
      launchIntent(context).resumingTakeover(),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  /** On the threads of `link`, or whichever were shown last. */
  private fun openApp(context: Context, link: Link?): PendingIntent {
    val intent = launchIntent(context)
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
