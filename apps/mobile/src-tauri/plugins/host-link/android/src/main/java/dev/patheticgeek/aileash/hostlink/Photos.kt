package dev.patheticgeek.aileash.hostlink

import java.io.File
import java.io.RandomAccessFile
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

/**
 * The photos the camera app took for this one, each until the page has read it.
 * They're not in the phone's gallery.
 */
internal class Photos(private val directory: File) {
  /** Where the next one goes. It isn't there yet: the camera app makes it. */
  fun next(now: LocalDateTime = LocalDateTime.now()): File {
    directory.mkdirs()
    return File(directory, "photo-${now.format(TIME)}.jpg")
  }

  /** Its bytes from `start` up to `end`. */
  fun read(name: String, start: Long, end: Long): ByteArray =
    RandomAccessFile(find(name), "r").use {
      require(start in 0..end && end <= it.length()) { "Not in the photo: $start to $end" }
      it.seek(start)
      ByteArray((end - start).toInt()).also(it::readFully)
    }

  fun discard(name: String) {
    find(name).delete()
  }

  fun clear() {
    directory.listFiles()?.forEach { it.delete() }
  }

  private fun find(name: String): File {
    require(name == File(name).name && name != "..") { "Not a photo: $name" }
    return File(directory, name)
  }

  private companion object {
    val TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")
  }
}
