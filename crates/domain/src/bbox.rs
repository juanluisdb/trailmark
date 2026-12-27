use crate::DomainError;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum LngFilter {
    All,
    Between {
        min: f64,
        max: f64,
    },
    /// Crosses the ±180° antimeridian (`lng >= min OR lng <= max`).
    Wrapped {
        min: f64,
        max: f64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BBox {
    pub min_lat: f64,
    pub max_lat: f64,
    pub lng: LngFilter,
}

impl BBox {
    /// Parses `minLng,minLat,maxLng,maxLat` and normalizes zoomed-out or antimeridian-crossing map bounds.
    pub fn parse(raw: &str) -> Result<Self, DomainError> {
        let parts: Vec<&str> = raw.split(',').map(str::trim).collect();
        if parts.len() != 4 {
            return Err(DomainError::Validation(
                "bbox must be 'minLng,minLat,maxLng,maxLat'".into(),
            ));
        }
        let nums: Vec<f64> = parts
            .iter()
            .map(|p| {
                p.parse::<f64>()
                    .map_err(|_| DomainError::Validation(format!("invalid bbox coordinate '{p}'")))
            })
            .collect::<Result<_, _>>()?;

        if nums.iter().any(|n| !n.is_finite()) {
            return Err(DomainError::Validation(
                "bbox coordinates must be finite".into(),
            ));
        }

        let (raw_min_lng, raw_min_lat, raw_max_lng, raw_max_lat) =
            (nums[0], nums[1], nums[2], nums[3]);

        let min_lat = raw_min_lat.clamp(-90.0, 90.0);
        let max_lat = raw_max_lat.clamp(-90.0, 90.0);
        if min_lat > max_lat {
            return Err(DomainError::Validation(
                "bbox minLat must be <= maxLat".into(),
            ));
        }

        let lng = if raw_max_lng - raw_min_lng >= 360.0 {
            LngFilter::All
        } else {
            let min = wrap_lng(raw_min_lng);
            let max = wrap_lng(raw_max_lng);
            if min <= max {
                LngFilter::Between { min, max }
            } else {
                LngFilter::Wrapped { min, max }
            }
        };

        Ok(Self {
            min_lat,
            max_lat,
            lng,
        })
    }
}

fn wrap_lng(lng: f64) -> f64 {
    if (-180.0..=180.0).contains(&lng) {
        return lng;
    }
    let wrapped = ((lng + 180.0).rem_euclid(360.0)) - 180.0;
    if wrapped == -180.0 && lng > 0.0 {
        180.0
    } else {
        wrapped
    }
}

#[cfg(test)]
mod tests {
    use super::{BBox, LngFilter};

    #[test]
    fn bbox_handles_standard_zoomed_out_and_antimeridian() {
        let standard = BBox::parse("-1.5,42.0,2.5,43.0").unwrap();
        assert_eq!(standard.min_lat, 42.0);
        assert_eq!(standard.max_lat, 43.0);
        assert_eq!(
            standard.lng,
            LngFilter::Between {
                min: -1.5,
                max: 2.5
            }
        );

        let zoomed_out = BBox::parse("-240,-95,210,95").unwrap();
        assert_eq!(zoomed_out.min_lat, -90.0);
        assert_eq!(zoomed_out.max_lat, 90.0);
        assert_eq!(zoomed_out.lng, LngFilter::All);

        let wrapped = BBox::parse("170,10,195,20").unwrap();
        assert_eq!(
            wrapped.lng,
            LngFilter::Wrapped {
                min: 170.0,
                max: -165.0
            }
        );
    }

    #[test]
    fn bbox_rejects_inverted_lat_and_nan() {
        assert!(BBox::parse("0,45,10,40").is_err());
        assert!(BBox::parse("0,NaN,10,40").is_err());
        assert!(BBox::parse("0,10,20").is_err());
    }
}
