package dev.patheticgeek.aileash.hostlink

import java.io.File

/**
 * What the page keeps of each computer, to read while it can't be reached: a
 * folder per computer, a JSON file per thing (`apps/mobile/src/link/kept.ts`).
 * It's in the app's cache folder, so Android clears it when space runs low.
 */
internal class KeptCopies(private val directory: File) {
  /** Null: there's none, perhaps since Android cleared it. */
  fun read(computerId: String, name: String): String? =
    find(computerId, name).takeIf { it.isFile }?.readText()

  fun write(computerId: String, name: String, text: String) {
    val file = find(computerId, name)
    file.parentFile!!.mkdirs()
    // Whole or not at all: the app may be ended halfway.
    val next = File(file.path + ".next")
    next.writeText(text)
    check(next.renameTo(file)) { "Couldn't keep $name" }
  }

  /** All of one computer's. */
  fun forget(computerId: String) {
    File(directory, part(computerId)).deleteRecursively()
  }

  private fun find(computerId: String, name: String) =
    File(File(directory, part(computerId)), part(name) + ".json")

  private fun part(name: String): String {
    require(name.isNotEmpty() && name == File(name).name && name != "." && name != "..") {
      "Not a name to keep by: $name"
    }
    return name
  }
}
