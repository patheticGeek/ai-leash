package dev.patheticgeek.aileash.hostlink

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.LocalDateTime

class PhotosTest {
  @get:Rule
  val folder = TemporaryFolder()

  private val photos by lazy { Photos(File(folder.root, "photos")) }

  /** As the camera app does. */
  private fun take(second: Int, bytes: ByteArray) =
    photos.next(LocalDateTime.of(2026, 1, 2, 3, 4, second)).also { it.writeBytes(bytes) }

  @Test
  fun namesAPhotoByItsTimeAndLeavesMakingItToTheCamera() {
    val photo = photos.next(LocalDateTime.of(2026, 1, 2, 3, 4, 5))
    assertEquals("photo-20260102-030405.jpg", photo.name)
    assertFalse(photo.exists())
    assertTrue(photo.parentFile!!.isDirectory)
  }

  @Test
  fun readsItInPieces() {
    val bytes = ByteArray(10) { (it * 30).toByte() }
    val name = take(5, bytes).name
    val pieces = photos.read(name, 0, 4) + photos.read(name, 4, 8) + photos.read(name, 8, 10)
    assertArrayEquals(bytes, pieces)
    assertThrows(IllegalArgumentException::class.java) { photos.read(name, 8, 11) }
    assertThrows(IllegalArgumentException::class.java) { photos.read(name, 5, 4) }
  }

  @Test
  fun discardsOneOrAll() {
    photos.clear()
    val (first, second, third) = List(3) { take(it, byteArrayOf(1)) }
    photos.discard(first.name)
    assertEquals(listOf(false, true, true), listOf(first, second, third).map(File::exists))
    photos.clear()
    assertFalse(second.exists() || third.exists())
  }

  @Test
  fun staysInItsFolder() {
    val other = folder.newFile("computers.json")
    for (name in listOf("../computers.json", other.path, "..")) {
      assertThrows(IllegalArgumentException::class.java) { photos.read(name, 0, 0) }
      assertThrows(IllegalArgumentException::class.java) { photos.discard(name) }
    }
    assertTrue(other.exists())
  }
}
