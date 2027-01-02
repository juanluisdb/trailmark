package com.trailmark.app.data

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

data class ServerConfig(
    val serverUrl: String = DEFAULT_SERVER_URL,
    val apiToken: String = "",
    val cfAccessClientId: String = "",
    val cfAccessClientSecret: String = "",
) {
    val normalizedBaseUrl: String
        get() = serverUrl.trim().trimEnd('/')

    val parsedBaseUrl: HttpUrl?
        get() = normalizedBaseUrl.toHttpUrlOrNull()

    fun matchesConfiguredOrigin(requestUrl: HttpUrl): Boolean {
        val base = parsedBaseUrl ?: return false
        return requestUrl.scheme.equals(base.scheme, ignoreCase = true) &&
            requestUrl.host.equals(base.host, ignoreCase = true) &&
            requestUrl.port == base.port
    }

    fun matchesConfiguredOrigin(rawUrl: String): Boolean {
        val parsed = rawUrl.toHttpUrlOrNull() ?: return false
        return matchesConfiguredOrigin(parsed)
    }

    fun authHeadersForUrl(url: HttpUrl): Map<String, String> {
        if (!matchesConfiguredOrigin(url)) return emptyMap()
        return buildAuthHeaders(apiToken, cfAccessClientId, cfAccessClientSecret)
    }

    fun authHeadersForUrl(rawUrl: String): Map<String, String> {
        val parsed = rawUrl.toHttpUrlOrNull() ?: return emptyMap()
        return authHeadersForUrl(parsed)
    }

    fun authHeaderForUrl(rawUrl: String): String? = authHeadersForUrl(rawUrl)["Authorization"]

    fun authHeaderForUrl(url: HttpUrl): String? = authHeadersForUrl(url)["Authorization"]

    companion object {
        const val DEFAULT_SERVER_URL = "http://127.0.0.1:8080"
        const val CF_ACCESS_CLIENT_ID_HEADER = "CF-Access-Client-Id"
        const val CF_ACCESS_CLIENT_SECRET_HEADER = "CF-Access-Client-Secret"

        fun buildAuthHeaders(
            apiToken: String,
            cfAccessClientId: String,
            cfAccessClientSecret: String,
        ): Map<String, String> {
            val headers = LinkedHashMap<String, String>(3)
            val token = apiToken.trim()
            if (token.isNotEmpty()) {
                headers["Authorization"] = "Bearer $token"
            }
            val clientId = cfAccessClientId.trim()
            val clientSecret = cfAccessClientSecret.trim()
            if (clientId.isNotEmpty() && clientSecret.isNotEmpty()) {
                headers[CF_ACCESS_CLIENT_ID_HEADER] = clientId
                headers[CF_ACCESS_CLIENT_SECRET_HEADER] = clientSecret
            }
            return headers
        }

        fun isCleartextPublicHost(rawUrl: String): Boolean {
            val parsed = rawUrl.trim().toHttpUrlOrNull() ?: return false
            if (!parsed.scheme.equals("http", ignoreCase = true)) return false
            val host = parsed.host.lowercase()
            if (host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "10.0.2.2") {
                return false
            }
            if (host.endsWith(".local") || host.endsWith(".ts.net")) {
                return false
            }
            val octets = parseIpv4(host) ?: return true
            val (a, b, _, _) = octets
            if (a == 127) return false
            if (a == 10) return false
            if (a == 172 && b in 16..31) return false
            if (a == 192 && b == 168) return false
            // Tailscale CGNAT range 100.64.0.0/10
            if (a == 100 && b in 64..127) return false
            return true
        }

        private fun parseIpv4(host: String): IntArray? {
            val parts = host.split('.')
            if (parts.size != 4) return null
            val out = IntArray(4)
            for (i in 0..3) {
                val n = parts[i].toIntOrNull() ?: return null
                if (n !in 0..255) return null
                out[i] = n
            }
            return out
        }
    }
}
