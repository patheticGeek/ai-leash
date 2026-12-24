package dev.patheticgeek.aileash

import android.content.Intent
import android.os.Bundle
import dev.patheticgeek.aileash.hostlink.Screens

/**
 * What waits on the user, over the lock screen or another app (see the
 * manifest). A webview of its own: `screen_role` in `src/lib.rs` tells the
 * page it's in this one.
 */
class TakeoverActivity : TauriActivity() {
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
