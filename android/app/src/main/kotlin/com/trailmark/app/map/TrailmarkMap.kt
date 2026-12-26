package com.trailmark.app.map

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.UiComposable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotStatus
import com.trailmark.app.data.SpotSummary
import com.trailmark.app.ui.theme.DraftAmber
import com.trailmark.app.ui.theme.StatusArchived
import com.trailmark.app.ui.theme.StatusDone
import com.trailmark.app.ui.theme.StatusWant
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import org.maplibre.compose.camera.CameraAnimation
import org.maplibre.compose.camera.CameraPosition
import org.maplibre.compose.camera.CameraUpdate
import org.maplibre.compose.expressions.dsl.Feature
import org.maplibre.compose.expressions.dsl.condition
import org.maplibre.compose.expressions.dsl.const
import org.maplibre.compose.expressions.dsl.eq
import org.maplibre.compose.expressions.dsl.switch
import org.maplibre.compose.interaction.ClickResult
import org.maplibre.compose.interaction.MapInteractions
import org.maplibre.compose.layers.Anchor
import org.maplibre.compose.layers.CircleLayer
import org.maplibre.compose.layers.RasterLayer
import org.maplibre.compose.map.MapRuntime
import org.maplibre.compose.map.MaplibreMap
import org.maplibre.compose.map.rememberMapState
import org.maplibre.compose.sources.GeoJsonData
import org.maplibre.compose.sources.rememberGeoJsonSource
import org.maplibre.compose.sources.rememberRasterTileSource
import org.maplibre.compose.style.BaseStyle
import org.maplibre.spatialk.geojson.Position

data class FlyToRequest(
    val coords: LatLng,
    val zoom: Double = 13.5,
    val seq: Int,
)

data class MapPickEvent(
    val rawCoords: LatLng,
    val snappedPlace: SnappedPlaceHit?,
)

private const val SPOTS_LAYER_ID = "trailmark-spots-circle"
private const val SELECTED_RING_LAYER_ID = "trailmark-selected-ring"
private const val DRAFT_LAYER_ID = "trailmark-draft-pin"
private const val USER_LOC_LAYER_ID = "trailmark-user-loc"

@Composable
@UiComposable
fun TrailmarkMap(
    mapRuntime: MapRuntime,
    serverBaseUrl: String,
    tileReloadKey: String,
    mapView: MapViewMode,
    spots: List<SpotSummary>,
    selectedSpotId: String?,
    draftCoords: LatLng?,
    movingCoords: LatLng?,
    userLocation: LatLng?,
    flyTo: FlyToRequest?,
    contentPadding: PaddingValues,
    onSelectSpot: (String) -> Unit,
    onPickMap: (MapPickEvent) -> Unit,
    onMovePinCoords: (LatLng) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val isMovingPin = movingCoords != null
    val currentOnSelectSpot by rememberUpdatedState(onSelectSpot)
    val currentOnPickMap by rememberUpdatedState(onPickMap)
    val currentOnMovePinCoords by rememberUpdatedState(onMovePinCoords)
    val currentIsMovingPin by rememberUpdatedState(isMovingPin)

    val spotsGeoJson = remember(spots, selectedSpotId) {
        buildSpotsGeoJson(spots, selectedSpotId)
    }
    val draftGeoJson = remember(draftCoords, movingCoords) {
        buildSinglePointGeoJson(movingCoords ?: draftCoords)
    }
    val userLocGeoJson = remember(userLocation) {
        buildSinglePointGeoJson(userLocation)
    }

    val mapState = rememberMapState(
        runtime = mapRuntime,
        baseStyle = BaseStyle.Uri(MapSources.OPENFREEMAP_STYLE_URL),
        initialCameraPosition = CameraPosition(
            center = Position(longitude = 2.765, latitude = 42.121),
            zoom = 9.0,
        ),
    ) {
        when (mapView) {
            MapViewMode.MAP -> Unit
            MapViewMode.TOPO -> {
                key(tileReloadKey) {
                    val topoSource = rememberRasterTileSource(
                        tiles = listOf(MapSources.regionalTopoTileUrl(serverBaseUrl)),
                        tileSize = 256,
                    ) {
                        minZoom = 7
                        maxZoom = 18
                    }
                    Anchor.Top {
                        RasterLayer(
                            id = "trailmark-regional-topo",
                            source = topoSource,
                        )
                    }
                }
            }
            MapViewMode.SATELLITE -> {
                val globalSatSource = rememberRasterTileSource(
                    tiles = listOf(MapSources.EOX_SATELLITE_TILES),
                    tileSize = 256,
                ) {
                    minZoom = 0
                    maxZoom = 13
                }
                key(tileReloadKey) {
                    val regionalSatSource = rememberRasterTileSource(
                        tiles = listOf(MapSources.regionalSatelliteTileUrl(serverBaseUrl)),
                        tileSize = 256,
                    ) {
                        minZoom = 7
                        maxZoom = 18
                    }
                    Anchor.Below({ it.type == "symbol" }) {
                        RasterLayer(id = "trailmark-global-sat", source = globalSatSource)
                        RasterLayer(id = "trailmark-regional-sat", source = regionalSatSource)
                    }
                }
            }
        }

        val spotsSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(spotsGeoJson))
        val draftSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(draftGeoJson))
        val userLocSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(userLocGeoJson))

        Anchor.Top {
            CircleLayer(
                id = USER_LOC_LAYER_ID,
                source = userLocSource,
                radius = const(7.dp),
                color = const(Color(0xFF2563EB)),
                strokeColor = const(Color.White),
                strokeWidth = const(2.5.dp),
            )

            CircleLayer(
                id = SELECTED_RING_LAYER_ID,
                source = spotsSource,
                filter = Feature.get("selected").eq(const(true)),
                radius = const(14.dp),
                color = const(Color(0x33166534)),
                strokeColor = const(StatusWant),
                strokeWidth = const(2.dp),
            )

            CircleLayer(
                id = SPOTS_LAYER_ID,
                source = spotsSource,
                radius = switch(
                    condition(Feature.get("selected").eq(const(true)), const(10.dp)),
                    fallback = const(8.5.dp),
                ),
                color = switch(
                    condition(Feature.get("status").eq(const(SpotStatus.DONE.apiValue)), const(StatusDone)),
                    condition(Feature.get("status").eq(const(SpotStatus.ARCHIVED.apiValue)), const(StatusArchived)),
                    fallback = const(StatusWant),
                ),
                strokeColor = const(Color.White),
                strokeWidth = const(2.5.dp),
                onClick = { features ->
                    val id = (features.firstOrNull()?.properties?.get("id") as? JsonPrimitive)?.contentOrNull
                    if (id != null && !currentIsMovingPin) {
                        currentOnSelectSpot(id)
                        ClickResult.Consume
                    } else {
                        ClickResult.Pass
                    }
                },
            )

            CircleLayer(
                id = DRAFT_LAYER_ID,
                source = draftSource,
                radius = const(10.dp),
                color = const(DraftAmber),
                strokeColor = const(Color.White),
                strokeWidth = const(3.dp),
            )
        }
    }

    LaunchedEffect(flyTo?.seq) {
        val target = flyTo ?: return@LaunchedEffect
        runCatching {
            mapState.animateCamera(
                update = CameraUpdate(
                    center = Position(longitude = target.coords.lng, latitude = target.coords.lat),
                    zoom = target.zoom,
                ),
                animation = CameraAnimation.Ease.Standard,
            )
        }
    }

    val interactions = remember(isMovingPin, mapView) {
        MapInteractions {
            callbacks {
                click {
                    onUnhandled { event ->
                        val pos = event.position ?: return@onUnhandled ClickResult.Pass
                        val coords = LatLng(
                            lat = pos.latitude,
                            lng = pos.longitude,
                        )
                        if (isMovingPin) {
                            currentOnMovePinCoords(coords)
                            ClickResult.Consume
                        } else {
                            scope.launch {
                                val snapped = if (mapView == MapViewMode.TOPO) {
                                    null
                                } else {
                                    querySnappedPlace(mapState, event.screenOffset)
                                }
                                currentOnPickMap(MapPickEvent(rawCoords = coords, snappedPlace = snapped))
                            }
                            ClickResult.Consume
                        }
                    }
                }
            }
        }
    }

    MaplibreMap(
        modifier = modifier.fillMaxSize(),
        state = mapState,
        viewportInsets = contentPadding,
        interactions = interactions,
    )
}

private suspend fun querySnappedPlace(
    mapState: org.maplibre.compose.map.MapState,
    screenOffset: DpOffset,
): SnappedPlaceHit? {
    val tight = DpRect(
        left = screenOffset.x - 10.dp,
        top = screenOffset.y - 10.dp,
        right = screenOffset.x + 10.dp,
        bottom = screenOffset.y + 10.dp,
    )
    val tightFeatures = runCatching { mapState.queryRenderedFeatures(tight) }.getOrDefault(emptyList())
    val tightHit = PlaceSnap.fromRenderedFeatures(tightFeatures)
    if (tightHit != null) return tightHit

    val wide = DpRect(
        left = screenOffset.x - 24.dp,
        top = screenOffset.y - 24.dp,
        right = screenOffset.x + 24.dp,
        bottom = screenOffset.y + 24.dp,
    )
    val wideFeatures = runCatching { mapState.queryRenderedFeatures(wide) }.getOrDefault(emptyList())
    return PlaceSnap.fromRenderedFeatures(wideFeatures)
}

private fun buildSpotsGeoJson(spots: List<SpotSummary>, selectedSpotId: String?): String {
    val obj = buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                for (spot in spots) {
                    add(
                        buildJsonObject {
                            put("type", "Feature")
                            put(
                                "geometry",
                                buildJsonObject {
                                    put("type", "Point")
                                    put(
                                        "coordinates",
                                        buildJsonArray {
                                            add(JsonPrimitive(spot.lng))
                                            add(JsonPrimitive(spot.lat))
                                        },
                                    )
                                },
                            )
                            put(
                                "properties",
                                buildJsonObject {
                                    put("id", spot.id)
                                    put("title", spot.title)
                                    put("status", spot.status.apiValue)
                                    put("selected", spot.id == selectedSpotId)
                                },
                            )
                        },
                    )
                }
            },
        )
    }
    return obj.toString()
}

private fun buildSinglePointGeoJson(coords: LatLng?): String {
    val obj = buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                if (coords != null) {
                    add(
                        buildJsonObject {
                            put("type", "Feature")
                            put(
                                "geometry",
                                buildJsonObject {
                                    put("type", "Point")
                                    put(
                                        "coordinates",
                                        buildJsonArray {
                                            add(JsonPrimitive(coords.lng))
                                            add(JsonPrimitive(coords.lat))
                                        },
                                    )
                                },
                            )
                            put("properties", JsonObject(emptyMap()))
                        },
                    )
                }
            },
        )
    }
    return obj.toString()
}
