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
enum class SpotStatus(val apiValue: String, val displayLabel: String) {
    @SerialName("want_to_go")
    WANT_TO_GO("want_to_go", "Want"),

    @SerialName("done")
    DONE("done", "Done"),

    @SerialName("archived")
    ARCHIVED("archived", "Archived"),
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
data class SpotSummary(
    val id: String,
    val title: String,
    @SerialName("location_label") val locationLabel: String? = null,
    val lat: Double,
    val lng: Double,
    val status: SpotStatus,
    val summary: String? = null,
    @SerialName("list_ids") val listIds: List<String> = emptyList(),
    @SerialName("visit_count") val visitCount: Int = 0,
    @SerialName("last_rating") val lastRating: Int? = null,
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
    val status: SpotStatus,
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
    @SerialName("visited_on") val visitedOn: String,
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
    val status: SpotStatus,
    val summary: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
    @SerialName("list_ids") val listIds: List<String> = emptyList(),
    val links: List<SpotLink> = emptyList(),
    val visits: List<Visit> = emptyList(),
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
    val status: SpotStatus? = null,
    val summary: String? = null,
)

data class UpdateSpotRequest(
    val title: String? = null,
    val locationLabel: PatchField<String> = PatchField.Missing,
    val lat: Double? = null,
    val lng: Double? = null,
    val status: SpotStatus? = null,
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
    @SerialName("visited_on") val visitedOn: String,
    val rating: Int? = null,
    val notes: String? = null,
)

data class UpdateVisitRequest(
    val visitedOn: String? = null,
    val rating: PatchField<Int> = PatchField.Missing,
    val notes: String? = null,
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
data class ResolvedUrlCoords(
    val lat: Double,
    val lng: Double,
    @SerialName("resolved_url") val resolvedUrl: String,
    @SerialName("suggested_title") val suggestedTitle: String? = null,
    @SerialName("location_label") val locationLabel: String? = null,
)
