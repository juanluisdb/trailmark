package com.trailmark.app.domain

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.net.URLDecoder
import java.util.Locale

data class LinkPreset(val id: String, val label: String)

object LinkHelpers {
    val PRESETS: List<LinkPreset> = listOf(
        LinkPreset("route", "Route"),
        LinkPreset("parking", "Parking"),
        LinkPreset("trailhead", "Trailhead"),
        LinkPreset("food", "Food"),
        LinkPreset("refuge", "Refuge"),
        LinkPreset("video", "Video"),
    )

    fun defaultLabelsForUrl(rawUrl: String): List<String> {
        val url = parseHttpUrl(rawUrl) ?: return emptyList()
        val host = url.host.lowercase(Locale.US)
        if (host == "wikiloc.com" || host.endsWith(".wikiloc.com") || host == "loc.wiki") {
            return listOf("route")
        }
        if (
            host == "tiktok.com" ||
            host.endsWith(".tiktok.com") ||
            host == "instagram.com" ||
            host.endsWith(".instagram.com")
        ) {
            return listOf("video")
        }
        return emptyList()
    }

    fun formatLabel(label: String): String {
        val preset = PRESETS.firstOrNull { it.id.equals(label, ignoreCase = true) }
        return preset?.label ?: label
    }

    data class LinkDisplay(val primary: String, val host: String)

    fun formatDisplay(rawUrl: String, title: String? = null): LinkDisplay {
        val url = parseHttpUrl(rawUrl)
        val trimmedTitle = title?.trim()?.takeIf { it.isNotEmpty() }
        if (url == null) {
            return LinkDisplay(primary = trimmedTitle ?: rawUrl, host = "")
        }
        val host = url.host.removePrefix("www.").removePrefix("WWW.")
        if (trimmedTitle != null) {
            return LinkDisplay(primary = trimmedTitle, host = host)
        }

        val path = url.encodedPath.trimEnd('/')
        val segments = path.split('/').filter { it.isNotBlank() }
        val meaningful = segments.asReversed().firstOrNull { seg ->
            seg.length > 2 &&
                !seg.all(Char::isDigit) &&
                seg != "place" &&
                seg != "video"
        }
        if (meaningful != null) {
            val cleaned = safeDecode(meaningful.replace('+', ' '))
                .replace(Regex("[-_]+"), " ")
                .replace(Regex("\\s+\\d{4,}$"), "")
                .trim()
            if (cleaned.length >= 3) {
                val cap = cleaned.replaceFirstChar {
                    if (it.isLowerCase()) it.titlecase(Locale.getDefault()) else it.toString()
                }
                return LinkDisplay(primary = cap, host = host)
            }
        }
        return LinkDisplay(primary = "$host$path", host = host)
    }

    fun buildGeoIntentUri(lat: Double, lng: Double, label: String): String {
        val coords = String.format(Locale.US, "%.6f,%.6f", lat, lng)
        val encodedLabel = java.net.URLEncoder.encode(label.ifBlank { coords }, "UTF-8")
            .replace("+", "%20")
        return "geo:$coords?q=$coords($encodedLabel)"
    }

    private fun parseHttpUrl(raw: String): HttpUrl? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        val url = trimmed.toHttpUrlOrNull() ?: return null
        if (url.scheme != "http" && url.scheme != "https") return null
        return url
    }

    private fun safeDecode(raw: String): String =
        runCatching { URLDecoder.decode(raw, "UTF-8") }.getOrDefault(raw)
}
