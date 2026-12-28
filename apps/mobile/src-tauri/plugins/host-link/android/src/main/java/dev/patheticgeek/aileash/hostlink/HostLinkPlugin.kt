package dev.patheticgeek.aileash.hostlink

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.File

@InvokeArg
internal class ConnectArgs {
  lateinit var address: String
}

@InvokeArg
internal class ComputerArgs {
  lateinit var computerId: String
}

@InvokeArg
internal class KeptArgs {
  lateinit var computerId: String
  lateinit var name: String
}

@InvokeArg
internal class WriteKeptArgs {
  lateinit var computerId: String
  lateinit var name: String
  lateinit var text: String
}

@InvokeArg
internal class SetTakeoverArgs {
  lateinit var computerId: String
  var isOn: Boolean = false
}

@InvokeArg
internal class SetTakeoverPausedArgs {
  var isPaused: Boolean = false
}

@InvokeArg
internal class OpenSystemSettingArgs {
  lateinit var key: String
}

@InvokeArg
internal class OpenUrlArgs {
  lateinit var url: String
}

@InvokeArg
internal class PhotoArgs {
  lateinit var name: String
}

@InvokeArg
internal class ReadPhotoArgs {
  lateinit var name: String
  var start: Long = 0
  var end: Long = 0
}

@InvokeArg
internal class RunDemoEventArgs {
  lateinit var event: String
  var delayMs: Long = 0
}

/**
 * The screens' way to `Links`: commands in, and its whole state out as the
 * `state` event whenever it changes. What a computer answers the page goes out
 * as `message`, unread. See `apps/mobile/src/link/nativeLink.ts`, and
 * `src/lib.rs` for the commands that need the screen they came from
 * (`presentingActivity`).
 */
@TauriPlugin(
  permissions = [
    Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
    Permission(strings = [Manifest.permission.ACCESS_LOCAL_NETWORK], alias = "localNetwork"),
  ],
)
class HostLinkPlugin(private val activity: Activity) : Plugin(activity) {
  private val photos = Photos(PhotoProvider.directory(activity))

  /** Where the camera app puts its photo, by the call that waits for it. */
  private val expectedPhotos = mutableMapOf<Long, File>()

  init {
    // The page that would have read them went with the last process.
    photos.clear()
    Links.init(activity)
    Links.onChange = { trigger("state", state()) }
    Links.onMessage = { computerId, text ->
      trigger("message", JSObject().put("computerId", computerId).put("text", text))
    }
    // The app was opened again after Android or the user ended the service.
    Links.wake()
  }

  private fun state() = JSObject(Links.state().toString())

  // Back from one of Android's settings screens, perhaps.
  override fun onResume(activity: AppCompatActivity) {
    Links.wake()
    Links.checkAccess()
  }

  @Command
  fun getState(invoke: Invoke) = onMain(invoke) { invoke.resolve(state()) }

  @Command
  fun connect(invoke: Invoke) = onMain(invoke) {
    Links.connect(invoke.parseArgs(ConnectArgs::class.java).address)
    invoke.resolve()
  }

  @Command
  fun connectDemo(invoke: Invoke) = onMain(invoke) {
    Links.connectDemo()
    invoke.resolve()
  }

  @Command
  fun cancelAdding(invoke: Invoke) = onMain(invoke) {
    Links.cancelAdding()
    invoke.resolve()
  }

  @Command
  fun removeComputer(invoke: Invoke) = onMain(invoke) {
    Links.remove(invoke.parseArgs(ComputerArgs::class.java).computerId)
    invoke.resolve()
  }

  @Command
  fun threadOpened(invoke: Invoke) = onMain(invoke) {
    Links.threadOpened()
    invoke.resolve()
  }

  /** What `writeKept` last had by that name: no `text` when there's none. */
  @Command
  fun readKept(invoke: Invoke) = onMain(invoke) {
    val args = invoke.parseArgs(KeptArgs::class.java)
    onDisk(invoke) {
      val answer = JSObject()
      read(args.computerId, args.name)?.let { answer.put("text", it) }
      invoke.resolve(answer)
    }
  }

  @Command
  fun writeKept(invoke: Invoke) = onMain(invoke) {
    val args = invoke.parseArgs(WriteKeptArgs::class.java)
    // Not for one that was removed meanwhile.
    if (!Links.has(args.computerId)) invoke.resolve()
    else onDisk(invoke) {
      write(args.computerId, args.name, args.text)
      invoke.resolve()
    }
  }

  @Command
  fun showComputer(invoke: Invoke) = onMain(invoke) {
    Links.show(invoke.parseArgs(ComputerArgs::class.java).computerId)
    invoke.resolve()
  }

  @Command
  fun retryNow(invoke: Invoke) = onMain(invoke) {
    Links.retryNow()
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
    val args: JSONObject = invoke.getArgs()
    val isSent = Links.send(args.getString("computerId"), args.getJSONObject("message"))
    if (isSent) invoke.resolve() else invoke.reject("Not connected")
  }

  @Command
  fun setTakeover(invoke: Invoke) = onMain(invoke) {
    val args = invoke.parseArgs(SetTakeoverArgs::class.java)
    Links.setTakeover(args.computerId, args.isOn)
    invoke.resolve()
  }

  @Command
  fun setTakeoverPaused(invoke: Invoke) = onMain(invoke) {
    Links.setTakeoverPaused(invoke.parseArgs(SetTakeoverPausedArgs::class.java).isPaused)
    invoke.resolve()
  }

  @Command
  fun cancelTakeoverAsk(invoke: Invoke) = onMain(invoke) {
    Links.cancelTakeoverAsk()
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
    Links.changed()
    invoke.resolve()
  }

  @Command
  fun openSystemSetting(invoke: Invoke) = onMain(invoke) {
    val key = invoke.parseArgs(OpenSystemSettingArgs::class.java).key
    Access.settingsIntent(activity, key)?.let { presentingActivity(invoke)?.startActivity(it) }
    invoke.resolve()
  }

  /**
   * Has the phone's camera app take a photo: `name` and `size` of it for
   * `readPhoto`, or nothing if the user took none.
   */
  @Command
  fun takePhoto(invoke: Invoke) = onMain(invoke) {
    val photo = photos.next()
    expectedPhotos[invoke.id] = photo
    try {
      startActivityForResult(invoke, PhotoProvider.captureIntent(activity, photo), "onPhotoTaken")
    } catch (e: ActivityNotFoundException) {
      expectedPhotos.remove(invoke.id)
      invoke.reject("This phone has no camera app.")
    }
  }

  @ActivityCallback
  fun onPhotoTaken(invoke: Invoke, result: ActivityResult) = onMain(invoke) {
    val photo = expectedPhotos.remove(invoke.id)
    when {
      photo == null || result.resultCode != Activity.RESULT_OK -> {
        photo?.delete()
        invoke.resolve(JSObject())
      }
      photo.length() == 0L -> {
        photo.delete()
        invoke.reject("The camera app didn't save the photo.")
      }
      else -> invoke.resolve(JSObject().put("name", photo.name).put("size", photo.length()))
    }
  }

  /** A piece of a photo, in base64. */
  @Command
  fun readPhoto(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(ReadPhotoArgs::class.java)
      val bytes = photos.read(args.name, args.start, args.end)
      invoke.resolve(JSObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)))
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.javaClass.simpleName)
    }
  }

  @Command
  fun discardPhoto(invoke: Invoke) = onMain(invoke) {
    photos.discard(invoke.parseArgs(PhotoArgs::class.java).name)
    invoke.resolve()
  }

  /** Opens a web page in the browser. */
  @Command
  fun openUrl(invoke: Invoke) = onMain(invoke) {
    val url = Uri.parse(invoke.parseArgs(OpenUrlArgs::class.java).url)
    require(url.scheme == "https") { "Not a web page: $url" }
    presentingActivity(invoke)?.startActivity(Intent(Intent.ACTION_VIEW, url))
    invoke.resolve()
  }

  @Command
  fun openTakeover(invoke: Invoke) = onMain(invoke) {
    val computer = Links.current?.computer
    if (computer != null) {
      presentingActivity(invoke)?.startActivity(Takeover.intent(activity, computer))
    }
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
    Links.playDemo(args.event, args.delayMs)
    invoke.resolve()
  }

  private fun onDisk(invoke: Invoke, work: KeptCopies.() -> Unit) = Links.onDisk {
    try {
      work()
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.javaClass.simpleName)
    }
  }

  /** `Links` lives on the main thread; commands come in on another. */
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
