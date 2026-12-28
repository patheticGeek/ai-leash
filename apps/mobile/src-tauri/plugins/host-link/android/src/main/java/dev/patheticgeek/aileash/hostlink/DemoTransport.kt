package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.os.Handler
import org.json.JSONObject

/**
 * A made-up computer, to try the app without one: it says what
 * `assets/demo-host.json` says, in the real messages, so all that's above it
 * runs as it would. The browser build plays the same file
 * (`apps/mobile/src/link/browserLink.ts`). The host API of this computer is the
 * page's own (`demoHost.ts` there): none of its messages come here.
 */
internal class DemoTransport(
  context: Context,
  private val handler: Handler,
  private val listener: Transport.Listener,
) : Transport {
  private val script = JSONObject(
    context.assets.open("demo-host.json").bufferedReader().use { it.readText() },
  )
  private var isClosed = false
  private var asked = 0

  init {
    after(0) { listener.onOpen(null, null) }
  }

  override fun send(text: String): Boolean {
    val message = JSONObject(text)
    when (message.getString("type")) {
      "hello" -> play("hello", 0)
      "answer_permission" -> answered(message, "permission_answered")
      "answer_elicitation" -> answered(message, "question_answered")
      // A notification's reply: the page's own requests don't come here.
      "request" -> after(0) {
        val response = JSONObject().put("type", "response").put("id", message.getString("id"))
        listener.onMessage(response.put("result", JSONObject()).toString())
      }
    }
    return !isClosed
  }

  override fun close() {
    isClosed = true
  }

  /** Plays one of the script's `events`, or loses the connection (`drop`). */
  fun play(event: String, delayMs: Long) = after(delayMs) {
    if (event == "drop") {
      isClosed = true
      listener.onClosed("The demo dropped the connection")
      return@after
    }
    val messages = script.getJSONArray(event)
    for (i in 0 until messages.length()) {
      // A copy: an event can be played again.
      val message = JSONObject(messages.getJSONObject(i).toString())
      message.optJSONObject("prompt")?.getJSONObject("request")?.let {
        it.put("id", "${it.getString("id")}-${asked++}")
      }
      date(message)
      listener.onMessage(message.toString())
    }
  }

  private fun answered(message: JSONObject, event: String) {
    listener.onMessage(
      JSONObject()
        .put("type", "prompt_resolved")
        .put("requestId", message.getString("requestId"))
        .toString(),
    )
    play(event, ANSWERED_DELAY_MS)
  }

  /** The script's times are seconds from now. */
  private fun date(message: JSONObject) {
    val now = System.currentTimeMillis() / 1000
    val all = listOf("projects", "threads").flatMap { key ->
      val list = message.optJSONArray(key)
      (0 until (list?.length() ?: 0)).map { list!!.getJSONObject(it) }
    } + listOfNotNull(message.optJSONObject("thread"))
    for (item in all) {
      for (key in listOf("lastReplyAt", "runningSince", "updatedAt", "lastOpenedAt")) {
        if (!item.isNull(key)) item.put(key, now + item.getLong(key))
      }
    }
    if (message.has("resetsAt")) message.put("resetsAt", now + message.getLong("resetsAt"))
  }

  private fun after(delayMs: Long, block: () -> Unit) {
    handler.postDelayed({ if (!isClosed) block() }, delayMs)
  }

  private companion object {
    /** The agent "works" this long after an answer, then finishes. */
    const val ANSWERED_DELAY_MS = 5_000L
  }
}
