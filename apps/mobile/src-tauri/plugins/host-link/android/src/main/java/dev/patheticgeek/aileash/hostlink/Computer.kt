package dev.patheticgeek.aileash.hostlink

import org.json.JSONArray
import org.json.JSONObject

/** A computer this phone is paired with, as `LinkStore` keeps it. */
internal data class Computer(
  /** This phone's own name for it. */
  val id: String,
  /** `host:port`; empty for the demo. */
  val address: String,
  val isDemo: Boolean = false,
  /** What it gave this phone when its user accepted it. */
  val token: String? = null,
  /** What it last called itself; null until it has answered. */
  val name: String? = null,
  /** What it names itself with (`RemoteHost.id`), whatever its address. */
  val hostId: String? = null,
  /**
   * The SHA-256 of its certificate, from when it let this phone in. With one,
   * the phone talks to nothing else.
   */
  val certificate: String? = null,
  /** Its prompts take over the whole screen, unless `LinkStore.isTakeoverPaused`. */
  val isTakeoverOn: Boolean = false,
) {
  /**
   * Paired by the app from before it encrypted. That token went over the
   * network for anyone to read, so the computer forgot the pairing: it's asked
   * again.
   */
  val isFromBeforeEncryption: Boolean
    get() = !isDemo && certificate == null && token != null

  /**
   * This one, just paired, in the place of the same computer among `known`: it
   * has moved to another address, or is reached another way now. One that only
   * says it's the same, with another certificate, is another computer.
   */
  fun inPlaceOf(known: Collection<Computer>): Computer {
    val same = known.find {
      it.hostId != null && it.hostId == hostId &&
        (it.certificate == null || it.certificate == certificate)
    } ?: return this
    return copy(id = same.id, isTakeoverOn = same.isTakeoverOn)
  }

  private fun toJson() = JSONObject()
    .put("id", id)
    .put("address", address)
    .put("isDemo", isDemo)
    .put("token", token)
    .put("name", name)
    .put("hostId", hostId)
    .put("certificate", certificate)
    .put("isTakeoverOn", isTakeoverOn)

  companion object {
    const val DEMO_ID = "demo"

    fun write(computers: Collection<Computer>): String =
      JSONArray(computers.map { it.toJson() }).toString()

    fun read(text: String): List<Computer> = JSONArray(text).objects().map {
      Computer(
        id = it.getString("id"),
        address = it.getString("address"),
        isDemo = it.getBoolean("isDemo"),
        token = it.optText("token"),
        name = it.optText("name"),
        hostId = it.optText("hostId"),
        certificate = it.optText("certificate"),
        isTakeoverOn = it.getBoolean("isTakeoverOn"),
      )
    }
  }
}
