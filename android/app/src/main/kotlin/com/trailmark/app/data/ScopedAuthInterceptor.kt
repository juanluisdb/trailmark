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
        val header = configProvider().authHeaderForUrl(original.url)
        if (header == null) {
            return chain.proceed(original)
        }
        val authed = original.newBuilder()
            .header("Authorization", header)
            .build()
        return chain.proceed(authed)
    }
}
