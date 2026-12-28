pub mod bbox;
pub mod error;
pub mod gmaps;
pub mod gpx;
pub mod id;
pub mod link;
pub mod list;
pub mod pagination;
pub mod patch;
pub mod search;
pub mod spot;
pub mod visit;

pub use bbox::{BBox, LngFilter};
pub use error::DomainError;
pub use gmaps::{
    ResolveUrlResponse, ResolvedUrlCoords, extract_gmaps_coords, is_allowed_gmaps_host,
    is_short_gmaps_host, parse_gmaps_place_slug, refine_gmaps_title,
    strip_leading_title_from_location, unwrap_consent_url, validate_google_place_id,
};
pub use gpx::{
    ELEVATION_DEADBAND_M, GpxPreview, MAX_GPX_BYTES, MAX_TRACK_NAME_LEN, ParsedGpx, SpotTrack,
    TrackBBox, TrackName, TrackPoint, TrackWaypoint, decompress_gpx, parse_gpx, parse_gpx_preview,
    sanitize_gpx_filename,
};
pub use id::{LinkId, ListId, SpotId, TrackId, VisitId};
pub use link::{
    CreateLinkInput, LinkKind, SpotLink, SpotUrl, UpdateLinkInput, normalize_labels,
    normalize_link_title,
};
pub use list::{List, ListName};
pub use pagination::Paginated;
pub use patch::PatchField;
pub use search::build_fts_query;
pub use spot::{
    Coordinates, CreateSpotInput, ListSpotsFilter, Spot, SpotDetail, SpotSummary, SpotTitle,
    UpdateSpotInput, normalize_location_label,
};
pub use visit::{
    CreateVisitInput, Rating, UpdateVisitInput, Visit, VisitDate, normalize_visit_notes,
};
