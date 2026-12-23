package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The connection to one computer and what that last said. `Links` holds them
 * all.
 *
 * The messages are `@ai-leash/core/remote`'s (`HostMessage`,
 * `ClientMessage`); `applyHostMessage` there does to a state what `receive`
 * does here. Main thread only.
 */
internal class Link(private val app: Context, var computer: Computer) {
  enum class Phase(val id: String) {
    OFF("off"),
    CONNECTING("connecting"),
    /** The computer's user is being asked to accept this phone. */
    PAIRING("pairing"),
    CONNECTED("connected"),
    RETRYING("retrying"),
    /** Pairing failed, or the computer said no. It's up to the user again. */
    REFUSED("refused"),
  }

  private val main = Handler(Looper.getMainLooper())
  private var transport: Transport? = null

  /** Which attempt is current: a closed one's late calls are dropped. */
  private var attempt = 0
  private var retries = 0

  /** Held while an attempt is under way. */
  private val awake = Awake.lock(app)

  /**
   * Whether the user just asked for this connection, so the computer may ask
   * its own. Until it's settled there's one try, and no asking again unseen.
   */
  private var isPairing = false

  var phase = Phase.OFF
    private set
  private var detail: String? = null

  /** When it's tried again, while `RETRYING`: in epoch ms, */
  var retryAt: Long? = null
    private set

  /** and in `SystemClock.elapsedRealtime`, which nobody can set. */
  var dueAt: Long? = null
    private set

  private var projects = JSONArray()
  private val threads = LinkedHashMap<String, JSONObject>()

  /** What waits on the user, oldest first, by request id. */
  private val prompts = LinkedHashMap<String, JSONObject>()

  val hostName: String
    get() = computer.name ?: when {
      computer.isDemo -> app.getString(R.string.hostlink_demo)
      else -> computer.address
    }

  // --- connecting -----------------------------------------------------------

  /** The user picked this computer: `resume` connects to it anew. */
  fun startOver() {
    pause()
    clear()
    retries = 0
    isPairing = !computer.isDemo
  }

  /** The service is up: connect, unless that's already under way. */
  fun resume() {
    if (phase == Phase.OFF) open()
  }

  fun pause() {
    drop()
    isPairing = false
    // Nobody can answer them now; the next snapshot brings them back.
    prompts.keys.toList().forEach(::resolvePrompt)
    phase = Phase.OFF
    detail = null
    retryAt = null
    dueAt = null
  }

  /** For good. */
  fun close() {
    pause()
    clear()
  }

  /**
   * Something changed that makes it worth not waiting: a network, the user.
   * Not after a refusal: that would only be refused again, until the user
   * connects anew.
   */
  fun retryNow() {
    // An attempt already under way may have begun before the change.
    retries = 0
    if (phase == Phase.RETRYING) open()
  }

  /** The wait is over, unless it was given up meanwhile. */
  fun retryIfDue(now: Long) {
    if (dueAt.let { it != null && it <= now }) open()
  }

  private fun open() {
    drop()
    val id = attempt
    fun onMain(block: () -> Unit) {
      main.post { if (id == attempt) block() }
    }
    awake.acquire(Backoff.CONNECT_TIMEOUT_MS)
    setPhase(Phase.CONNECTING)
    val listener = object : Transport.Listener {
      override fun onOpen(hostId: String?) = onMain { transport?.send(hello(hostId).toString()) }

      override fun onMessage(text: String) = onMain {
        Awake.hold(app, MESSAGE_AWAKE_MS)
        try {
          receive(JSONObject(text))
        } catch (e: JSONException) {
          Log.w(TAG, "Not a message this app reads", e)
        }
      }

      override fun onClosed(reason: String) = onMain {
        transport = null
        // One it's paired with may just be off right now.
        val isWorthRetrying =
          !isPairing || (phase == Phase.CONNECTING && !Links.isAdding(this@Link))
        isPairing = false
        if (isWorthRetrying) waitToRetry(reason) else failToPair(reason)
      }
    }
    transport = if (computer.isDemo) {
      DemoTransport(app, main, listener)
    } else {
      SocketTransport("ws://${computer.address}/remote", listener)
    }
  }

  private fun drop() {
    attempt++
    transport?.close()
    transport = null
    awake.release()
  }

  private fun waitToRetry(reason: String) {
    val delay = Backoff.delayMs(retries++)
    setPhase(Phase.RETRYING, reason, delay)
  }

  private fun failToPair(reason: String) {
    val detail = if (phase == Phase.PAIRING) {
      app.getString(R.string.hostlink_pairing_lost, hostName)
    } else {
      app.getString(R.string.hostlink_unreachable, computer.address, reason)
    }
    setPhase(Phase.REFUSED, detail)
  }

  private fun hello(hostId: String?) = JSONObject()
    .put("type", "hello")
    .put("protocol", PROTOCOL)
    .put(
      "device",
      JSONObject()
        .put("id", DeviceId.of(Links.store.deviceSecret, hostId))
        .put("name", Build.MODEL),
    )
    .apply {
      computer.token?.let { put("token", it) }
      if (isPairing) put("pair", true)
    }

  /** @param retryIn ms until `Links` has it tried again */
  private fun setPhase(phase: Phase, detail: String? = null, retryIn: Long? = null) {
    this.phase = phase
    this.detail = detail
    retryAt = retryIn?.let { System.currentTimeMillis() + it }
    dueAt = retryIn?.let { SystemClock.elapsedRealtime() + it }
    if (phase != Phase.CONNECTING) awake.release()
    Links.phaseChanged()
  }

  // --- messages -------------------------------------------------------------

  private fun receive(message: JSONObject) {
    when (message.getString("type")) {
      "pair_pending" -> {
        computer = computer.copy(name = message.getJSONObject("host").getString("name"))
        setPhase(Phase.PAIRING)
      }
      "welcome" -> {
        isPairing = false
        retries = 0
        val host = message.getJSONObject("host")
        computer = computer.copy(
          name = host.getString("name"),
          hostId = host.optText("id") ?: computer.hostId,
          token = message.optText("token") ?: computer.token,
        )
        Links.keep(this)
        setPhase(Phase.CONNECTED)
      }
      "refused" -> {
        drop()
        isPairing = false
        clear()
        setPhase(Phase.REFUSED, message.optString("message"))
      }
      "snapshot" -> {
        // Older ones don't send them.
        projects = message.optJSONArray("projects") ?: JSONArray()
        threads.clear()
        message.getJSONArray("threads").objects().forEach { threads[it.getString("id")] = it }
        val waiting = message.getJSONArray("prompts").objects()
        val ids = waiting.map { it.requestId }.toSet()
        prompts.keys.filter { it !in ids }.forEach(::resolvePrompt)
        waiting.forEach(::addPrompt)
      }
      "projects" -> projects = message.getJSONArray("projects")
      "thread" -> message.getJSONObject("thread").let { threads[it.getString("id")] = it }
      "thread_removed" -> threads.remove(message.getString("threadId"))
      "prompt" -> addPrompt(message.getJSONObject("prompt"))
      "prompt_resolved" -> resolvePrompt(message.getString("requestId"))
      "turn_finished" -> {
        val threadId = message.getString("threadId")
        // Reading along in the app is notice enough.
        if (!Takeover.isAppInFront() || !Links.isCurrent(this)) {
          Notifications.showTurnEnd(app, this, threadId, threadTitle(threadId), message)
        }
      }
      // Anything else is a newer desktop's: nothing here depends on it.
    }
    Links.changed()
  }

  /** @return whether it went out */
  fun send(message: JSONObject): Boolean {
    if (phase != Phase.CONNECTED || transport?.send(message.toString()) != true) return false
    // An answered prompt goes at once; if the answer got lost, the next
    // snapshot brings it back.
    if (message.getString("type").startsWith("answer_")) {
      resolvePrompt(message.getString("requestId"))
      Links.changed()
    }
    return true
  }

  private fun addPrompt(prompt: JSONObject) {
    // A snapshot repeats those already known.
    if (prompts.put(prompt.requestId, prompt) != null) return
    Notifications.showPrompt(app, this, prompt.threadId, threadTitle(prompt.threadId), prompt)
    if (Links.takesOver(computer)) Takeover.open(app, computer)
  }

  private fun resolvePrompt(requestId: String) {
    val threadId = prompts.remove(requestId)?.threadId ?: return
    if (prompts.values.none { it.threadId == threadId }) {
      Notifications.cancelPrompt(app, this, threadId)
    }
  }

  private fun clear() {
    prompts.keys.toList().forEach(::resolvePrompt)
    projects = JSONArray()
    threads.clear()
  }

  /** As the desktop's notifications name a thread. */
  private fun threadTitle(threadId: String): String {
    val thread = threads[threadId]
    val title = thread?.optText("title") ?: thread?.optText("projectName")
      ?: app.getString(R.string.hostlink_new_thread)
    return if (thread == null || thread.isNull("taskNumber")) title
    else app.getString(R.string.hostlink_task_title, thread.getInt("taskNumber"), title)
  }

  // --- the screens ----------------------------------------------------------

  /** `ComputerLink` in `apps/mobile/src/link/hostLink.ts`. */
  fun state(): JSONObject = JSONObject()
    .put("id", computer.id)
    .put("address", computer.address)
    .put("hostId", computer.hostId ?: JSONObject.NULL)
    .put("isDemo", computer.isDemo)
    .put("name", hostName)
    .put("phase", phase.id)
    .put("detail", detail ?: JSONObject.NULL)
    .put("retryAt", retryAt ?: JSONObject.NULL)
    .put("isTakeoverOn", computer.isTakeoverOn)
    .put("projects", projects)
    .put("threads", JSONArray(threads.values))
    .put("prompts", JSONArray(prompts.values))

  fun playDemo(event: String, delayMs: Long) {
    Awake.hold(app, delayMs + MESSAGE_AWAKE_MS)
    (transport as? DemoTransport)?.play(event, delayMs)
  }

  private companion object {
    const val TAG = "HostLink"
    const val PROTOCOL = 1

    /** Time to handle one message with the screen off. */
    const val MESSAGE_AWAKE_MS = 5_000L
  }
}

internal val JSONObject.requestId: String
  get() = getJSONObject("request").getString("id")

/** The thread a prompt shows under: a sub-agent's is its owner's. */
internal val JSONObject.threadId: String
  get() = getJSONObject("request").let { it.optText("ownerThreadId") ?: it.getString("threadId") }

/** `optString` turns a JSON null into "null". */
internal fun JSONObject.optText(key: String): String? =
  if (isNull(key)) null else getString(key).ifBlank { null }

internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
