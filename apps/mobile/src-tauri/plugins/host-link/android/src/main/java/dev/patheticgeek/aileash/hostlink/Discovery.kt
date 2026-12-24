package dev.patheticgeek.aileash.hostlink

import android.annotation.SuppressLint
import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.RequiresApi
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.InetAddress
import java.util.concurrent.Executor

/**
 * The computers announcing themselves on the network (the desktop's
 * `remote/discovery.rs`), looked for while the Connect screen is open. Only a
 * list to pick from: connecting is up to the user. Main thread only.
 */
@SuppressLint("StaticFieldLeak") // the application's context
internal object Discovery {
  private const val TAG = "HostLink"
  private const val SERVICE = "_ai-leash._tcp"

  /** The announcement's entry with the computer's id. */
  private const val ID_KEY = "id"

  private val main = Handler(Looper.getMainLooper())
  private val onMain = Executor { main.post(it) }
  private var search: Search? = null

  /** @param hostId `Computer.hostId`; null from a desktop too old to say */
  private data class Found(val address: String, val hostId: String?)

  /** By the computer's name. */
  private val found = sortedMapOf<String, Found>()

  /** `LinkState.found` in `apps/mobile/src/link/hostLink.ts`. */
  fun found() = JSONArray(
    found.map { (name, computer) ->
      JSONObject()
        .put("name", name)
        .put("address", computer.address)
        .put("hostId", computer.hostId ?: JSONObject.NULL)
    },
  )

  fun start(context: Context) {
    if (search != null) return
    val nsd = context.applicationContext.getSystemService(NsdManager::class.java)
    search = Search(nsd).also {
      nsd.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, it)
    }
  }

  fun stop() {
    search?.stop()
    search = null
    found.clear()
    Links.changed()
  }

  /** One browse: Android calls it from threads of its own. */
  private class Search(private val nsd: NsdManager) : NsdManager.DiscoveryListener {
    private var isStarted = false
    private var isStopped = false

    /** Looked up one at a time: old Androids refuse a second meanwhile. */
    private val unresolved = ArrayDeque<NsdServiceInfo>()
    private var isResolving = false

    /** Android 14 and later follow each computer's address instead. */
    private val followed = HashMap<String, NsdManager.ServiceInfoCallback>()

    fun stop() {
      isStopped = true
      // Stopping one Android hasn't started yet throws.
      if (isStarted) nsd.stopServiceDiscovery(this)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        followed.values.forEach(nsd::unregisterServiceInfoCallback)
      }
      followed.clear()
    }

    private fun whileOn(block: () -> Unit) {
      main.post { if (!isStopped) block() }
    }

    override fun onDiscoveryStarted(serviceType: String) {
      main.post {
        isStarted = true
        if (isStopped) nsd.stopServiceDiscovery(this)
      }
    }

    override fun onServiceFound(service: NsdServiceInfo) = whileOn {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        follow(service)
      } else {
        unresolved += service
        resolveNext()
      }
    }

    override fun onServiceLost(service: NsdServiceInfo) = whileOn {
      val name = service.serviceName
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        followed.remove(name)?.let(nsd::unregisterServiceInfoCallback)
      }
      unresolved.removeAll { it.serviceName == name }
      if (found.remove(name) != null) Links.changed()
    }

    override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) = whileOn {
      Log.w(TAG, "Can't look for computers: $errorCode")
      search = null
    }

    override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
      Log.w(TAG, "Couldn't stop looking for computers: $errorCode")
    }

    override fun onDiscoveryStopped(serviceType: String) {}

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private fun follow(service: NsdServiceInfo) {
      val name = service.serviceName
      if (name in followed) return
      val callback = object : NsdManager.ServiceInfoCallback {
        override fun onServiceUpdated(info: NsdServiceInfo) =
          whileOn { if (name in followed) add(name, info.hostAddresses, info) }

        // Android says so to `onServiceLost` too.
        override fun onServiceLost() {}

        override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) = whileOn {
          Log.w(TAG, "Can't look up $name: $errorCode")
          followed.remove(name)
        }

        override fun onServiceInfoCallbackUnregistered() {}
      }
      followed[name] = callback
      nsd.registerServiceInfoCallback(service, onMain, callback)
    }

    @Suppress("DEPRECATION") // what there is before Android 14
    private fun resolveNext() {
      if (isResolving) return
      val service = unresolved.removeFirstOrNull() ?: return
      isResolving = true
      nsd.resolveService(
        service,
        object : NsdManager.ResolveListener {
          override fun onServiceResolved(info: NsdServiceInfo) = whileOn {
            add(service.serviceName, listOfNotNull(info.host), info)
            done()
          }

          override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = whileOn {
            Log.w(TAG, "Can't look up ${service.serviceName}: $errorCode")
            done()
          }

          private fun done() {
            isResolving = false
            resolveNext()
          }
        },
      )
    }

    /** The desktop listens on IPv4. */
    private fun add(name: String, addresses: List<InetAddress>, info: NsdServiceInfo) {
      val ip = addresses.firstOrNull { it is Inet4Address }?.hostAddress ?: return
      val computer = Found("$ip:${info.port}", info.attributes[ID_KEY]?.decodeToString())
      if (found.put(name, computer) != computer) Links.changed()
    }
  }
}
