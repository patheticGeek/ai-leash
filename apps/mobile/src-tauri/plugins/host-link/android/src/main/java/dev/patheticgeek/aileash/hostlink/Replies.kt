package dev.patheticgeek.aileash.hostlink

import org.json.JSONObject
import java.util.UUID

/**
 * What a finished turn's notification says beside its title: the last thing the
 * agent said in it, if anything, and what the user has written back.
 */
internal data class Conversation(val said: String?, val sent: List<String> = emptyList()) {
  fun with(text: String) = copy(sent = sent + text)
}

/** A message written in a notification, until the computer has answered. */
internal class Reply(
  val threadId: String,
  /** Of the notification it was written in. */
  val title: String,
  val text: String,
  val askedAt: Long,
  /** As that notification had it, without this one. */
  val conversation: Conversation = Conversation(null),
) {
  /** The host API's, and never one of the page's (`hostTransport.ts`). */
  val id = "$PREFIX${UUID.randomUUID()}"
  private val clientId = UUID.randomUUID().toString()

  /** The same each time it's asked, so the computer doesn't do it twice. */
  fun request(): JSONObject = JSONObject()
    .put("type", "request")
    .put("id", id)
    .put("method", "threads.send")
    .put(
      "params",
      JSONObject().put("threadId", threadId).put("clientId", clientId).put("text", text),
    )

  companion object {
    const val PREFIX = "reply-"
  }
}

/**
 * The replies of one computer that it hasn't answered. They're asked again on a
 * new connection, and given up after a while without one.
 */
internal class Replies {
  private val waiting = LinkedHashMap<String, Reply>()

  val isEmpty: Boolean
    get() = waiting.isEmpty()

  fun add(reply: Reply) {
    waiting[reply.id] = reply
  }

  /**
   * @return the reply that a message from the computer answers, which is done
   * with, and what went wrong with it
   */
  fun answeredBy(text: String): Pair<Reply, String?>? {
    // Most of what a computer says is long, and none of ours.
    if (isEmpty || !text.contains(Reply.PREFIX)) return null
    val message = JSONObject(text)
    if (message.optString("type") != "response") return null
    val reply = waiting.remove(message.optString("id")) ?: return null
    val error = message.optJSONObject("error")?.optString("message")
    return reply to error
  }

  /** Those that may still be asked again, the rest given up. */
  fun askAgain(now: Long, onGivenUp: (Reply) -> Unit): List<Reply> {
    waiting.values.filter { now - it.askedAt > ASK_AGAIN_WITHIN_MS }.forEach {
      waiting.remove(it.id)
      onGivenUp(it)
    }
    return waiting.values.toList()
  }

  fun giveUp(onGivenUp: (Reply) -> Unit) {
    val all = waiting.values.toList()
    waiting.clear()
    all.forEach(onGivenUp)
  }

  companion object {
    /** As the page's requests (`hostTransport.ts`): how long one waits for a
     * lost connection to come back, */
    const val RECONNECT_WITHIN_MS = 60_000L

    /** and how long after it was asked it may be asked again, within what the
     * computer remembers of it. */
    const val ASK_AGAIN_WITHIN_MS = 4 * 60_000L
  }
}
