package dev.patheticgeek.aileash.hostlink

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.RemoteInput
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Keeps the app's process, and `Links` in it, running while no screen is open,
 * behind an ongoing notification that says how the connections are. Android
 * starts it again if it had to kill the process.
 *
 * It stays up with every computer off, too: asleep it costs nothing, and from
 * the background Android wouldn't let it start again to hold a connection.
 */
class LinkService : Service() {
  private val main = Handler(Looper.getMainLooper())

  /** A computer may be in reach now: no need to sit out the backoff. */
  private inner class Gained : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      main.post { Links.retryNow() }
    }
  }

  /** The network the app uses is another one: Wi-Fi, mobile data, Tailscale. */
  private val gainedAny = Gained()

  /** Behind Tailscale or another VPN, joining a Wi-Fi doesn't change that. */
  private val gainedWifi = Gained()

  override fun onCreate() {
    super.onCreate()
    Links.init(this)
    val wifi = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
    getSystemService(ConnectivityManager::class.java).run {
      registerDefaultNetworkCallback(gainedAny)
      registerNetworkCallback(wifi, gainedWifi)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_DISCONNECT) {
      Links.pause()
      stopSelf()
      return START_NOT_STICKY
    }
    when (intent?.action) {
      ACTION_PAUSE_TAKEOVER -> Links.setTakeoverPaused(true)
      ACTION_RESUME_TAKEOVER -> Links.setTakeoverPaused(false)
      ACTION_REPLY -> reply(intent)
    }
    ServiceCompat.startForeground(
      this,
      Notifications.STATUS_ID,
      Notifications.status(this),
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
      } else {
        0
      },
    )
    if (Links.isEmpty) {
      stopSelf()
      return START_NOT_STICKY
    }
    Links.resume()
    return START_STICKY
  }

  private fun reply(intent: Intent) {
    val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_REPLY)?.toString()
    val computerId = intent.getStringExtra(EXTRA_COMPUTER) ?: return
    val threadId = intent.getStringExtra(EXTRA_THREAD) ?: return
    val title = intent.getStringExtra(EXTRA_TITLE) ?: return
    val conversation = Conversation(
      intent.getStringExtra(EXTRA_SAID),
      intent.getStringArrayExtra(EXTRA_SENT).orEmpty().toList(),
    )
    if (!text.isNullOrBlank()) Links.reply(computerId, threadId, title, text, conversation)
  }

  override fun onDestroy() {
    getSystemService(ConnectivityManager::class.java).run {
      unregisterNetworkCallback(gainedAny)
      unregisterNetworkCallback(gainedWifi)
    }
    Links.pause()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    private const val ACTION_DISCONNECT = "dev.patheticgeek.aileash.hostlink.DISCONNECT"
    private const val ACTION_PAUSE_TAKEOVER = "dev.patheticgeek.aileash.hostlink.PAUSE_TAKEOVER"
    private const val ACTION_RESUME_TAKEOVER = "dev.patheticgeek.aileash.hostlink.RESUME_TAKEOVER"
    private const val ACTION_REPLY = "dev.patheticgeek.aileash.hostlink.REPLY"
    private const val EXTRA_COMPUTER = "computer"
    private const val EXTRA_THREAD = "thread"
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_SAID = "said"
    private const val EXTRA_SENT = "sent"

    /** Where the notification's field puts what was written. */
    const val KEY_REPLY = "reply"

    internal fun replyIntent(
      context: Context,
      computerId: String,
      threadId: String,
      title: String,
      conversation: Conversation,
    ): Intent = Intent(context, LinkService::class.java)
      .setAction(ACTION_REPLY)
      .putExtra(EXTRA_COMPUTER, computerId)
      .putExtra(EXTRA_THREAD, threadId)
      .putExtra(EXTRA_TITLE, title)
      .putExtra(EXTRA_SAID, conversation.said)
      .putExtra(EXTRA_SENT, conversation.sent.toTypedArray())

    fun start(context: Context) =
      ContextCompat.startForegroundService(context, Intent(context, LinkService::class.java))

    fun stop(context: Context) {
      context.stopService(Intent(context, LinkService::class.java))
    }

    fun disconnectIntent(context: Context): Intent =
      Intent(context, LinkService::class.java).setAction(ACTION_DISCONNECT)

    /** Says which, not "the other one": the button may be older than the setting. */
    fun pauseTakeoverIntent(context: Context, isPaused: Boolean): Intent =
      Intent(context, LinkService::class.java)
        .setAction(if (isPaused) ACTION_PAUSE_TAKEOVER else ACTION_RESUME_TAKEOVER)
  }
}
