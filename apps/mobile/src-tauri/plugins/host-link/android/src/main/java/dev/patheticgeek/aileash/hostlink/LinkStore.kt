package dev.patheticgeek.aileash.hostlink

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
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

  /** Names this phone to its computers: random, made once. */
  val deviceId: String
    get() = prefs.getString(DEVICE_ID, null)
      ?: UUID.randomUUID().toString().also { id -> prefs.edit { putString(DEVICE_ID, id) } }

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
    const val DEVICE_ID = "deviceId"
  }
}
