  override fun onNewIntent(intent: android.content.Intent) {
    normalizeRecipeShare(intent)
    super.onNewIntent(intent)
  }

  companion object {
    // Expo Sharing reads EXTRA_TEXT only on ACTION_SEND with the exact type text/plain.
    // Convert text in place before Expo sees it. Never open streams or resolve clip URIs.
    internal fun normalizeRecipeShare(intent: android.content.Intent?) {
      if (intent == null || intent.action !in listOf(android.content.Intent.ACTION_SEND, android.content.Intent.ACTION_SEND_MULTIPLE)) return
      val type = intent.type?.substringBefore(';')?.trim()?.lowercase()
      if (type != "text/html" && type != "text/plain") return
      val text = runCatching {
        val plain = intent.getCharSequenceExtra(android.content.Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val html = intent.getStringExtra(android.content.Intent.EXTRA_HTML_TEXT)
        val parts = linkedSetOf<String>()
        fun addPart(value: String?, markup: String?) {
          val raw = value.orEmpty().take(32000).trim()
          val source = markup?.takeIf { it.isNotBlank() }
            ?: raw.takeIf { type == "text/html" && it.contains('<') }
          val rich = source?.let { android.text.Html.fromHtml(it.take(64000), android.text.Html.FROM_HTML_MODE_COMPACT) }
          val visible = if (raw.isNotEmpty() && raw != source) raw else rich?.toString()?.trim().orEmpty()
          if (visible.isNotEmpty()) parts.add(visible)
          if (rich != null && !visible.contains("https://", ignoreCase = true)) {
            // Only recover hidden links for the supported public social platforms.
            val links = rich.getSpans(0, rich.length, android.text.style.URLSpan::class.java)
              .map { it.url }.distinct().filter { link ->
                val uri = android.net.Uri.parse(link)
                uri.scheme == "https" && uri.userInfo == null && uri.port == -1 &&
                  uri.host?.lowercase() in setOf("tiktok.com", "www.tiktok.com", "vt.tiktok.com", "vm.tiktok.com",
                    "instagram.com", "www.instagram.com", "youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be")
              }
            links.singleOrNull()?.let { parts.add(it) }
          }
        }
        addPart(plain, html)
        if (parts.isEmpty()) {
          intent.getCharSequenceArrayListExtra(android.content.Intent.EXTRA_TEXT)?.take(16)?.forEach {
            addPart(it.toString(), null)
          }
        }
        if (parts.isEmpty()) intent.clipData?.let { clip ->
          for (i in 0 until minOf(clip.itemCount, 16)) {
            val item = clip.getItemAt(i)
            addPart(item.text?.toString(), item.htmlText)
          }
        }
        parts.joinToString("\n\n").take(32000)
      }.getOrNull()
      if (text.isNullOrBlank()) return
      intent.action = android.content.Intent.ACTION_SEND
      intent.type = "text/plain"
      intent.putExtra(android.content.Intent.EXTRA_TEXT, text)
    }
  }
