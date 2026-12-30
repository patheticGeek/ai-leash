package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import org.json.JSONException
import org.json.JSONObject

/**
 * The connection to one computer and what that last said. `Links` holds them
 * all.
 *
 * The messages are `@ai-leash/core/remote`'s (`HostMessage`,
 * `ClientMessage`). `HostState` has what they add up to. Those of the host API
 * are the page's own business, and go through unread. Main thread only.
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

  /** What this attempt's computer showed: pinned once it says welcome. */
  private var certificate: String? = null

  var phase = Phase.OFF
    private set
  private var detail: String? = null

  /** Whose update a refused connection waits for. */
  private var outdated: Protocol.Outdated? = null

  /** The newest version of the messages it knows: it can be above this app's,
   * and the two still have one in common. */
  private var protocol: Int? = null

  /** When it's tried again, while `RETRYING`: in epoch ms, */
  var retryAt: Long? = null
    private set

  /** and in `SystemClock.elapsedRealtime`, which nobody can set. */
  var dueAt: Long? = null
    private set

  private val hostState = HostState(::onAsked) { Notifications.cancelPrompt(app, this, it) }

  /** What was written in notifications and isn't answered yet. */
  private val replies = Replies()

  /** Without a connection for so long, they're given up. */
  private val giveUpReplies = Runnable { if (phase != Phase.CONNECTED) failReplies(unreachable()) }

  /** Null while the computer hasn't said. */
  val canSend: Boolean?
    get() = hostState.canSend

  val hostName: String
    get() = computer.name ?: when {
      computer.isDemo -> app.getString(R.string.hostlink_demo)
      else -> computer.address
    }

  // --- connecting -----------------------------------------------------------

  /** The user picked this computer: `resume` connects to it anew. */
  fun startOver() {
    pause()
    hostState.clear()
    retries = 0
    isPairing = !computer.isDemo
  }

  /** The service is up: connect, unless that's already under way. */
  fun resume() {
    if (phase == Phase.OFF) open()
  }

  fun pause() {
    // Nothing will send them now.
    failReplies(unreachable())
    drop()
    isPairing = false
    // Nobody can answer them now; the next snapshot brings them back.
    hostState.resolveAll()
    phase = Phase.OFF
    detail = null
    outdated = null
    retryAt = null
    dueAt = null
  }

  /** For good. */
  fun close() {
    pause()
    hostState.clear()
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

  /** The user is back: either app may be updated by now. */
  fun retryOutdated() {
    if (outdated != null) open()
  }

  /** The wait is over, unless it was given up meanwhile. */
  fun retryIfDue(now: Long) {
    if (dueAt.let { it != null && it <= now }) open()
  }

  private fun open() {
    drop()
    if (computer.isFromBeforeEncryption) isPairing = true
    val id = attempt
    fun onMain(block: () -> Unit) {
      main.post { if (id == attempt) block() }
    }
    awake.acquire(Backoff.CONNECT_TIMEOUT_MS)
    setPhase(Phase.CONNECTING)
    val listener = object : Transport.Listener {
      override fun onOpen(hostId: String?, certificate: String?) = onMain {
        this@Link.certificate = certificate
        transport?.send(hello(hostId).toString())
      }

      override fun onMessage(text: String) = onMain {
        if (onAnswered(text)) return@onMain
        if (Protocol.isForPageUnread(text)) return@onMain Links.passOn(this@Link, text)
        Awake.hold(app, MESSAGE_AWAKE_MS)
        try {
          val message = JSONObject(text)
          if (Protocol.isForPage(message.getString("type"))) Links.passOn(this@Link, text)
          else receive(message)
        } catch (e: JSONException) {
          Log.w(TAG, "Not a message this app reads", e)
        }
      }

      override fun onWrongCertificate() = onMain {
        refuse(app.getString(R.string.hostlink_wrong_certificate, hostName))
      }

      override fun onComputerTooOld() = onMain { refuse(Protocol.Outdated.COMPUTER) }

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
      SocketTransport(computer.address, computer.certificate, listener)
    }
  }

  private fun drop() {
    attempt++
    transport?.close()
    transport = null
    certificate = null
    awake.release()
  }

  private fun waitToRetry(reason: String) {
    if (!replies.isEmpty) giveUpRepliesLater()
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

  private fun hello(hostId: String?) = Protocol.hello(
    DeviceId.of(Links.store.deviceSecret, hostId, certificate),
    Build.MODEL,
    app.packageManager.getPackageInfo(app.packageName, 0).versionName,
    computer.token.takeUnless { computer.isFromBeforeEncryption },
    isPairing,
  )

  /** @param retryIn ms until `Links` has it tried again */
  private fun setPhase(
    phase: Phase,
    detail: String? = null,
    retryIn: Long? = null,
    outdated: Protocol.Outdated? = null,
  ) {
    this.phase = phase
    this.detail = detail
    this.outdated = outdated
    retryAt = retryIn?.let { System.currentTimeMillis() + it }
    dueAt = retryIn?.let { SystemClock.elapsedRealtime() + it }
    if (phase != Phase.CONNECTING) awake.release()
    Links.phaseChanged()
  }

  /** The computer said no, or can't be talked to: nothing tries again by itself. */
  private fun refuse(detail: String, outdated: Protocol.Outdated? = null) {
    drop()
    isPairing = false
    // While it still knows what the threads are.
    failReplies(detail)
    hostState.clear()
    setPhase(Phase.REFUSED, detail, outdated = outdated)
  }

  private fun refuse(outdated: Protocol.Outdated) =
    refuse(app.getString(outdated.text, hostName), outdated)

  // --- messages -------------------------------------------------------------

  private fun receive(message: JSONObject) {
    when (val type = message.getString("type")) {
      "pair_pending" -> {
        computer = computer.copy(name = message.getJSONObject("host").getString("name"))
        setPhase(Phase.PAIRING)
      }
      "welcome" -> {
        Protocol.outdatedIn(message)?.let { return refuse(it) }
        isPairing = false
        retries = 0
        protocol = message.getInt("protocol")
        hostState.apply(message)
        val host = message.getJSONObject("host")
        computer = computer.copy(
          name = host.getString("name"),
          hostId = host.optText("id") ?: computer.hostId,
          certificate = certificate ?: computer.certificate,
          token = message.optText("token") ?: computer.token,
        )
        Links.keep(this)
        setPhase(Phase.CONNECTED)
        main.removeCallbacks(giveUpReplies)
        replies.askAgain(SystemClock.elapsedRealtime()) { failed(it, unreachable()) }
          .forEach { transport?.send(it.request().toString()) }
      }
      "refused" -> {
        // The user said no to the one request such a pairing is worth.
        if (computer.isFromBeforeEncryption && message.optString("reason") == "declined") {
          computer = computer.copy(token = null)
          Links.keep(this)
        }
        val outdated = Protocol.outdatedBy(message.optString("reason"))
        if (outdated != null) refuse(outdated) else refuse(message.optString("message"))
      }
      "turn_finished" -> {
        val threadId = message.getString("threadId")
        // Reading along in the app is notice enough.
        if (!Takeover.isAppInFront() || !Links.isCurrent(this)) {
          Notifications.showTurnEnd(app, this, threadId, threadTitle(threadId), message)
        }
      }
      // Anything else is a newer desktop's: nothing here depends on it.
      else -> if (!hostState.apply(message) && noted.size < MOST_NOTED && noted.add(type)) {
        Log.d(TAG, "Ignored a message of type $type")
      }
    }
    Links.changed()
  }

  /** @return whether it went out */
  fun send(message: JSONObject): Boolean {
    if (phase != Phase.CONNECTED || transport?.send(message.toString()) != true) return false
    // An answered prompt goes at once; if the answer got lost, the next
    // snapshot brings it back.
    if (message.getString("type").startsWith("answer_")) {
      hostState.resolve(message.getString("requestId"))
      Links.changed()
    }
    return true
  }

  // --- replies --------------------------------------------------------------

  /**
   * Sends what was written in the notification of a thread, once it can.
   *
   * @param title the notification's, which may be all there is to know of the
   * thread in a process that was just started
   */
  fun reply(threadId: String, title: String, text: String, conversation: Conversation) {
    val reply = Reply(threadId, title, text, SystemClock.elapsedRealtime(), conversation)
    replies.add(reply)
    // The phone may be asleep but for this.
    Awake.hold(app, Replies.RECONNECT_WITHIN_MS)
    if (phase == Phase.CONNECTED) {
      // If it doesn't go out, the next connection takes it.
      transport?.send(reply.request().toString())
    } else {
      giveUpRepliesLater()
      retryNow()
    }
  }

  private fun giveUpRepliesLater() {
    main.removeCallbacks(giveUpReplies)
    main.postDelayed(giveUpReplies, Replies.RECONNECT_WITHIN_MS)
  }

  /** @return whether it was the answer to a reply, which the page needn't hear */
  private fun onAnswered(text: String): Boolean {
    val (reply, error) = try {
      replies.answeredBy(text)
    } catch (e: JSONException) {
      null
    } ?: return false
    if (error == null) {
      Notifications.replied(app, this, reply)
    } else {
      failed(reply, error)
    }
    return true
  }

  private fun failed(reply: Reply, why: String) = Notifications.replyFailed(app, this, reply, why)

  private fun failReplies(why: String) {
    main.removeCallbacks(giveUpReplies)
    replies.giveUp { failed(it, why) }
  }

  private fun unreachable() = app.getString(R.string.hostlink_reply_unreachable, hostName)

  private fun onAsked(prompt: JSONObject) {
    Notifications.showPrompt(app, this, prompt.threadId, threadTitle(prompt.threadId), prompt)
    if (prompt.isAnswerable && Links.takesOver(computer)) Takeover.open(app, computer)
  }

  /** As the desktop's notifications name a thread. */
  private fun threadTitle(threadId: String): String {
    val thread = hostState.thread(threadId)
    val title = thread?.optText("title") ?: thread?.optText("projectName")
      ?: app.getString(R.string.hostlink_new_thread)
    return if (thread == null || thread.isNull("taskNumber")) title
    else app.getString(R.string.hostlink_task_title, thread.getInt("taskNumber"), title)
  }

  // --- the screens ----------------------------------------------------------

  /** `ComputerLink` in `apps/mobile/src/link/hostLink.ts`. */
  fun state(): JSONObject = hostState.putInto(JSONObject())
    .put("id", computer.id)
    .put("address", computer.address)
    .put("hostId", computer.hostId ?: JSONObject.NULL)
    .put("isDemo", computer.isDemo)
    .put("name", hostName)
    .put("phase", phase.id)
    .put("isEncrypted", certificate != null)
    .put("detail", detail ?: JSONObject.NULL)
    .put("outdated", outdated?.id ?: JSONObject.NULL)
    .put("retryAt", retryAt ?: JSONObject.NULL)
    .put("protocols", protocols() ?: JSONObject.NULL)
    .put("isTakeoverOn", computer.isTakeoverOn)

  /** `ProtocolVersions` in `packages/core/src/remote/protocol.ts`. */
  private fun protocols() = protocol?.let {
    JSONObject().put("phone", Protocol.NEWEST).put("computer", it)
  }

  fun playDemo(event: String, delayMs: Long) {
    Awake.hold(app, delayMs + MESSAGE_AWAKE_MS)
    (transport as? DemoTransport)?.play(event, delayMs)
  }

  private companion object {
    const val TAG = "HostLink"

    /** The types it said were ignored: each once. A computer could make up any
     * number of them. */
    val noted = mutableSetOf<String>()
    const val MOST_NOTED = 50

    /** Time to handle one message with the screen off. */
    const val MESSAGE_AWAKE_MS = 5_000L
  }
}
