package app.cookkit.cookkit

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import junit.framework.TestCase

class RecipeShareIntentTest : TestCase() {
  private val link = "https://vt.tiktok.com/ZSguquYyJ/"
  private val html = "<b>Boil</b> <a href='$link'>rice</a>"

  private fun assertText(intent: Intent, expected: String) {
    MainActivity.normalizeRecipeShare(intent)
    assertEquals(Intent.ACTION_SEND, intent.action)
    assertEquals("text/plain", intent.type)
    assertEquals(expected, intent.getStringExtra(Intent.EXTRA_TEXT))
  }

  fun testHtmlAndPlainCaption() {
    val intent = Intent(Intent.ACTION_SEND).setType("text/html")
      .putExtra(Intent.EXTRA_HTML_TEXT, html)
    assertText(Intent(intent), "Boil rice\n\n$link")
    assertText(Intent(intent).putExtra(Intent.EXTRA_TEXT, "Mix"), "Mix\n\n$link")
    assertText(Intent(intent).putExtra(Intent.EXTRA_TEXT, link), link)
  }

  fun testUnrelatedHiddenLinksAreIgnored() {
    val intent = Intent(Intent.ACTION_SEND).setType("text/html")
      .putExtra(Intent.EXTRA_HTML_TEXT, "<a href='https://tiktok.com.example.org'>Steam</a>")
    assertText(intent, "Steam")
  }

  fun testInlineClipboardAndMultipleTextShares() {
    val clip = Intent(Intent.ACTION_SEND).setType("text/html")
    clip.clipData = ClipData.newHtmlText("recipe", "Boil rice", html)
    assertText(clip, "Boil rice\n\n$link")
    val multiple = Intent(Intent.ACTION_SEND_MULTIPLE).setType("text/plain")
      .putCharSequenceArrayListExtra(Intent.EXTRA_TEXT, arrayListOf<CharSequence>("Mix eggs", link))
    assertText(multiple, "Mix eggs\n\n$link")
  }

  fun testUnrelatedIntentsAndStreamOnlySharesStayUntouched() {
    val stream = Uri.parse("content://test/recipe")
    for (intent in listOf(
      Intent(Intent.ACTION_MAIN),
      Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_TEXT, link),
      Intent(Intent.ACTION_SEND).setType("text/html").putExtra(Intent.EXTRA_STREAM, stream)
    )) {
      val before = Intent(intent)
      MainActivity.normalizeRecipeShare(intent)
      assertTrue(intent.filterEquals(before))
      assertEquals(before.getStringExtra(Intent.EXTRA_TEXT), intent.getStringExtra(Intent.EXTRA_TEXT))
    }
  }
}
