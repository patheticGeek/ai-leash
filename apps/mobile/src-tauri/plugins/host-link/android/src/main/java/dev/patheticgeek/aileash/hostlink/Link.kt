package dev.patheticgeek.aileash.hostlink

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The phone's connection to the computer and what it last said. One per
 * process, kept alive by `LinkService`, whether or not a screen is open; the
 * screens read `state` and hear of changes through `onChange`.
 *
 * The messages are `@ai-leash/core/remote`'s (`HostMessage`,
 * `ClientMessage`); `applyHostMessage` there does to a state what `receive`
 * does here. Main thread only.
 */
@SuppressLint("StaticFieldLeak") // the application's context
internal object Link {
  enum class Phase(val id: String) {
    OFF("off"),
    /** The user picked a computer; its user may have to accept. */
    PAIRING("pairing"),
    CONNECTING("connecting"),
    CONNECTED("connected"),
    RETRYING("retrying"),
    /** Pairing failed, or the computer said no. It's up to the user again. */
    REFUSED("refused"),
  }

  private const val TAG = "HostLink"
  private const val PROTOCOL = 1

  /** Time to handle one message with the screen off. */
  private const val MESSAGE_AWAKE_MS = 5_000L

  private val main = Handler(Looper.getMainLooper())
  private lateinit var app: Context
  lateinit var store: LinkStore
    private set

  private var transport: Transport? = null

  /** Which attempt is current: a closed one's late calls are dropped. */
  private var attempt = 0
  private var retries = 0
  private val retry = Runnable { open() }

  /**
   * Whether the user just asked for this connection, so the computer may ask
   * its own. Until it's settled there's one try, and no asking again unseen.
   */
  private var isPairing = false

  var phase = Phase.OFF
    private set
  private var detail: String? = null
  private var retryAt: Long? = null
  private var host: JSONObject? = null
  private val threads = LinkedHashMap<String, JSONObject>()

  /** What waits on the user, oldest first, by request id. */
  private val prompts = LinkedHashMap<String, JSONObject>()

  var onChange: (() -> Unit)? = null

  fun init(context: Context) {
    if (::app.isInitialized) return
    app = context.applicationContext
    store = LinkStore(app)
    Notifications.createChannels(app)
  }

  val hostName: String
    get() = when {
      store.isDemo -> app.getString(R.string.hostlink_demo)
      else -> host?.optString("name")?.ifEmpty { null }
        ?: store.address
        ?: app.getString(R.string.hostlink_your_computer)
    }

  // --- connecting -----------------------------------------------------------

  /** Connects to what the store names, dropping the connection there is. */
  fun connect() {
    drop()
    clear()
    retries = 0
    isPairing = !store.isDemo
    phase = Phase.OFF // so that the service, up already or not, opens it
    LinkService.start(app)
  }

  /** The service is up: connect, unless that's already under way. */
  fun resume() {
    if (store.hasTarget && phase == Phase.OFF) open()
  }

  fun disconnect() {
    store.forget()
    drop()
    isPairing = false
    clear()
    setPhase(Phase.OFF)
    LinkService.stop(app)
  }

  /** The service is going away. */
  fun pause() {
    drop()
    isPairing = false
    setPhase(Phase.OFF)
  }

  /**
   * Something changed that makes it worth not waiting: a network, the user.
   * Not after a refusal: that would only be refused again, until the user
   * connects anew.
   */
  fun retryNow() {
    if (phase != Phase.RETRYING) return
    retries = 0
    open()
  }

  private fun open() {
    drop()
    val id = attempt
    fun onMain(block: () -> Unit) {
      main.post { if (id == attempt) block() }
    }
    Awake.hold(app, Backoff.CONNECT_TIMEOUT_MS)
    setPhase(if (isPairing) Phase.PAIRING else Phase.CONNECTING)
    val listener = object : Transport.Listener {
      override fun onOpen() = onMain { transport?.send(hello().toString()) }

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
        if (isPairing) failToPair(reason) else waitToRetry(reason)
      }
    }
    transport = if (store.isDemo) {
      DemoTransport(app, main, listener)
    } else {
      SocketTransport("ws://${store.address}/remote", listener)
    }
  }

  private fun drop() {
    main.removeCallbacks(retry)
    attempt++
    transport?.close()
    transport = null
  }

  private fun waitToRetry(reason: String) {
    val delay = Backoff.delayMs(retries++)
    setPhase(Phase.RETRYING, reason, System.currentTimeMillis() + delay)
    main.postDelayed(retry, delay)
  }

  private fun failToPair(reason: String) {
    isPairing = false
    val detail = if (host == null) {
      app.getString(R.string.hostlink_unreachable, store.address, reason)
    } else {
      app.getString(R.string.hostlink_pairing_lost, hostName)
    }
    setPhase(Phase.REFUSED, detail)
  }

  private fun hello() = JSONObject()
    .put("type", "hello")
    .put("protocol", PROTOCOL)
    .put("device", JSONObject().put("id", store.deviceId).put("name", Build.MODEL))
    .apply {
      store.token?.let { put("token", it) }
      if (isPairing) put("pair", true)
    }

  private fun setPhase(phase: Phase, detail: String? = null, retryAt: Long? = null) {
    this.phase = phase
    this.detail = detail
    this.retryAt = retryAt
    if (phase != Phase.OFF) Notifications.updateStatus(app)
    changed()
  }

  // --- messages -------------------------------------------------------------

  private fun receive(message: JSONObject) {
    when (message.getString("type")) {
      "pair_pending" -> {
        host = message.getJSONObject("host")
        setPhase(Phase.PAIRING)
      }
      "welcome" -> {
        isPairing = false
        retries = 0
        host = message.getJSONObject("host")
        if (message.has("token")) store.token = message.getString("token")
        setPhase(Phase.CONNECTED)
      }
      "refused" -> {
        drop()
        isPairing = false
        setPhase(Phase.REFUSED, message.optString("message"))
      }
      "snapshot" -> {
        threads.clear()
        message.getJSONArray("threads").objects().forEach { threads[it.getString("id")] = it }
        val waiting = message.getJSONArray("prompts").objects()
        val ids = waiting.map { it.requestId }.toSet()
        prompts.keys.filter { it !in ids }.forEach(::resolvePrompt)
        waiting.forEach(::addPrompt)
      }
      "thread" -> message.getJSONObject("thread").let { threads[it.getString("id")] = it }
      "thread_removed" -> threads.remove(message.getString("threadId"))
      "prompt" -> addPrompt(message.getJSONObject("prompt"))
      "prompt_resolved" -> resolvePrompt(message.getString("requestId"))
      "turn_finished" -> {
        val threadId = message.getString("threadId")
        // Reading along in the app is notice enough.
        if (!Takeover.isAppInFront()) {
          Notifications.showFinished(
            app, threadId, threadTitle(threadId), message.getString("outcome") == "failed",
          )
        }
      }
      // Anything else is a newer desktop's: nothing here depends on it.
    }
    changed()
  }

  /** @return whether it went out */
  fun send(message: JSONObject): Boolean {
    if (phase != Phase.CONNECTED || transport?.send(message.toString()) != true) return false
    // An answered prompt goes at once; if the answer got lost, the next
    // snapshot brings it back.
    if (message.getString("type").startsWith("answer_")) {
      resolvePrompt(message.getString("requestId"))
      changed()
    }
    return true
  }

  private fun addPrompt(prompt: JSONObject) {
    // A snapshot repeats those already known.
    if (prompts.put(prompt.requestId, prompt) != null) return
    Notifications.showPrompt(app, prompt.threadId, threadTitle(prompt.threadId), prompt)
    if (store.isTakeoverOn) Takeover.open(app)
  }

  private fun resolvePrompt(requestId: String) {
    val threadId = prompts.remove(requestId)?.threadId ?: return
    if (prompts.values.none { it.threadId == threadId }) {
      Notifications.cancelPrompt(app, threadId)
    }
  }

  private fun clear() {
    prompts.keys.toList().forEach(::resolvePrompt)
    threads.clear()
    host = null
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

  /** `LinkState` in `apps/mobile/src/link/hostLink.ts`. */
  fun state(): JSONObject = JSONObject()
    .put("phase", phase.id)
    .put("detail", detail ?: JSONObject.NULL)
    .put("retryAt", retryAt ?: JSONObject.NULL)
    .put("hasTarget", store.hasTarget)
    .put("isDemo", store.isDemo)
    .put("address", store.address ?: JSONObject.NULL)
    .put("host", host ?: JSONObject.NULL)
    .put("threads", JSONArray(threads.values))
    .put("prompts", JSONArray(prompts.values))
    .put("isTakeoverOn", store.isTakeoverOn)
    .put("found", Discovery.found())
    .put("access", Access.state(app))

  fun changed() {
    onChange?.invoke()
  }

  fun playDemo(event: String, delayMs: Long) {
    Awake.hold(app, delayMs + MESSAGE_AWAKE_MS)
    (transport as? DemoTransport)?.play(event, delayMs)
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

private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
