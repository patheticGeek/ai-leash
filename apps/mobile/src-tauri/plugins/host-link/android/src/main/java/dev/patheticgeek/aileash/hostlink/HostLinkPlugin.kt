package dev.patheticgeek.aileash.hostlink

import android.Manifest
import android.app.Activity
import android.os.Build
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject

@InvokeArg
internal class ConnectArgs {
  lateinit var address: String
  var pairingCode: String? = null
}

@InvokeArg
internal class SetTakeoverArgs {
  var isOn: Boolean = false
}

@InvokeArg
internal class OpenSystemSettingArgs {
  lateinit var key: String
}

@InvokeArg
internal class RunDemoEventArgs {
  lateinit var event: String
  var delayMs: Long = 0
}

/**
 * The screens' way to `Link`: commands in, and its whole state out as the
 * `state` event whenever it changes. See `apps/mobile/src/link/nativeLink.ts`,
 * and `src/lib.rs` for the commands that need the screen they came from
 * (`presentingActivity`).
 */
@TauriPlugin(
  permissions = [
    Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
    Permission(strings = [Manifest.permission.ACCESS_LOCAL_NETWORK], alias = "localNetwork"),
  ],
)
class HostLinkPlugin(private val activity: Activity) : Plugin(activity) {
  init {
    Link.init(activity)
    Link.onChange = { trigger("state", state()) }
    // The app was opened again after Android ended the service.
    if (Link.store.hasTarget && Link.phase == Link.Phase.OFF) LinkService.start(activity)
  }

  private fun state() = JSObject(Link.state().toString())

  // Back from one of Android's settings screens, perhaps.
  override fun onResume(activity: AppCompatActivity) {
    Link.retryNow()
    Link.changed()
  }

  @Command
  fun getState(invoke: Invoke) = onMain(invoke) { invoke.resolve(state()) }

  @Command
  fun connect(invoke: Invoke) = onMain(invoke) {
    val args = invoke.parseArgs(ConnectArgs::class.java)
    Link.store.connectTo(args.address, args.pairingCode)
    Link.connect()
    invoke.resolve()
  }

  @Command
  fun connectDemo(invoke: Invoke) = onMain(invoke) {
    Link.store.connectToDemo()
    Link.connect()
    invoke.resolve()
  }

  @Command
  fun disconnect(invoke: Invoke) = onMain(invoke) {
    Link.disconnect()
    invoke.resolve()
  }

  @Command
  fun retryNow(invoke: Invoke) = onMain(invoke) {
    Link.retryNow()
    invoke.resolve()
  }

  /** Looks for computers on the network until `stopDiscovery`. */
  @Command
  fun startDiscovery(invoke: Invoke) = onMain(invoke) {
    Discovery.start(activity)
    invoke.resolve()
  }

  @Command
  fun stopDiscovery(invoke: Invoke) = onMain(invoke) {
    Discovery.stop()
    invoke.resolve()
  }

  @Command
  fun sendMessage(invoke: Invoke) = onMain(invoke) {
    val message: JSONObject = invoke.getArgs().getJSONObject("message")
    if (Link.send(message)) invoke.resolve() else invoke.reject("Not connected")
  }

  @Command
  fun setTakeover(invoke: Invoke) = onMain(invoke) {
    Link.store.isTakeoverOn = invoke.parseArgs(SetTakeoverArgs::class.java).isOn
    Link.changed()
    invoke.resolve()
  }

  /** Asks for what Android asks about in a dialog, if it hasn't yet. */
  @Command
  fun requestAccess(invoke: Invoke) {
    val aliases = listOfNotNull(
      "notifications".takeIf { Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU },
      "localNetwork".takeIf { Build.VERSION.SDK_INT >= Access.API_LOCAL_NETWORK },
    )
    if (aliases.isEmpty()) invoke.resolve()
    else requestPermissionForAliases(aliases.toTypedArray(), invoke, "onAccessAnswered")
  }

  @PermissionCallback
  fun onAccessAnswered(invoke: Invoke) = onMain(invoke) {
    Link.changed()
    invoke.resolve()
  }

  @Command
  fun openSystemSetting(invoke: Invoke) = onMain(invoke) {
    val key = invoke.parseArgs(OpenSystemSettingArgs::class.java).key
    Access.settingsIntent(activity, key)?.let { presentingActivity(invoke)?.startActivity(it) }
    invoke.resolve()
  }

  @Command
  fun openTakeover(invoke: Invoke) = onMain(invoke) {
    presentingActivity(invoke)?.startActivity(Takeover.intent(activity))
    invoke.resolve()
  }

  /** Closes the takeover the call came from: back to what it covered. */
  @Command
  fun closeTakeover(invoke: Invoke) = onMain(invoke) {
    invoke.resolve()
    presentingActivity(invoke)?.finishAndRemoveTask()
  }

  @Command
  fun runDemoEvent(invoke: Invoke) = onMain(invoke) {
    val args = invoke.parseArgs(RunDemoEventArgs::class.java)
    Link.playDemo(args.event, args.delayMs)
    invoke.resolve()
  }

  /** `Link` lives on the main thread; commands come in on another. */
  private fun onMain(invoke: Invoke, block: () -> Unit) {
    activity.runOnUiThread {
      try {
        block()
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.javaClass.simpleName)
      }
    }
  }
}
