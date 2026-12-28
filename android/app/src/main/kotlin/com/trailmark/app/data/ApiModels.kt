package com.trailmark.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

sealed class PatchField<out T> {
    data object Missing : PatchField<Nothing>()
    data object Null : PatchField<Nothing>()
    data class Value<T>(val value: T) : PatchField<T>()

    companion object {
        fun <T> ofNullable(value: T?): PatchField<T> =
            if (value == null) Null else Value(value)
    }
}

@Serializable
enum class LinkKind(val displayLabel: String) {
    @SerialName("wikiloc")
    WIKILOC("Wikiloc"),

    @SerialName("google_maps")
    GOOGLE_MAPS("Google Maps"),

    @SerialName("tiktok")
    TIKTOK("TikTok"),

    @SerialName("instagram")
    INSTAGRAM("Instagram"),

    @SerialName("web")
    WEB("Web"),
}

@Serializable
data class ApiErrorBody(
    val code: String = "error",
    val message: String = "Request failed",
)

@Serializable
data class AuthStatusResponse(
    @SerialName("auth_required") val authRequired: Boolean,
    val authenticated: Boolean,
)

@Serializable
data class TrackBBox(
    @SerialName("min_lat") val minLat: Double,
    @SerialName("max_lat") val maxLat: Double,
    @SerialName("min_lng") val minLng: Double,
    @SerialName("max_lng") val maxLng: Double,
)

@Serializable
data class TrackPoint(
    val lat: Double,
    val lng: Double,
    @SerialName("ele_m") val eleM: Double? = null,
    @SerialName("dist_m") val distM: Double,
)

@Serializable
data class TrackWaypoint(
    val name: String,
    val desc: String? = null,
    val lat: Double,
    val lng: Double,
    @SerialName("ele_m") val eleM: Double? = null,
)

@Serializable
data class SpotTrack(
    val id: String,
    @SerialName("spot_id") val spotId: String,
    val name: String,
    val filename: String,
    @SerialName("distance_m") val distanceM: Double,
    @SerialName("elevation_gain_m") val elevationGainM: Double? = null,
    @SerialName("elevation_loss_m") val elevationLossM: Double? = null,
    @SerialName("min_ele_m") val minEleM: Double? = null,
    @SerialName("max_ele_m") val maxEleM: Double? = null,
    @SerialName("start_lat") val startLat: Double,
    @SerialName("start_lng") val startLng: Double,
    @SerialName("end_lat") val endLat: Double,
    @SerialName("end_lng") val endLng: Double,
    val bbox: TrackBBox,
    @SerialName("is_loop") val isLoop: Boolean,
    @SerialName("point_count") val pointCount: Int,
    @SerialName("preview_coords") val previewCoords: List<List<Double>> = emptyList(),
    @SerialName("detail_points") val detailPoints: List<TrackPoint> = emptyList(),
    val waypoints: List<TrackWaypoint> = emptyList(),
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class SpotSummary(
    val id: String,
    val title: String,
    @SerialName("location_label") val locationLabel: String? = null,
    val lat: Double,
    val lng: Double,
    val summary: String? = null,
    @SerialName("list_ids") val listIds: List<String> = emptyList(),
    @SerialName("visit_count") val visitCount: Int = 0,
    @SerialName("last_visited_on") val lastVisitedOn: String? = null,
    @SerialName("last_rating") val lastRating: Int? = null,
    @SerialName("track_count") val trackCount: Int = 0,
    @SerialName("primary_distance_m") val primaryDistanceM: Double? = null,
    @SerialName("primary_elevation_gain_m") val primaryElevationGainM: Double? = null,
    @SerialName("primary_is_loop") val primaryIsLoop: Boolean? = null,
    @SerialName("primary_preview_coords") val primaryPreviewCoords: List<List<Double>>? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class PaginatedSpotSummaries(
    val items: List<SpotSummary>,
    @SerialName("next_cursor") val nextCursor: String? = null,
)

@Serializable
data class Spot(
    val id: String,
    val title: String,
    @SerialName("location_label") val locationLabel: String? = null,
    val lat: Double,
    val lng: Double,
    val summary: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class SpotLink(
    val id: String,
    @SerialName("spot_id") val spotId: String,
    val url: String,
    val kind: LinkKind,
    val title: String? = null,
    val labels: List<String> = emptyList(),
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class Visit(
    val id: String,
    @SerialName("spot_id") val spotId: String,
    @SerialName("track_id") val trackId: String? = null,
    @SerialName("visited_on") val visitedOn: String? = null,
    val rating: Int? = null,
    val notes: String = "",
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class SpotDetail(
    val id: String,
    val title: String,
    @SerialName("location_label") val locationLabel: String? = null,
    val lat: Double,
    val lng: Double,
    val summary: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
    @SerialName("list_ids") val listIds: List<String> = emptyList(),
    val links: List<SpotLink> = emptyList(),
    val visits: List<Visit> = emptyList(),
    val tracks: List<SpotTrack> = emptyList(),
)

@Serializable
data class TrailList(
    val id: String,
    val name: String,
    @SerialName("spot_count") val spotCount: Int = 0,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class ListListsResponse(
    val items: List<TrailList>,
)

@Serializable
data class CreateSpotRequest(
    val title: String,
    @SerialName("location_label") val locationLabel: String? = null,
    val lat: Double,
    val lng: Double,
    val summary: String? = null,
    @SerialName("list_ids") val listIds: List<String> = emptyList(),
    val links: List<CreateLinkRequest> = emptyList(),
)

@Serializable
data class PersistedDraftSave(
    @SerialName("request_id") val requestId: String,
    @SerialName("server_url") val serverUrl: String,
    val payload: CreateSpotRequest,
    @SerialName("had_gpx") val hadGpx: Boolean = false,
)

data class UpdateSpotRequest(
    val title: String? = null,
    val locationLabel: PatchField<String> = PatchField.Missing,
    val lat: Double? = null,
    val lng: Double? = null,
    val summary: PatchField<String> = PatchField.Missing,
)

@Serializable
data class CreateLinkRequest(
    val url: String,
    val title: String? = null,
    val labels: List<String>? = null,
)

data class UpdateLinkRequest(
    val url: String? = null,
    val title: PatchField<String> = PatchField.Missing,
    val labels: List<String>? = null,
)

@Serializable
data class CreateVisitRequest(
    @SerialName("visited_on") val visitedOn: String? = null,
    @SerialName("track_id") val trackId: String? = null,
    val rating: Int? = null,
    val notes: String? = null,
)

data class UpdateVisitRequest(
    val visitedOn: PatchField<String> = PatchField.Missing,
    val trackId: PatchField<String> = PatchField.Missing,
    val rating: PatchField<Int> = PatchField.Missing,
    val notes: String? = null,
)

@Serializable
data class UpdateTrackRequest(
    val name: String,
)

@Serializable
data class GpxPreview(
    val name: String,
    val filename: String,
    @SerialName("distance_m") val distanceM: Double,
    @SerialName("elevation_gain_m") val elevationGainM: Double? = null,
    @SerialName("elevation_loss_m") val elevationLossM: Double? = null,
    @SerialName("min_ele_m") val minEleM: Double? = null,
    @SerialName("max_ele_m") val maxEleM: Double? = null,
    @SerialName("start_lat") val startLat: Double,
    @SerialName("start_lng") val startLng: Double,
    @SerialName("end_lat") val endLat: Double,
    @SerialName("end_lng") val endLng: Double,
    val bbox: TrackBBox,
    @SerialName("is_loop") val isLoop: Boolean,
    @SerialName("point_count") val pointCount: Int,
    @SerialName("preview_coords") val previewCoords: List<List<Double>> = emptyList(),
    val waypoints: List<TrackWaypoint> = emptyList(),
)

@Serializable
data class CreateListRequest(
    val name: String,
)

@Serializable
data class UpdateListRequest(
    val name: String,
)

@Serializable
data class SetSpotListsPayload(
    @SerialName("list_ids") val listIds: List<String>,
)

@Serializable
data class GeocodeResult(
    val title: String,
    val subtitle: String? = null,
    val lat: Double,
    val lng: Double,
)

@Serializable
data class GeocodeResponse(
    val items: List<GeocodeResult>,
)

@Serializable
data class ReverseGeocodeResponse(
    val title: String? = null,
    @SerialName("location_label") val locationLabel: String? = null,
)

@Serializable
data class ResolveUrlRequest(
    val url: String,
)

@Serializable
data class ResolveUrlResponseDto(
    val status: String,
    val lat: Double? = null,
    val lng: Double? = null,
    @SerialName("resolved_url") val resolvedUrl: String,
    @SerialName("suggested_title") val suggestedTitle: String? = null,
    @SerialName("location_label") val locationLabel: String? = null,
    @SerialName("search_query") val searchQuery: String? = null,
)

sealed interface ResolveUrlResult {
    data class Resolved(
        val lat: Double,
        val lng: Double,
        val resolvedUrl: String,
        val suggestedTitle: String? = null,
        val locationLabel: String? = null,
    ) : ResolveUrlResult

    data class NeedsLocation(
        val resolvedUrl: String,
        val suggestedTitle: String? = null,
        val searchQuery: String? = null,
    ) : ResolveUrlResult
}
