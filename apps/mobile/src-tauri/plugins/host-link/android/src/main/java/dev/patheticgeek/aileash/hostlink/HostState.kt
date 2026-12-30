package dev.patheticgeek.aileash.hostlink

import org.json.JSONArray
import org.json.JSONObject

/**
 * What a computer last said: `RemoteState` in `@ai-leash/core/remote`, whose
 * `applyHostMessage` does what `apply` does here. It's kept as it came, with
 * whatever a newer computer adds; the screens make sense of it (`read.ts`).
 *
 * @param onAsked a prompt that's new
 * @param onSettled nothing in this thread waits on the user any more
 */
internal class HostState(
  private val onAsked: (prompt: JSONObject) -> Unit,
  private val onSettled: (threadId: String) -> Unit,
) {
  var projects = JSONArray()
    private set

  /** What of the host API it has, by name: null without any, as when it can't
   * be reached encrypted. */
  private var methods: JSONArray? = null
  private var topics: JSONArray? = null

  /** What its user lets this phone do. Null when it doesn't say. */
  private var access: JSONObject? = null
  private val threads = LinkedHashMap<String, JSONObject>()

  /** What waits on the user, oldest first, by request id. */
  private val prompts = LinkedHashMap<String, JSONObject>()

  /** @return false for a type this app doesn't know, which changes nothing */
  fun apply(message: JSONObject): Boolean {
    when (message.getString("type")) {
      // The rest of a welcome is `Link`'s.
      "welcome" -> {
        methods = message.optJSONArray("methods")
        topics = message.optJSONArray("topics")
        access = message.optJSONObject("access")
      }
      "access" -> access = message.getJSONObject("access")
      "snapshot" -> {
        // Older ones don't send them.
        projects = message.optJSONArray("projects") ?: JSONArray()
        threads.clear()
        message.getJSONArray("threads").objects().forEach(::putThread)
        val waiting = message.getJSONArray("prompts").objects().filter { it.isReadable }
        val ids = waiting.map { it.requestId }.toSet()
        prompts.keys.filter { it !in ids }.forEach(::resolve)
        waiting.forEach(::ask)
      }
      "projects" -> projects = message.getJSONArray("projects")
      "thread" -> putThread(message.getJSONObject("thread"))
      "thread_removed" -> threads.remove(message.getString("threadId"))
      "prompt" -> message.getJSONObject("prompt").let { if (it.isReadable) ask(it) }
      "prompt_resolved" -> resolve(message.getString("requestId"))
      else -> return false
    }
    return true
  }

  fun resolve(requestId: String) {
    val threadId = prompts.remove(requestId)?.threadId ?: return
    if (prompts.values.none { it.threadId == threadId }) onSettled(threadId)
  }

  fun resolveAll() = prompts.keys.toList().forEach(::resolve)

  fun clear() {
    resolveAll()
    projects = JSONArray()
    methods = null
    topics = null
    access = null
    threads.clear()
  }

  fun thread(id: String): JSONObject? = threads[id]

  /**
   * Whether this phone may send a message there: `whyNot` of `threads.send` in
   * the page's `access.ts`. Null until the computer has said.
   */
  val canSend: Boolean?
    get() {
      val all = methods ?: return null
      val isThere = (0 until all.length()).any { all.optString(it) == "threads.send" }
      return isThere && access?.optString("level") == "read_write"
    }

  /** Into a `ComputerLink` of `apps/mobile/src/link/hostLink.ts`. */
  fun putInto(link: JSONObject): JSONObject = link
    .put("projects", projects)
    .put("threads", JSONArray(threads.values))
    .put("prompts", JSONArray(prompts.values))
    .put("methods", methods ?: JSONObject.NULL)
    .put("topics", topics ?: JSONObject.NULL)
    .put("access", access ?: JSONObject.NULL)

  private fun putThread(thread: JSONObject) {
    threads[thread.getString("id")] = thread
  }

  private fun ask(prompt: JSONObject) {
    // A snapshot repeats those already known.
    if (prompts.put(prompt.requestId, prompt) == null) onAsked(prompt)
  }
}

internal val JSONObject.requestId: String
  get() = getJSONObject("request").getString("id")

/** The thread a prompt shows under: a sub-agent's is its owner's. */
internal val JSONObject.threadId: String
  get() = getJSONObject("request").let { it.optText("ownerThreadId") ?: it.getString("threadId") }

/** A prompt of any kind says at least what it's about. */
private val JSONObject.isReadable: Boolean
  get() = optJSONObject("request").let { it != null && it.has("id") && it.has("threadId") }

/** Whether the phone can show a prompt. A newer computer's may be of a kind
 * that has to be answered there. */
internal val JSONObject.isAnswerable: Boolean
  get() = optString("kind") in setOf("permission", "question")

/** `optString` turns a JSON null into "null". */
internal fun JSONObject.optText(key: String): String? =
  if (isNull(key)) null else getString(key).ifBlank { null }

internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
