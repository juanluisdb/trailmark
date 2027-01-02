package com.trailmark.app.data

import okhttp3.Interceptor
import okhttp3.Response

object SkipScopedAuth

class ScopedAuthInterceptor(
    private val configProvider: () -> ServerConfig,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        if (original.tag(SkipScopedAuth::class.java) != null) {
            return chain.proceed(original)
        }
        val headers = configProvider().authHeadersForUrl(original.url)
        if (headers.isEmpty()) {
            return chain.proceed(original)
        }
        val builder = original.newBuilder()
        headers.forEach { (name, value) -> builder.header(name, value) }
        return chain.proceed(builder.build())
    }
}
