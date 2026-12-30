package dev.patheticgeek.aileash.hostlink

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File

/**
 * Lets the camera app write its photo into a file of this app's. A class of its
 * own, so it can't clash with another library's `FileProvider` in the manifest.
 */
class PhotoProvider : FileProvider(R.xml.hostlink_photos) {
  internal companion object {
    /** As in `res/xml/hostlink_photos.xml`. */
    fun directory(context: Context) = File(context.cacheDir, "photos")

    /** Has the camera app take one photo and put it into `file`. */
    fun captureIntent(context: Context, file: File): Intent {
      val uri = getUriForFile(context, "${context.packageName}.photos", file)
      return Intent(MediaStore.ACTION_IMAGE_CAPTURE)
        .putExtra(MediaStore.EXTRA_OUTPUT, uri)
        // The access below is only for what's in the clip data, not in extras.
        .apply { clipData = ClipData.newRawUri(null, uri) }
        .addFlags(
          Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
    }
  }
}
