package com.trailmark.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import com.trailmark.app.domain.ShareIntentParser
import com.trailmark.app.map.LocationTracker
import com.trailmark.app.ui.HomeScreen
import com.trailmark.app.ui.TrailmarkViewModel
import com.trailmark.app.ui.theme.TrailmarkTheme

class MainActivity : ComponentActivity() {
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
        enableEdgeToEdge()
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
                ShareIntentParser.parseSharedText(text, subject)?.let { payload ->
                    viewModel.handleSharedLink(payload)
                }
            }
            Intent.ACTION_VIEW -> {
                val uri = intent.dataString
                ShareIntentParser.parseGeoUri(uri)?.let { geo ->
                    viewModel.handleSharedGeo(geo)
                }
            }
        }
    }
}
