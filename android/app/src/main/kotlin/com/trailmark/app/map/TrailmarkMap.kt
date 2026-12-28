package com.trailmark.app.map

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
import com.trailmark.app.data.SpotSummary
import com.trailmark.app.data.SpotTrack
import com.trailmark.app.data.TrackBBox
import com.trailmark.app.data.TrackPoint
import com.trailmark.app.ui.theme.DraftAmber
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SurfaceCanvas
import com.trailmark.app.ui.theme.TrailRust
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import org.maplibre.compose.camera.CameraAnimation
import org.maplibre.compose.camera.CameraFit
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
import org.maplibre.compose.layers.HillshadeLayer
import org.maplibre.compose.layers.LineLayer
import org.maplibre.compose.layers.RasterLayer
import org.maplibre.compose.map.MapRuntime
import org.maplibre.compose.map.MaplibreMap
import org.maplibre.compose.map.rememberMapState
import org.maplibre.compose.sources.GeoJsonData
import org.maplibre.compose.sources.RasterDemEncoding
import org.maplibre.compose.sources.rememberGeoJsonSource
import org.maplibre.compose.sources.rememberRasterDemTileSource
import org.maplibre.compose.sources.rememberRasterTileSource
import org.maplibre.compose.style.BaseStyle
import org.maplibre.compose.util.DpPadding
import org.maplibre.spatialk.geojson.BoundingBox
import org.maplibre.spatialk.geojson.Position
import kotlin.math.abs

sealed interface CameraTarget {
    data class Point(val coords: LatLng, val zoom: Double = 13.5) : CameraTarget
    data class Bounds(val bbox: TrackBBox) : CameraTarget
}

data class FlyToRequest(
    val target: CameraTarget,
    val seq: Int,
)

data class MapPickEvent(
    val rawCoords: LatLng,
    val snappedPlace: SnappedPlaceHit?,
)

private const val ALL_TRACKS_CASING_LAYER_ID = "trailmark-all-tracks-casing"
private const val ALL_TRACKS_LAYER_ID = "trailmark-all-tracks"
private const val SIBLING_TRACKS_CASING_LAYER_ID = "trailmark-sibling-tracks-casing"
private const val SIBLING_TRACKS_LAYER_ID = "trailmark-sibling-tracks"
private const val ACTIVE_TRACK_CASING_LAYER_ID = "trailmark-active-track-casing"
private const val ACTIVE_TRACK_LAYER_ID = "trailmark-active-track"
private const val TRACK_ENDPOINTS_LAYER_ID = "trailmark-track-endpoints"
private const val TRACK_WAYPOINTS_LAYER_ID = "trailmark-track-waypoints"
private const val SPOTS_LAYER_ID = "trailmark-spots-circle"
private const val SELECTED_RING_LAYER_ID = "trailmark-selected-ring"
private const val DRAFT_TRACK_CASING_LAYER_ID = "trailmark-draft-track-casing"
private const val DRAFT_TRACK_LAYER_ID = "trailmark-draft-track"
private const val DRAFT_LAYER_ID = "trailmark-draft-pin"
private const val USER_LOC_LAYER_ID = "trailmark-user-loc"
private const val SCRUB_POINT_LAYER_ID = "trailmark-scrub-point"

// MapLibre Compose adds CameraFit.cameraPadding on top of MaplibreMap.viewportInsets,
// so keep cameraPadding null here and let viewportInsets carry the measured chrome/sheet insets.
internal fun trackBoundsCameraFit(): CameraFit = CameraFit(
    fitPadding = DpPadding(28.dp, 28.dp, 28.dp, 28.dp),
)

@Composable
@UiComposable
fun TrailmarkMap(
    mapRuntime: MapRuntime,
    serverBaseUrl: String,
    tileReloadKey: String,
    mapView: MapViewMode,
    showAllTracks: Boolean,
    spots: List<SpotSummary>,
    selectedSpotId: String?,
    selectedSpotTracks: List<SpotTrack>,
    activeTrackId: String?,
    draftCoords: LatLng?,
    draftTrackCoords: List<List<Double>>? = null,
    scrubPoint: TrackPoint? = null,
    movingCoords: LatLng?,
    userLocation: LatLng?,
    flyTo: FlyToRequest?,
    cameraPadding: DpPadding,
    onSelectSpot: (String) -> Unit,
    onSelectTrack: (String) -> Unit,
    onTapTrackMarker: (String) -> Unit,
    onPickMap: (MapPickEvent) -> Unit,
    onMovePinCoords: (LatLng) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val isMovingPin = movingCoords != null
    val currentOnSelectSpot by rememberUpdatedState(onSelectSpot)
    val currentOnSelectTrack by rememberUpdatedState(onSelectTrack)
    val currentOnTapTrackMarker by rememberUpdatedState(onTapTrackMarker)
    val currentOnPickMap by rememberUpdatedState(onPickMap)
    val currentOnMovePinCoords by rememberUpdatedState(onMovePinCoords)
    val currentIsMovingPin by rememberUpdatedState(isMovingPin)

    val spotsGeoJson = remember(spots, selectedSpotId) {
        buildSpotsGeoJson(spots, selectedSpotId)
    }
    val allTracksGeoJson = remember(spots, showAllTracks, selectedSpotId) {
        buildAllTracksGeoJson(spots, showAllTracks, selectedSpotId)
    }
    val activeTracksBundle = remember(selectedSpotTracks, activeTrackId) {
        buildSelectedTracksGeoJson(selectedSpotTracks, activeTrackId)
    }
    val draftGeoJson = remember(draftCoords, movingCoords) {
        buildSinglePointGeoJson(movingCoords ?: draftCoords)
    }
    val draftTrackGeoJson = remember(draftTrackCoords) {
        buildLineGeoJson(draftTrackCoords)
    }
    val scrubGeoJson = remember(scrubPoint) {
        buildSinglePointGeoJson(scrubPoint?.let { LatLng(it.lat, it.lng) })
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
                val demSource = rememberRasterDemTileSource(
                    tiles = listOf(MapSources.TERRARIUM_DEM_TILES),
                    tileSize = 256,
                    encoding = RasterDemEncoding.Terrarium,
                ) {
                    minZoom = 5
                    maxZoom = 15
                }
                Anchor.Below({ it.type == "symbol" }) {
                    HillshadeLayer(
                        id = "trailmark-hillshade",
                        source = demSource,
                        shadowColor = const(Color(0xFF3F3422)),
                        highlightColor = const(Color.White),
                        illuminationDirection = const(315f),
                        exaggeration = const(0.35f),
                    )
                }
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

        val allTracksSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(allTracksGeoJson))
        val siblingTracksSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(activeTracksBundle.siblings))
        val activeTrackSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(activeTracksBundle.active))
        val endpointsSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(activeTracksBundle.endpoints))
        val waypointsSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(activeTracksBundle.waypoints))
        val spotsSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(spotsGeoJson))
        val draftTrackSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(draftTrackGeoJson))
        val draftSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(draftGeoJson))
        val scrubSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(scrubGeoJson))
        val userLocSource = rememberGeoJsonSource(data = GeoJsonData.JsonString(userLocGeoJson))

        Anchor.Top {
            LineLayer(
                id = ALL_TRACKS_CASING_LAYER_ID,
                source = allTracksSource,
                color = const(SurfaceCanvas),
                width = const(5.dp),
                opacity = const(0.85f),
            )
            LineLayer(
                id = ALL_TRACKS_LAYER_ID,
                source = allTracksSource,
                color = switch(
                    condition(Feature.get("visited").eq(const(true)), const(ForestGreen)),
                    fallback = const(TrailRust),
                ),
                width = const(3.dp),
                opacity = const(0.88f),
                onClick = { features ->
                    val id = (features.firstOrNull()?.properties?.get("spot_id") as? JsonPrimitive)?.contentOrNull
                    if (id != null && !currentIsMovingPin) {
                        currentOnSelectSpot(id)
                        ClickResult.Consume
                    } else {
                        ClickResult.Pass
                    }
                },
            )

            LineLayer(
                id = SIBLING_TRACKS_CASING_LAYER_ID,
                source = siblingTracksSource,
                color = const(SurfaceCanvas),
                width = const(5.dp),
                opacity = const(0.85f),
            )
            LineLayer(
                id = SIBLING_TRACKS_LAYER_ID,
                source = siblingTracksSource,
                color = const(Color(0xFF475569)),
                width = const(2.75.dp),
                opacity = const(0.9f),
                onClick = { features ->
                    val id = (features.firstOrNull()?.properties?.get("track_id") as? JsonPrimitive)?.contentOrNull
                    if (id != null && !currentIsMovingPin) {
                        currentOnSelectTrack(id)
                        ClickResult.Consume
                    } else {
                        ClickResult.Pass
                    }
                },
            )

            LineLayer(
                id = ACTIVE_TRACK_CASING_LAYER_ID,
                source = activeTrackSource,
                color = const(SurfaceCanvas),
                width = const(7.dp),
                opacity = const(0.95f),
            )
            LineLayer(
                id = ACTIVE_TRACK_LAYER_ID,
                source = activeTrackSource,
                color = const(TrailRust),
                width = const(4.dp),
                opacity = const(0.98f),
            )

            CircleLayer(
                id = TRACK_ENDPOINTS_LAYER_ID,
                source = endpointsSource,
                radius = const(5.5.dp),
                color = switch(
                    condition(Feature.get("role").eq(const("start")), const(ForestGreen)),
                    fallback = const(SlateInk),
                ),
                strokeColor = const(SurfaceCanvas),
                strokeWidth = const(2.dp),
                onClick = { features ->
                    val role = (features.firstOrNull()?.properties?.get("role") as? JsonPrimitive)?.contentOrNull
                    if (!currentIsMovingPin) {
                        currentOnTapTrackMarker(if (role == "start") "Route start" else "Route finish")
                        ClickResult.Consume
                    } else {
                        ClickResult.Pass
                    }
                },
            )

            CircleLayer(
                id = TRACK_WAYPOINTS_LAYER_ID,
                source = waypointsSource,
                radius = const(4.5.dp),
                color = const(DraftAmber),
                strokeColor = const(SurfaceCanvas),
                strokeWidth = const(1.8.dp),
                onClick = { features ->
                    val name = (features.firstOrNull()?.properties?.get("name") as? JsonPrimitive)?.contentOrNull
                    if (!currentIsMovingPin) {
                        currentOnTapTrackMarker(name?.takeIf { it.isNotBlank() } ?: "Waypoint")
                        ClickResult.Consume
                    } else {
                        ClickResult.Pass
                    }
                },
            )

            LineLayer(
                id = DRAFT_TRACK_CASING_LAYER_ID,
                source = draftTrackSource,
                color = const(SurfaceCanvas),
                width = const(6.dp),
                opacity = const(0.9f),
            )
            LineLayer(
                id = DRAFT_TRACK_LAYER_ID,
                source = draftTrackSource,
                color = const(DraftAmber),
                width = const(3.5.dp),
                opacity = const(0.95f),
            )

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
                radius = const(16.dp),
                color = const(Color(0x33184D3E)),
                strokeColor = const(ForestGreen),
                strokeWidth = const(2.dp),
            )

            CircleLayer(
                id = SPOTS_LAYER_ID,
                source = spotsSource,
                radius = switch(
                    condition(Feature.get("selected").eq(const(true)), const(10.5.dp)),
                    fallback = const(9.dp),
                ),
                color = switch(
                    condition(Feature.get("visited").eq(const(true)), const(ForestGreen)),
                    fallback = const(SurfaceCanvas),
                ),
                strokeColor = switch(
                    condition(Feature.get("visited").eq(const(true)), const(SurfaceCanvas)),
                    fallback = const(ForestGreen),
                ),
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

            CircleLayer(
                id = SCRUB_POINT_LAYER_ID,
                source = scrubSource,
                radius = const(7.dp),
                color = const(TrailRust),
                strokeColor = const(SurfaceCanvas),
                strokeWidth = const(2.5.dp),
            )
        }
    }

    LaunchedEffect(flyTo?.seq) {
        val request = flyTo ?: return@LaunchedEffect
        runCatching {
            when (val target = request.target) {
                is CameraTarget.Point -> {
                    mapState.animateCamera(
                        update = CameraUpdate(
                            center = Position(longitude = target.coords.lng, latitude = target.coords.lat),
                            zoom = target.zoom,
                        ),
                        animation = CameraAnimation.Ease.Standard,
                    )
                }
                is CameraTarget.Bounds -> {
                    val bbox = target.bbox
                    val isDegenerate =
                        abs(bbox.maxLng - bbox.minLng) < 1e-6 &&
                            abs(bbox.maxLat - bbox.minLat) < 1e-6
                    if (isDegenerate) {
                        mapState.animateCamera(
                            update = CameraUpdate(
                                center = Position(longitude = bbox.minLng, latitude = bbox.minLat),
                                zoom = 14.5,
                            ),
                            animation = CameraAnimation.Ease.Standard,
                        )
                    } else {
                        mapState.animateCameraToBounds(
                            boundingBox = BoundingBox(
                                southwest = Position(longitude = bbox.minLng, latitude = bbox.minLat),
                                northeast = Position(longitude = bbox.maxLng, latitude = bbox.maxLat),
                            ),
                            fit = trackBoundsCameraFit(),
                            animation = CameraAnimation.Ease.Standard,
                        )
                    }
                }
            }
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
        viewportInsets = cameraPadding,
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

private data class SelectedTracksGeoJson(
    val active: String,
    val siblings: String,
    val endpoints: String,
    val waypoints: String,
)

private const val EMPTY_COLLECTION = """{"type":"FeatureCollection","features":[]}"""

private fun buildAllTracksGeoJson(
    spots: List<SpotSummary>,
    showAllTracks: Boolean,
    selectedSpotId: String?,
): String {
    if (!showAllTracks) return EMPTY_COLLECTION
    val obj = buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                for (spot in spots) {
                    if (spot.id == selectedSpotId) continue
                    val coords = spot.primaryPreviewCoords ?: continue
                    if (coords.size < 2) continue
                    add(
                        buildJsonObject {
                            put("type", "Feature")
                            put(
                                "geometry",
                                buildJsonObject {
                                    put("type", "LineString")
                                    put(
                                        "coordinates",
                                        buildJsonArray {
                                            for (pair in coords) {
                                                if (pair.size >= 2) {
                                                    add(
                                                        buildJsonArray {
                                                            add(JsonPrimitive(pair[0]))
                                                            add(JsonPrimitive(pair[1]))
                                                        },
                                                    )
                                                }
                                            }
                                        },
                                    )
                                },
                            )
                            put(
                                "properties",
                                buildJsonObject {
                                    put("spot_id", spot.id)
                                    put("visited", spot.visitCount > 0)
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

private fun buildSelectedTracksGeoJson(
    tracks: List<SpotTrack>,
    activeTrackId: String?,
): SelectedTracksGeoJson {
    val activeTrack = tracks.firstOrNull { it.id == activeTrackId } ?: tracks.firstOrNull()
        ?: return SelectedTracksGeoJson(EMPTY_COLLECTION, EMPTY_COLLECTION, EMPTY_COLLECTION, EMPTY_COLLECTION)

    val activeJson = buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                if (activeTrack.detailPoints.size >= 2) {
                    add(
                        buildJsonObject {
                            put("type", "Feature")
                            put(
                                "geometry",
                                buildJsonObject {
                                    put("type", "LineString")
                                    put(
                                        "coordinates",
                                        buildJsonArray {
                                            for (pt in activeTrack.detailPoints) {
                                                add(
                                                    buildJsonArray {
                                                        add(JsonPrimitive(pt.lng))
                                                        add(JsonPrimitive(pt.lat))
                                                    },
                                                )
                                            }
                                        },
                                    )
                                },
                            )
                            put("properties", buildJsonObject { put("track_id", activeTrack.id) })
                        },
                    )
                }
            },
        )
    }.toString()

    val siblingsJson = buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                for (track in tracks) {
                    if (track.id == activeTrack.id || track.detailPoints.size < 2) continue
                    add(
                        buildJsonObject {
                            put("type", "Feature")
                            put(
                                "geometry",
                                buildJsonObject {
                                    put("type", "LineString")
                                    put(
                                        "coordinates",
                                        buildJsonArray {
                                            for (pt in track.detailPoints) {
                                                add(
                                                    buildJsonArray {
                                                        add(JsonPrimitive(pt.lng))
                                                        add(JsonPrimitive(pt.lat))
                                                    },
                                                )
                                            }
                                        },
                                    )
                                },
                            )
                            put("properties", buildJsonObject { put("track_id", track.id) })
                        },
                    )
                }
            },
        )
    }.toString()

    val endpointsJson = buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                add(pointFeature(activeTrack.startLng, activeTrack.startLat, mapOf("role" to "start")))
                if (!activeTrack.isLoop) {
                    add(pointFeature(activeTrack.endLng, activeTrack.endLat, mapOf("role" to "end")))
                }
            },
        )
    }.toString()

    val waypointsJson = buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                for (wpt in activeTrack.waypoints) {
                    add(pointFeature(wpt.lng, wpt.lat, mapOf("name" to wpt.name)))
                }
            },
        )
    }.toString()

    return SelectedTracksGeoJson(activeJson, siblingsJson, endpointsJson, waypointsJson)
}

private fun pointFeature(lng: Double, lat: Double, props: Map<String, String>) = buildJsonObject {
    put("type", "Feature")
    put(
        "geometry",
        buildJsonObject {
            put("type", "Point")
            put(
                "coordinates",
                buildJsonArray {
                    add(JsonPrimitive(lng))
                    add(JsonPrimitive(lat))
                },
            )
        },
    )
    put(
        "properties",
        buildJsonObject {
            for ((k, v) in props) {
                put(k, v)
            }
        },
    )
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
                                    put("visited", spot.visitCount > 0)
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

private fun buildLineGeoJson(coords: List<List<Double>>?): String {
    if (coords == null || coords.size < 2) return EMPTY_COLLECTION
    return buildJsonObject {
        put("type", "FeatureCollection")
        put(
            "features",
            buildJsonArray {
                add(
                    buildJsonObject {
                        put("type", "Feature")
                        put(
                            "geometry",
                            buildJsonObject {
                                put("type", "LineString")
                                put(
                                    "coordinates",
                                    buildJsonArray {
                                        for (pair in coords) {
                                            if (pair.size >= 2) {
                                                add(
                                                    buildJsonArray {
                                                        add(JsonPrimitive(pair[0]))
                                                        add(JsonPrimitive(pair[1]))
                                                    },
                                                )
                                            }
                                        }
                                    },
                                )
                            },
                        )
                        put("properties", JsonObject(emptyMap()))
                    },
                )
            },
        )
    }.toString()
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
