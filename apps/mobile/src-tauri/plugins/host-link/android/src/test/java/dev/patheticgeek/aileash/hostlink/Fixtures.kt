package dev.patheticgeek.aileash.hostlink

import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** One of every message, from `crates/protocol/fixtures/` (see its `AGENTS.md`). */
internal object Fixtures {
  fun messages(name: String): List<JSONObject> =
    JSONArray(folder.resolve("$name.json").readText()).objects()

  /** The host API's, one way (`fromHost`, `toHost`). */
  fun envelope(way: String): List<JSONObject> =
    JSONObject(folder.resolve("host-api/envelope.json").readText()).getJSONArray(way).objects()

  // Gradle runs the tests in the plugin's `android` folder.
  private val folder: File =
    generateSequence(File("").absoluteFile) { it.parentFile }
      .map { it.resolve("crates/protocol/fixtures") }
      .first { it.isDirectory }
}

internal val JSONObject.type: String get() = getString("type")

/** JSON as maps and lists, which compare whatever the order of the keys. */
internal fun plain(json: Any?): Any? = when (json) {
  is JSONObject -> json.keys().asSequence().associateWith { plain(json.get(it)) }
  is JSONArray -> (0 until json.length()).map { plain(json.get(it)) }
  else -> json
}
