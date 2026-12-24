package dev.patheticgeek.aileash.hostlink

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

/** What Android lets the app do, and where the user changes it. */
internal object Access {
  /** Android 17, whose constant older SDKs don't have. */
  const val API_LOCAL_NETWORK = 37

  /** `LinkAccess` in `apps/mobile/src/link/hostLink.ts`. */
  fun state(context: Context): JSONObject = JSONObject()
    .put("notifications", NotificationManagerCompat.from(context).areNotificationsEnabled())
    .put("localNetwork", hasLocalNetwork(context))
    .put("lockScreen", hasFullScreenIntent(context))
    .put("overOtherApps", Settings.canDrawOverlays(context))
    .put(
      "background",
      context.getSystemService(PowerManager::class.java)
        .isIgnoringBatteryOptimizations(context.packageName),
    )

  /** Whether the distraction killer can take over the screen everywhere. */
  fun allowsTakeover(context: Context) =
    hasFullScreenIntent(context) && Settings.canDrawOverlays(context)

  private fun hasLocalNetwork(context: Context) =
    Build.VERSION.SDK_INT < API_LOCAL_NETWORK ||
      context.checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) ==
      PackageManager.PERMISSION_GRANTED

  private fun hasFullScreenIntent(context: Context) =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
      context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

  /** The system screen where one of `state`'s keys is granted. */
  @SuppressLint("BatteryLife") // holding a connection is what the app is for
  fun settingsIntent(context: Context, key: String): Intent? {
    val app = Uri.fromParts("package", context.packageName, null)
    return when (key) {
      "notifications" -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      "localNetwork" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
      "lockScreen" ->
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, app)
        } else {
          null
        }
      "overOtherApps" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, app)
      "background" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, app)
      else -> null
    }
  }
}
