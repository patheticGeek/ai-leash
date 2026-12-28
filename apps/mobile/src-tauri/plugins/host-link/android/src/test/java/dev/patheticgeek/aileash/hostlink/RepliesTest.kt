package dev.patheticgeek.aileash.hostlink

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RepliesTest {
  private val replies = Replies()
  private fun reply(askedAt: Long = 0) = Reply("t1", "Fix the tests", "Now the docs", askedAt)

  private fun response(id: String, error: String? = null) = JSONObject()
    .put("type", "response")
    .put("id", id)
    .apply {
      if (error == null) put("result", JSONObject())
      else put("error", JSONObject().put("code", "not_allowed").put("message", error))
    }
    .toString()

  @Test
  fun isARequestOfTheHostApi() {
    val asked = Fixtures.envelope("toHost").first { it.type == "request" }
    val request = reply().also { it.request() }.request()
    assertEquals(asked.keys().asSequence().toSet(), request.keys().asSequence().toSet())
    assertEquals("threads.send", request.getString("method"))
    val params = request.getJSONObject("params")
    assertEquals("t1", params.getString("threadId"))
    assertEquals("Now the docs", params.getString("text"))
  }

  @Test
  fun asksTheSameAgain() {
    val reply = reply()
    assertEquals(plain(reply.request()), plain(reply.request()))
  }

  @Test
  fun isDoneWithOnceAnswered() {
    val (first, second) = listOf(reply(), reply())
    replies.add(first)
    replies.add(second)
    assertNull(replies.answeredBy(response("page-1")))
    assertEquals(first to null, replies.answeredBy(response(first.id)))
    assertNull(replies.answeredBy(response(first.id)))
    assertEquals(second to "Not now", replies.answeredBy(response(second.id, "Not now")))
    assertTrue(replies.isEmpty)
  }

  @Test
  fun isntAskedAgainOnceItsOld() {
    val old = reply(0)
    val new = reply(Replies.ASK_AGAIN_WITHIN_MS)
    replies.add(old)
    replies.add(new)
    val given = mutableListOf<Reply>()
    assertEquals(listOf(new), replies.askAgain(Replies.ASK_AGAIN_WITHIN_MS + 1) { given += it })
    assertEquals(listOf(old), given)
    replies.giveUp { given += it }
    assertEquals(listOf(old, new), given)
    assertTrue(replies.isEmpty)
  }

  @Test
  fun keepsTheConversationItWasWrittenIn() {
    val first = Conversation("Push it?")
    val written = Reply("t1", "Fix the tests", "Yes", 0, first)
    replies.add(written)
    val (answered) = replies.answeredBy(response(written.id))!!
    val next = answered.conversation.with(answered.text)
    assertEquals(Conversation("Push it?", listOf("Yes")), next)
    assertEquals(listOf("Yes", "And tag it"), next.with("And tag it").sent)
    assertEquals(emptyList<String>(), first.sent)
  }
}
