package dev.patheticgeek.aileash

import android.content.Intent
import android.os.Bundle
import dev.patheticgeek.aileash.hostlink.Screens

class MainActivity : TauriActivity() {
  // Tauri's own handler for Back is tied to the first activity of the process,
  // which the service keeps alive: opened a second time, Back in Settings
  // would leave the app.
  override val handleBackNavigation = true

  override fun onCreate(savedInstanceState: Bundle?) {
    // First, so the page that loads starts on the right computer.
    if (savedInstanceState == null) Screens.opened(this, intent)
    super.onCreate(savedInstanceState)
    fitSystemBars()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    Screens.opened(this, intent)
  }
}
