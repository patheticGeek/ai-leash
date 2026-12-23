package dev.patheticgeek.aileash

import android.graphics.Color
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Keeps the page clear of the status and navigation bars, a camera cutout
 * and the keyboard: Android draws every app edge to edge, and a webview only
 * learns of the bars through CSS that depends on its version.
 */
internal fun ComponentActivity.fitSystemBars() {
  val dark = SystemBarStyle.dark(Color.TRANSPARENT)
  enableEdgeToEdge(dark, dark)
  ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
    val bars = insets.getInsets(
      WindowInsetsCompat.Type.systemBars() or
        WindowInsetsCompat.Type.displayCutout() or
        WindowInsetsCompat.Type.ime(),
    )
    view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
    WindowInsetsCompat.CONSUMED
  }
}
