package com.trailmark.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val TrailmarkLightColorScheme = lightColorScheme(
    primary = ForestGreen,
    onPrimary = Color.White,
    primaryContainer = ForestGreenSoft,
    onPrimaryContainer = ForestGreenDark,
    secondary = SpotVisited,
    onSecondary = Color.White,
    secondaryContainer = SurfaceMuted,
    onSecondaryContainer = SlateInk,
    background = SurfaceCanvas,
    onBackground = SlateInk,
    surface = SurfaceCanvas,
    onSurface = SlateInk,
    surfaceVariant = SurfaceMuted,
    onSurfaceVariant = SlateMuted,
    outline = BorderLight,
    outlineVariant = BorderLight,
    error = DangerRed,
    onError = Color.White,
    errorContainer = DangerRedSoft,
    onErrorContainer = DangerRed,
)

@Composable
fun TrailmarkTheme(
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = TrailmarkLightColorScheme,
        typography = Typography,
        content = content,
    )
}
