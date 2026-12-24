package dev.patheticgeek.aileash

import android.os.Bundle

class MainActivity : TauriActivity() {
  // Tauri's own handler for Back is tied to the first activity of the process,
  // which the service keeps alive: opened a second time, Back in Settings
  // would leave the app.
  override val handleBackNavigation = true

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    fitSystemBars()
  }
}
