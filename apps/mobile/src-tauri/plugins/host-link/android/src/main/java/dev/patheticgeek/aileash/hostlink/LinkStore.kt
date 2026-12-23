package dev.patheticgeek.aileash.hostlink

import android.content.Context
import androidx.core.content.edit
import java.util.UUID

/** What the phone remembers: which computer, and its own settings. */
internal class LinkStore(context: Context) {
  private val prefs = context.getSharedPreferences("host-link", Context.MODE_PRIVATE)

  /** `host:port`, or null when it isn't connected to a computer. */
  val address: String?
    get() = prefs.getString(ADDRESS, null)

  val isDemo: Boolean
    get() = prefs.getBoolean(DEMO, false)

  /** Whether there's something to connect to. */
  val hasTarget: Boolean
    get() = isDemo || address != null

  /** The code the user typed, until the computer trades it for a token. */
  val pairingCode: String?
    get() = prefs.getString(PAIRING_CODE, null)

  // TODO: encrypt with an Android Keystore key once a real host issues them.
  // The file is private to the app and left out of backups.
  var token: String?
    get() = prefs.getString(TOKEN, null)
    set(value) = prefs.edit {
      putString(TOKEN, value)
      remove(PAIRING_CODE)
    }

  var isTakeoverOn: Boolean
    get() = prefs.getBoolean(TAKEOVER, false)
    set(value) = prefs.edit { putBoolean(TAKEOVER, value) }

  /** Names this phone to the computer: random, made once. */
  val deviceId: String
    get() = prefs.getString(DEVICE_ID, null)
      ?: UUID.randomUUID().toString().also { id -> prefs.edit { putString(DEVICE_ID, id) } }

  fun connectTo(address: String, pairingCode: String?) = prefs.edit {
    // Another computer's token is no use, and none of its business.
    if (address != this@LinkStore.address) remove(TOKEN)
    putBoolean(DEMO, false)
    putString(ADDRESS, address)
    putString(PAIRING_CODE, pairingCode)
  }

  /** It was wrong, or the computer has no use for it any more. */
  fun dropPairingCode() = prefs.edit { remove(PAIRING_CODE) }

  fun connectToDemo() = prefs.edit {
    putBoolean(DEMO, true)
  }

  fun forget() = prefs.edit {
    remove(DEMO)
    remove(ADDRESS)
    remove(PAIRING_CODE)
    remove(TOKEN)
  }

  private companion object {
    const val ADDRESS = "address"
    const val DEMO = "demo"
    const val PAIRING_CODE = "pairingCode"
    const val TOKEN = "token"
    const val TAKEOVER = "takeover"
    const val DEVICE_ID = "deviceId"
  }
}
