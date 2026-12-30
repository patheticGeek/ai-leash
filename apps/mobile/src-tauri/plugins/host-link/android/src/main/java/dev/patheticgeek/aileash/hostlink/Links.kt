package dev.patheticgeek.aileash.hostlink

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

/**
 * The phone's computers, with a connection to each at once. One per process,
 * kept alive by `LinkService`, whether or not a screen is open; the screens
 * read `state` and hear of changes through `onChange`. Main thread only.
 */
@SuppressLint("StaticFieldLeak") // the application's context
internal object Links {
  private lateinit var app: Context
  lateinit var store: LinkStore
    private set
  private lateinit var clock: RetryClock
  private lateinit var kept: KeptCopies

  /** One thread, so what's written and then forgotten stays in that order. */
  private val disk = Executors.newSingleThreadExecutor()

  /** Those it's paired with, by `Computer.id`, in the order they were added. */
  private val links = LinkedHashMap<String, Link>()

  /** The one the user is adding: kept once it says welcome. */
  private var adding: Link? = null

  /**
   * How the user turned the distraction killer on, while Android doesn't allow
   * all it needs: the screens ask for that, and it's done once they have it.
   */
  private var askedTakeover: (() -> Unit)? = null

  var onChange: (() -> Unit)? = null

  /** A computer's message for the page (`Protocol.isForPage`), as it came. */
  var onMessage: ((computerId: String, text: String) -> Unit)? = null

  fun init(context: Context) {
    if (::app.isInitialized) return
    app = context.applicationContext
    store = LinkStore(app)
    kept = KeptCopies(File(app.cacheDir, "kept"))
    clock = RetryClock(app) {
      val now = SystemClock.elapsedRealtime()
      all.forEach { it.retryIfDue(now) }
    }
    store.computers.forEach { links[it.id] = Link(app, it) }
    Notifications.createChannels(app)
  }

  /** For the ongoing notification. */
  val status: Status
    get() = Status.of(
      links.values.count { it.phase == Link.Phase.CONNECTED },
      links.values.mapNotNull { it.retryAt },
      System.currentTimeMillis(),
      if (links.values.any { it.computer.isTakeoverOn }) !store.isTakeoverPaused else null,
      Access.allowsTakeover(app),
    )

  private val all: List<Link>
    get() = links.values + listOfNotNull(adding)

  /** Whether there's anything to keep the service up for. */
  val isEmpty: Boolean
    get() = all.isEmpty()

  /** The one the screens show. */
  val current: Link?
    get() = links[store.currentId] ?: links.values.firstOrNull()

  fun isCurrent(link: Link) = link === current

  fun isAdding(link: Link) = link === adding

  /** Whether the phone has that computer. */
  fun has(id: String) = id in links

  /** Reads or writes what's kept of the computers, off the main thread. */
  fun onDisk(work: KeptCopies.() -> Unit) = disk.execute { kept.work() }

  // --- the user's -----------------------------------------------------------

  /** Asks the computer at `address` to pair, unless they know each other. */
  fun connect(address: String) = connect(
    links.values.find { !it.computer.isDemo && it.computer.address == address },
    Computer(UUID.randomUUID().toString(), address),
  )

  fun connectDemo() =
    connect(links[Computer.DEMO_ID], Computer(Computer.DEMO_ID, "", isDemo = true))

  private fun connect(known: Link?, new: Computer) {
    adding?.close()
    adding = null
    val link = known ?: Link(app, new).also { adding = it }
    if (known != null) store.currentId = known.computer.id
    // Also one that's connected: the computer hears that the user picked it.
    link.startOver()
    LinkService.start(app)
    phaseChanged()
  }

  fun cancelAdding() {
    val link = adding ?: return
    adding = null
    link.close()
    settle()
  }

  /** Forgets a computer. It still knows this phone, until its user removes that there. */
  fun remove(id: String) {
    val link = links.remove(id) ?: return
    link.close()
    onDisk { forget(id) }
    save()
    settle()
  }

  fun show(id: String) {
    if (id !in links) return
    store.currentId = id
    changed()
  }

  /** On, it also ends the pause: the user wants it to work now. */
  fun setTakeover(id: String, isOn: Boolean) = changeTakeover(isOn) {
    val link = links[id] ?: return@changeTakeover
    link.computer = link.computer.copy(isTakeoverOn = isOn)
    save()
    if (isOn) store.isTakeoverPaused = false
  }

  /** For all of them at once; each keeps what it's set to. */
  fun setTakeoverPaused(isPaused: Boolean) =
    changeTakeover(!isPaused) { store.isTakeoverPaused = isPaused }

  private fun changeTakeover(isOn: Boolean, change: () -> Unit) {
    val mustAsk = isOn && !Access.allowsTakeover(app)
    askedTakeover = if (mustAsk) change else null
    if (!mustAsk) change()
    phaseChanged()
  }

  fun cancelTakeoverAsk() {
    askedTakeover = null
    changed()
  }

  /** Back from Android's settings, perhaps. */
  fun checkAccess() {
    if (Access.allowsTakeover(app)) {
      askedTakeover?.invoke()
      askedTakeover = null
    }
    phaseChanged()
  }

  fun takesOver(computer: Computer) = computer.isTakeoverOn && !store.isTakeoverPaused

  /** @return whether it went out */
  fun send(id: String, message: JSONObject) = links[id]?.send(message) == true

  /** What the user wrote in a thread's notification. */
  fun reply(
    id: String,
    threadId: String,
    title: String,
    text: String,
    conversation: Conversation,
  ) {
    val link = links[id]
    // The computer was removed: nothing left to answer.
    if (link == null) Notifications.cancelTurnEnd(app, id, threadId)
    else link.reply(threadId, title, text, conversation)
  }

  /** The thread a notification was tapped for, until the page has opened it. */
  private var threadToOpen: JSONObject? = null

  fun openThread(computerId: String, threadId: String) {
    threadToOpen = JSONObject().put("computerId", computerId).put("threadId", threadId)
    changed()
  }

  fun threadOpened() {
    threadToOpen = null
    changed()
  }

  fun playDemo(event: String, delayMs: Long) {
    links[Computer.DEMO_ID]?.playDemo(event, delayMs)
  }

  // --- the service's --------------------------------------------------------

  /** The service is up: connect what isn't yet. */
  fun resume() = all.forEach(Link::resume)

  /** The service is going away, or the user wants to be left alone. */
  fun pause() {
    adding?.close()
    adding = null
    links.values.forEach(Link::pause)
    phaseChanged()
  }

  /** The app came to the front: connect what `pause` or Android ended. */
  fun wake() {
    // This also shows the notification again, if the user swiped it away or
    // has only now allowed it.
    if (!isEmpty) LinkService.start(app)
    retryNow()
    links.values.forEach(Link::retryOutdated)
  }

  fun retryNow() = all.forEach(Link::retryNow)

  // --- a link's -------------------------------------------------------------

  /** The computer said welcome, so what it said of itself is worth keeping. */
  fun keep(link: Link) {
    if (link === adding) {
      adding = null
      link.computer = link.computer.inPlaceOf(links.values.map { it.computer })
      links.put(link.computer.id, link)?.close()
      store.currentId = link.computer.id
    }
    save()
  }

  /** Something the ongoing notification may say changed, too. */
  fun phaseChanged() {
    clock.set(all.mapNotNull { it.dueAt }.minOrNull())
    if (all.any { it.phase != Link.Phase.OFF }) Notifications.updateStatus(app)
    changed()
  }

  private fun save() {
    store.computers = links.values.map { it.computer }
  }

  /** One link fewer. */
  private fun settle() {
    if (isEmpty) LinkService.stop(app)
    phaseChanged()
  }

  // --- the screens ----------------------------------------------------------

  /** `LinkState` in `apps/mobile/src/link/hostLink.ts`. */
  fun state(): JSONObject = JSONObject()
    .put("computers", JSONArray(links.values.map { it.state() }))
    .put("currentId", current?.computer?.id ?: JSONObject.NULL)
    .put("adding", adding?.state() ?: JSONObject.NULL)
    .put("isTakeoverPaused", store.isTakeoverPaused)
    .put("isTakeoverAsked", askedTakeover != null)
    .put("threadToOpen", threadToOpen ?: JSONObject.NULL)
    .put("found", Discovery.found())
    .put("access", Access.state(app))

  fun passOn(link: Link, text: String) {
    onMessage?.invoke(link.computer.id, text)
  }

  fun changed() {
    onChange?.invoke()
  }
}
