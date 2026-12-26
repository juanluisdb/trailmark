pub mod bbox;
pub mod error;
pub mod gmaps;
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
    ResolvedUrlCoords, extract_gmaps_coords, is_allowed_gmaps_host, refine_gmaps_title,
    strip_leading_title_from_location, unwrap_consent_url,
};
pub use id::{LinkId, ListId, SpotId, VisitId};
pub use link::{
    CreateLinkInput, LinkKind, SpotLink, SpotUrl, UpdateLinkInput, normalize_labels,
    normalize_link_title,
};
pub use list::{List, ListName};
pub use pagination::Paginated;
pub use patch::PatchField;
pub use search::build_fts_query;
pub use spot::{
    Coordinates, CreateSpotInput, ListSpotsFilter, Spot, SpotDetail, SpotStatus, SpotSummary,
    SpotTitle, UpdateSpotInput, normalize_location_label,
};
pub use visit::{
    CreateVisitInput, Rating, UpdateVisitInput, Visit, VisitDate, normalize_visit_notes,
};
