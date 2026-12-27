package dev.patheticgeek.aileash.hostlink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class KeptCopiesTest {
  @get:Rule
  val folder = TemporaryFolder()

  private val directory by lazy { File(folder.root, "kept") }
  private val copies by lazy { KeptCopies(directory) }

  @Test
  fun keepsTheLatestOfEach() {
    assertNull(copies.read("a", "lists"))
    copies.write("a", "lists", "one")
    copies.write("a", "lists", "two")
    copies.write("a", "thread-t1", "three")
    assertEquals("two", copies.read("a", "lists"))
    assertEquals("three", copies.read("a", "thread-t1"))
    assertNull(copies.read("b", "lists"))
  }

  @Test
  fun forgetsOneComputer() {
    copies.write("a", "lists", "one")
    copies.write("b", "lists", "two")
    copies.forget("a")
    assertNull(copies.read("a", "lists"))
    assertEquals("two", copies.read("b", "lists"))
  }

  @Test
  fun writesAgainAfterAndroidClearedIt() {
    copies.write("a", "lists", "one")
    directory.deleteRecursively()
    assertNull(copies.read("a", "lists"))
    copies.write("a", "lists", "two")
    assertEquals("two", copies.read("a", "lists"))
  }

  @Test
  fun staysInItsOwnFolder() {
    for (name in listOf("", "..", ".", "../lists", "a/b")) {
      assertThrows(IllegalArgumentException::class.java) { copies.write("a", name, "x") }
      assertThrows(IllegalArgumentException::class.java) { copies.forget(name) }
    }
  }
}
