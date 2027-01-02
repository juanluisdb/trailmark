package com.trailmark.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.ConnectionCheckResult
import com.trailmark.app.data.ServerConfig
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.DangerRedSoft
import com.trailmark.app.ui.theme.DraftAmber
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenSoft
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SurfaceCanvas
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(
    currentConfig: ServerConfig,
    onTestConnection: suspend (
        serverUrl: String,
        apiToken: String,
        cfAccessClientId: String,
        cfAccessClientSecret: String,
    ) -> ConnectionCheckResult,
    onDismiss: () -> Unit,
    onSave: suspend (
        serverUrl: String,
        apiToken: String,
        cfAccessClientId: String,
        cfAccessClientSecret: String,
    ) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()

    var serverUrl by remember(currentConfig) { mutableStateOf(currentConfig.serverUrl) }
    var apiToken by remember(currentConfig) { mutableStateOf(currentConfig.apiToken) }
    var cfAccessClientId by remember(currentConfig) { mutableStateOf(currentConfig.cfAccessClientId) }
    var cfAccessClientSecret by remember(currentConfig) { mutableStateOf(currentConfig.cfAccessClientSecret) }
    var showToken by remember { mutableStateOf(false) }
    var showCfSecret by remember { mutableStateOf(false) }
    var testing by remember { mutableStateOf(false) }
    var checkResult by remember { mutableStateOf<ConnectionCheckResult?>(null) }

    val cleartextWarning = remember(serverUrl) { ServerConfig.isCleartextPublicHost(serverUrl) }
    val halfConfiguredCfAccess =
        cfAccessClientId.isNotBlank() != cfAccessClientSecret.isNotBlank()

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = SurfaceCanvas,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 20.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                text = "Server connection",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = "Connect via adb reverse (http://127.0.0.1:8080), your LAN/Tailscale IP, or an HTTPS URL.",
                style = MaterialTheme.typography.bodySmall,
                color = SlateMuted,
            )

            OutlinedTextField(
                value = serverUrl,
                onValueChange = {
                    serverUrl = it
                    checkResult = null
                },
                label = { Text("Server URL") },
                placeholder = { Text("https://trailmark.example.com") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                modifier = Modifier.fillMaxWidth(),
            )

            if (cleartextWarning) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xFFFEF3C7),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.WarningAmber,
                            contentDescription = null,
                            tint = DraftAmber,
                        )
                        Text(
                            text = "Plain HTTP on a public host sends credentials unencrypted. Use HTTPS or Tailscale outside your LAN.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Color(0xFF92400E),
                        )
                    }
                }
            }

            OutlinedTextField(
                value = apiToken,
                onValueChange = {
                    apiToken = it
                    checkResult = null
                },
                label = { Text("API Token (optional)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Password,
                    autoCorrectEnabled = false,
                ),
                visualTransformation = if (showToken) {
                    VisualTransformation.None
                } else {
                    PasswordVisualTransformation()
                },
                trailingIcon = {
                    IconButton(onClick = { showToken = !showToken }) {
                        Icon(
                            imageVector = if (showToken) {
                                Icons.Outlined.VisibilityOff
                            } else {
                                Icons.Outlined.Visibility
                            },
                            contentDescription = if (showToken) "Hide token" else "Show token",
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )

            HorizontalDivider()

            Text(
                text = "Cloudflare Access (optional)",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Medium,
            )

            OutlinedTextField(
                value = cfAccessClientId,
                onValueChange = {
                    cfAccessClientId = it
                    checkResult = null
                },
                label = { Text("Service Token Client ID") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            OutlinedTextField(
                value = cfAccessClientSecret,
                onValueChange = {
                    cfAccessClientSecret = it
                    checkResult = null
                },
                label = { Text("Service Token Client Secret") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Password,
                    autoCorrectEnabled = false,
                ),
                visualTransformation = if (showCfSecret) {
                    VisualTransformation.None
                } else {
                    PasswordVisualTransformation()
                },
                trailingIcon = {
                    IconButton(onClick = { showCfSecret = !showCfSecret }) {
                        Icon(
                            imageVector = if (showCfSecret) {
                                Icons.Outlined.VisibilityOff
                            } else {
                                Icons.Outlined.Visibility
                            },
                            contentDescription = if (showCfSecret) "Hide secret" else "Show secret",
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )

            if (halfConfiguredCfAccess) {
                Text(
                    text = "Enter both Client ID and Client Secret to send Cloudflare Access headers.",
                    style = MaterialTheme.typography.bodySmall,
                    color = DraftAmber,
                )
            }

            checkResult?.let { result ->
                val (bg, fg, icon, text) = when (result) {
                    ConnectionCheckResult.ConnectedOpen -> Quad(
                        ForestGreenSoft,
                        ForestGreen,
                        Icons.Outlined.CheckCircle,
                        "Connected (no token required on this server)",
                    )
                    ConnectionCheckResult.ConnectedAuthenticated -> Quad(
                        ForestGreenSoft,
                        ForestGreen,
                        Icons.Outlined.CheckCircle,
                        "Connected and authenticated",
                    )
                    ConnectionCheckResult.Unauthorized -> Quad(
                        DangerRedSoft,
                        DangerRed,
                        Icons.Outlined.ErrorOutline,
                        "Server reachable, but credentials are missing or invalid",
                    )
                    is ConnectionCheckResult.Unreachable -> Quad(
                        DangerRedSoft,
                        DangerRed,
                        Icons.Outlined.ErrorOutline,
                        result.reason,
                    )
                }
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = bg,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(imageVector = icon, contentDescription = null, tint = fg)
                        Text(
                            text = text,
                            style = MaterialTheme.typography.bodySmall,
                            color = fg,
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(4.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = {
                        testing = true
                        scope.launch {
                            try {
                                checkResult = onTestConnection(
                                    serverUrl,
                                    apiToken,
                                    cfAccessClientId,
                                    cfAccessClientSecret,
                                )
                            } finally {
                                testing = false
                            }
                        }
                    },
                    enabled = !testing && serverUrl.isNotBlank(),
                    modifier = Modifier.weight(1f),
                ) {
                    if (testing) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    } else {
                        Text("Test connection")
                    }
                }
                Button(
                    onClick = {
                        scope.launch {
                            onSave(
                                serverUrl,
                                apiToken,
                                cfAccessClientId,
                                cfAccessClientSecret,
                            )
                            onDismiss()
                        }
                    },
                    enabled = serverUrl.isNotBlank(),
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Save")
                }
            }
        }
    }
}

private data class Quad<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)
