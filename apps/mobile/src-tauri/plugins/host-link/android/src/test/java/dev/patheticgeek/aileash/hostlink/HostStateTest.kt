package dev.patheticgeek.aileash.hostlink

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostStateTest {
  private val asked = mutableListOf<JSONObject>()
  private val settled = mutableListOf<String>()
  private val state = HostState({ asked += it }, { settled += it })

  /** What `Link` handles itself. */
  private val links = setOf("pair_pending", "refused", "turn_finished")

  /** Those for the page never get to it. */
  private fun isHandled(type: String) = type in links || Protocol.isForPage(type)

  /** @return the types it didn't know */
  private fun play(file: String): List<String> =
    Fixtures.messages(file).filterNot { isHandled(it.type) }.filterNot(state::apply).map { it.type }

  private fun ids(key: String): List<String> =
    state.putInto(JSONObject()).getJSONArray(key).objects()
      .map { (it.optJSONObject("request") ?: it).getString("id") }

  private fun access(): Any? = plain(state.putInto(JSONObject()).get("access"))

  @Test
  fun keepsWhatThePhoneMayDo() {
    val (welcome, change) = listOf("welcome", "access")
      .map { type -> Fixtures.messages("host").first { it.type == type } }
    assertEquals(JSONObject.NULL, access())
    state.apply(welcome)
    assertEquals(mapOf("level" to "read"), access())
    state.apply(change)
    state.apply(Fixtures.messages("host").first { it.type == "snapshot" })
    assertEquals(mapOf("level" to "read_write"), access())
    // As it came: the page makes sense of a newer one's.
    state.apply(Fixtures.messages("newer/host").first { it.type == "access" })
    assertEquals(mapOf("level" to "telepathy", "range" to 9), access())
    // An older one's doesn't say.
    state.apply(Fixtures.messages("older/host").first { it.type == "welcome" })
    assertEquals(JSONObject.NULL, access())
    state.apply(change)
    state.clear()
    assertEquals(JSONObject.NULL, access())
  }

  @Test
  fun keepsHowManyThreadsAreDone() {
    fun done() = plain(state.putInto(JSONObject()).get("done"))
    state.apply(Fixtures.messages("host").first { it.type == "snapshot" })
    assertEquals(mapOf("count" to 3, "taskCount" to 1, "version" to "5e1f0c2a9b7d4e63"), done())
    state.apply(Fixtures.messages("host").first { it.type == "done_threads" })
    assertEquals(mapOf("count" to 4, "taskCount" to 2, "version" to "0a4be71c55d2f908"), done())
    // An older one doesn't say.
    state.apply(Fixtures.messages("older/host").first { it.type == "snapshot" })
    assertEquals(JSONObject.NULL, done())
  }

  @Test
  fun readsEverythingTodaysDesktopSays() {
    assertEquals(emptyList<String>(), play("host"))
    assertEquals(listOf("p1", "p2"), ids("projects"))
    assertEquals(listOf("t1", "t2", "t3"), ids("threads"))
    assertEquals(listOf("r2"), ids("prompts"))
    // A sub-agent's shows under its owner, and is over with `prompt_resolved`.
    assertEquals(listOf("t1", "t2"), asked.map { it.threadId })
    assertTrue(asked.all { it.isAnswerable })
    assertEquals(listOf("t1"), settled)
  }

  @Test
  fun readsAnOlderDesktops() {
    assertEquals(emptyList<String>(), play("older/host"))
    assertEquals(emptyList<String>(), ids("projects"))
    assertEquals(listOf("t1", "t2"), ids("threads"))
    assertEquals("failed", state.thread("t2")?.getString("state"))
    assertEquals(listOf("r1"), ids("prompts"))
  }

  @Test
  fun makesDoWithANewerDesktops() {
    assertEquals(listOf("weather"), play("newer/host"))
    assertEquals(listOf("t1", "t2"), ids("threads"))
    // It waits on the user all the same, only not here.
    assertEquals(listOf("t1"), asked.map { it.threadId })
    assertFalse(asked.single().isAnswerable)
  }

  @Test
  fun dropsAPromptThatDoesntSayWhatItsAbout() {
    val prompt = JSONObject().put("kind", "signature").put("document", "x")
    state.apply(JSONObject().put("type", "prompt").put("prompt", prompt))
    val snapshot = JSONObject().put("type", "snapshot").put("threads", JSONArray())
    state.apply(snapshot.put("prompts", JSONArray().put(prompt)))
    assertEquals(emptyList<JSONObject>(), asked)
  }

  @Test
  fun asksOnceAndSettlesWithTheThreadsLast() {
    val prompt = Fixtures.messages("host").first { it.type == "prompt" }
    repeat(2) { state.apply(prompt) }
    assertEquals(1, asked.size)
    prompt.getJSONObject("prompt").getJSONObject("request").put("id", "again")
    val second = JSONObject(prompt.toString())
    state.clear()
    settled.clear()
    state.apply(Fixtures.messages("host").first { it.type == "prompt" })
    state.apply(second)
    state.resolve("r2")
    assertEquals(emptyList<String>(), settled)
    state.resolve("again")
    assertEquals(listOf("t2"), settled)
  }
}
