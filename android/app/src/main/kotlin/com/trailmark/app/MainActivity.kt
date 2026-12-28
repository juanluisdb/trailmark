package com.trailmark.app

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.core.content.IntentCompat
import androidx.lifecycle.lifecycleScope
import com.trailmark.app.domain.GpxReadResult
import com.trailmark.app.domain.ShareIntentParser
import com.trailmark.app.domain.readBoundedGpx
import com.trailmark.app.map.LocationTracker
import com.trailmark.app.ui.HomeScreen
import com.trailmark.app.ui.TrailmarkViewModel
import com.trailmark.app.ui.theme.TrailmarkTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    private var incomingGpxJob: Job? = null

    private val viewModel: TrailmarkViewModel by viewModels {
        val app = application as TrailmarkApp
        TrailmarkViewModel.Factory(
            api = app.api,
            settingsStore = app.settingsStore,
            locationTracker = LocationTracker(applicationContext),
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        val app = application as TrailmarkApp

        if (savedInstanceState == null) {
            dispatchIncomingIntent(intent)
        }

        setContent {
            TrailmarkTheme {
                HomeScreen(
                    viewModel = viewModel,
                    mapRuntime = app.mapRuntime,
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        dispatchIncomingIntent(intent)
    }

    private fun dispatchIncomingIntent(intent: Intent?) {
        if (intent == null) return
        when (intent.action) {
            Intent.ACTION_SEND -> {
                val text = intent.getStringExtra(Intent.EXTRA_TEXT)
                val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
                val parsedText = ShareIntentParser.parseSharedText(text, subject)
                val isPlainText = intent.type.equals("text/plain", ignoreCase = true)
                val streamUri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                    ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri

                if (isPlainText && parsedText != null) {
                    viewModel.handleSharedLink(parsedText)
                } else if (streamUri != null) {
                    loadIncomingGpxUri(streamUri)
                } else if (parsedText != null) {
                    viewModel.handleSharedLink(parsedText)
                }
            }
            Intent.ACTION_VIEW -> {
                val dataUri = intent.data
                if (dataUri?.scheme.equals("geo", ignoreCase = true)) {
                    ShareIntentParser.parseGeoUri(intent.dataString)?.let { geo ->
                        viewModel.handleSharedGeo(geo)
                    }
                } else if (dataUri != null) {
                    loadIncomingGpxUri(dataUri)
                }
            }
        }
    }

    private fun loadIncomingGpxUri(uri: Uri) {
        val resolver = contentResolver
        incomingGpxJob?.cancel()
        incomingGpxJob = lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                readBoundedGpx(resolver, uri)
            }
            when (loaded) {
                is GpxReadResult.Ok -> viewModel.handleSharedGpx(loaded.displayName, loaded.bytes)
                GpxReadResult.TooLarge -> viewModel.notify("GPX file exceeds the 10 MB limit")
                GpxReadResult.Failed -> viewModel.notify("Could not read GPX file")
            }
        }
    }
}
