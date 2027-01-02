package com.trailmark.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import javax.crypto.KeyGenerator

class SecretCipherTest {

    private fun ephemeralAesKey() = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun aesGcmCipher_roundTripsWithRandomIvAndRejectsTampering() {
        val key = ephemeralAesKey()
        val cipher = AesGcmSecretCipher { key }

        val first = cipher.encrypt("synthetic-secret-token")
        val second = cipher.encrypt("synthetic-secret-token")
        assertTrue(first.startsWith(AesGcmSecretCipher.PREFIX))
        assertNotEquals(first, second)
        assertEquals("synthetic-secret-token", cipher.decrypt(first))
        assertEquals("synthetic-secret-token", cipher.decrypt(second))

        // Corrupted ciphertext fails closed to empty string instead of throwing
        val tampered = first.dropLast(4) + "AAAA"
        assertEquals("", cipher.decrypt(tampered))

        // Legacy plaintext stored before encryption upgrade reads cleanly
        assertEquals("legacy-plain-token", cipher.decrypt("legacy-plain-token"))
        assertEquals("", cipher.encrypt(""))
        assertEquals("", cipher.decrypt(""))
    }
}
