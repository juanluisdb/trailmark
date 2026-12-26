pub mod bbox;
pub mod error;
pub mod id;
pub mod pagination;
pub mod patch;
pub mod spot;

pub use bbox::{BBox, LngFilter};
pub use error::DomainError;
pub use id::{LinkId, ListId, SpotId, VisitId};
pub use pagination::Paginated;
pub use patch::PatchField;
pub use spot::{
    Coordinates, CreateSpotInput, ListSpotsFilter, Spot, SpotDetail, SpotStatus, SpotSummary,
    SpotTitle, UpdateSpotInput,
};
