package dev.patheticgeek.aileash.hostlink

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Keeps the app's process, and `Links` in it, running while no screen is open,
 * behind an ongoing notification that says how the connections are. Android
 * starts it again if it had to kill the process.
 */
class LinkService : Service() {
  private val main = Handler(Looper.getMainLooper())

  // Back on Wi-Fi, or on Tailscale: no need to sit out the backoff.
  private val network = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      main.post { Links.retryNow() }
    }
  }

  override fun onCreate() {
    super.onCreate()
    Links.init(this)
    getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_DISCONNECT) {
      Links.pause()
      stopSelf()
      return START_NOT_STICKY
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

  override fun onDestroy() {
    getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
    Links.pause()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    private const val ACTION_DISCONNECT = "dev.patheticgeek.aileash.hostlink.DISCONNECT"

    fun start(context: Context) =
      ContextCompat.startForegroundService(context, Intent(context, LinkService::class.java))

    fun stop(context: Context) {
      context.stopService(Intent(context, LinkService::class.java))
    }

    fun disconnectIntent(context: Context): Intent =
      Intent(context, LinkService::class.java).setAction(ACTION_DISCONNECT)
  }
}
