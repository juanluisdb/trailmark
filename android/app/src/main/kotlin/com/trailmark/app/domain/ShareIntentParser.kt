package com.trailmark.app.domain

import com.trailmark.app.map.LatLng
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.net.URLDecoder
import java.util.Locale

data class SharedLinkPayload(
    val url: String,
    val suggestedTitle: String?,
    val sharedSnippet: String? = null,
    val isGoogleMaps: Boolean,
)

data class SharedGeoPayload(
    val coords: LatLng,
    val suggestedTitle: String?,
)

object ShareIntentParser {
    private val urlRegex = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)
    private val googleMapsDomainRegex = Regex("""^(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$""")
    private val mapsGoogleDomainRegex = Regex("""^maps\.google\.[a-z]{2,3}(?:\.[a-z]{2})?$""")

    fun parseSharedText(rawText: String?, subject: String? = null): SharedLinkPayload? {
        val text = rawText?.trim().orEmpty()
        if (text.isEmpty()) return null
        val match = urlRegex.find(text) ?: return null
        val url = match.value.trimEnd('.', ',', ')', ']', '"', '\'')
        val isGoogleMaps = isGoogleMapsUrl(url)

        val cleanedSubject = subject?.trim()?.takeIf { it.isNotEmpty() && !it.startsWith("http") }
        val nonUrlLines = text.replace(match.value, "")
            .lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .toList()
        val snippet = nonUrlLines
            .joinToString(" ")
            .replace(Regex("\\s+"), " ")
            .trim()
            .takeIf { it.isNotEmpty() }
            ?.take(160)
        // Google Maps puts the place name alone on line 1; generic apps put marketing copy in EXTRA_TEXT.
        val title = if (isGoogleMaps) {
            cleanedSubject ?: nonUrlLines.firstOrNull()?.take(80)
        } else {
            cleanedSubject
        }

        return SharedLinkPayload(
            url = url,
            suggestedTitle = title,
            sharedSnippet = snippet,
            isGoogleMaps = isGoogleMaps,
        )
    }

    fun isGoogleMapsUrl(raw: String): Boolean {
        val candidate = extractUrlCandidate(raw) ?: return false
        val parsed = candidate.toHttpUrlOrNull() ?: return false
        val host = parsed.host.lowercase(Locale.US)
        val path = parsed.encodedPath.lowercase(Locale.US)
        if (host == "maps.app.goo.gl") return true
        if (mapsGoogleDomainRegex.matches(host)) return true
        if (host == "goo.gl" && path.startsWith("/maps")) return true
        if (googleMapsDomainRegex.matches(host) && path.startsWith("/maps")) return true
        return false
    }

    fun normalizeGoogleMapsUrl(raw: String): String {
        val trimmed = raw.trim()
        return if (trimmed.startsWith("http://", ignoreCase = true)) {
            "https://" + trimmed.substring(7)
        } else {
            trimmed
        }
    }

    fun parseGeoUri(rawUri: String?): SharedGeoPayload? {
        val raw = rawUri?.trim().orEmpty()
        if (!raw.startsWith("geo:", ignoreCase = true)) return null
        val body = raw.substring(4)
        val parts = body.split('?', limit = 2)
        // Strip RFC 5870 parameters such as ";crs=wgs84;u=35" before parsing coordinates.
        val mainCoords = parseLatLngPair(parts[0].substringBefore(';'))
        val query = parts.getOrNull(1).orEmpty()

        var queryCoords: LatLng? = null
        var label: String? = null
        for (param in query.split('&')) {
            val kv = param.split('=', limit = 2)
            if (kv.size == 2 && kv[0] == "q") {
                val decoded = runCatching { URLDecoder.decode(kv[1], "UTF-8") }.getOrDefault(kv[1])
                val parenIdx = decoded.indexOf('(')
                if (parenIdx > 0 && decoded.endsWith(')')) {
                    queryCoords = parseLatLngPair(decoded.substring(0, parenIdx))
                    label = decoded.substring(parenIdx + 1, decoded.length - 1).trim().ifEmpty { null }
                } else {
                    queryCoords = parseLatLngPair(decoded)
                    if (queryCoords == null) {
                        label = decoded.trim().ifEmpty { null }
                    }
                }
            }
        }

        val coords = queryCoords ?: mainCoords ?: return null
        if (coords.lat == 0.0 && coords.lng == 0.0) return null
        return SharedGeoPayload(coords = coords, suggestedTitle = label)
    }

    private fun extractUrlCandidate(raw: String): String? {
        val trimmed = raw.trim()
        val match = urlRegex.find(trimmed) ?: return null
        return match.value.trimEnd('.', ',', ')', ']', '"', '\'')
    }

    private fun parseLatLngPair(raw: String): LatLng? {
        val parts = raw.trim().split(',')
        if (parts.size < 2) return null
        val lat = parts[0].trim().toDoubleOrNull() ?: return null
        val lng = parts[1].trim().toDoubleOrNull() ?: return null
        if (lat !in -90.0..90.0 || lng !in -180.0..180.0) return null
        return LatLng(lat, lng)
    }
}
