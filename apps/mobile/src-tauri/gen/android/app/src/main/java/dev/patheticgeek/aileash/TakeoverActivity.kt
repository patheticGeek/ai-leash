package dev.patheticgeek.aileash

import android.os.Bundle

/**
 * What waits on the user, over the lock screen or another app (see the
 * manifest). A webview of its own: `screen_role` in `src/lib.rs` tells the
 * page it's in this one.
 */
class TakeoverActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    fitSystemBars()
  }
}
