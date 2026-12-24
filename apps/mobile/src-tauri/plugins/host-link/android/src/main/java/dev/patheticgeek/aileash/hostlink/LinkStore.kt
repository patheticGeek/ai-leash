package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import java.security.SecureRandom
import java.util.UUID

/** What the phone remembers: its computers, and which one its screens show. */
// The file is private to the app and left out of backups: it holds the tokens.
internal class LinkStore(context: Context) {
  private val prefs = context.getSharedPreferences("host-link", Context.MODE_PRIVATE)

  init {
    if (!prefs.contains(COMPUTERS)) prefs.edit { moveFromOneComputer() }
  }

  /** In the order they were added. */
  var computers: List<Computer> = Computer.read(prefs.getString(COMPUTERS, null) ?: "[]")
    set(value) {
      field = value
      prefs.edit { putString(COMPUTERS, Computer.write(value)) }
    }

  var currentId: String?
    get() = prefs.getString(CURRENT, null)
    set(value) = prefs.edit { putString(CURRENT, value) }

  /** No computer takes over the screen, whatever its `isTakeoverOn`. */
  var isTakeoverPaused: Boolean
    get() = prefs.getBoolean(TAKEOVER_PAUSED, false)
    set(value) = prefs.edit { putBoolean(TAKEOVER_PAUSED, value) }

  /** What this phone names itself to its computers from (`DeviceId`): made once. */
  val deviceSecret: String
    get() = prefs.getString(DEVICE_SECRET, null) ?: DeviceId.newSecret(SecureRandom()).also {
      prefs.edit {
        putString(DEVICE_SECRET, it)
        // It used to say the same id to all of them.
        remove("deviceId")
      }
    }

  /** The app used to know one computer, in keys of its own. */
  private fun SharedPreferences.Editor.moveFromOneComputer() {
    val isTakeoverOn = prefs.getBoolean("takeover", false)
    val address = prefs.getString("address", null)
    val token = prefs.getString("token", null)
    val computers = listOfNotNull(
      if (address == null || token == null) null
      else Computer(
        UUID.randomUUID().toString(), address, token = token, isTakeoverOn = isTakeoverOn,
      ),
      if (!prefs.getBoolean("demo", false)) null
      else Computer(Computer.DEMO_ID, "", isDemo = true, isTakeoverOn = isTakeoverOn),
    )
    putString(COMPUTERS, Computer.write(computers))
    putString(CURRENT, computers.lastOrNull()?.id)
    listOf("takeover", "address", "token", "demo").forEach(::remove)
  }

  private companion object {
    const val COMPUTERS = "computers"
    const val CURRENT = "current"
    const val TAKEOVER_PAUSED = "takeoverPaused"
    const val DEVICE_SECRET = "deviceSecret"
  }
}
