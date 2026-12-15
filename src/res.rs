use std::error::Error;

#[derive(Debug, Clone)]
pub struct Resolution {
    pub width: u32,
    pub height: u32,
    pub aspect_label: &'static str,
    pub enemy_stretch_percent: u8,
    pub horizontal_fov_loss: u8,
    pub native_height: bool,
}

#[derive(Debug, Clone)]
pub struct FpsRecommendation {
    pub resolution: Resolution,
    pub pixel_reduction_percent: f64,
    pub estimated_fps: f64,
}

const ASPECTS: [(&str, u32, u32, u8, u8); 4] = [
    ("16:9", 16, 9, 0, 0),
    ("16:10", 16, 10, 11, 3),
    ("4:3", 4, 3, 33, 8),
    ("5:4", 5, 4, 42, 10),
];

const COMMON_RESOLUTIONS: [(u32, u32); 6] = [
    (1366, 768),
    (1366, 960),
    (1600, 900),
    (1280, 720),
    (1280, 960),
    (1280, 1024),
];

pub fn recommend(native_width: u32, native_height: u32) -> Result<Vec<Resolution>, Box<dyn Error>> {
    if native_width == 0 || native_height == 0 {
        return Err("A resolução nativa deve ser maior que zero.".into());
    }

    let mut candidates = Vec::new();
    let mut heights = vec![native_height, 2160, 1440, 1200, 1080, 1024, 960];
    heights.retain(|height| *height <= native_height && *height >= 960);
    heights.sort_unstable();
    heights.dedup();
    heights.reverse();

    let mut raw_candidates = COMMON_RESOLUTIONS.to_vec();
    raw_candidates.push((native_width, native_height));
    for height in heights {
        for (_, numerator, denominator, _, _) in ASPECTS {
            let width_product = u64::from(height) * u64::from(numerator);
            if width_product % u64::from(denominator) != 0 {
                continue;
            }
            let width = (width_product / u64::from(denominator)) as u32;
            raw_candidates.push((width, height));
        }
    }

    raw_candidates.sort_unstable();
    raw_candidates.dedup();
    for (width, height) in raw_candidates {
        if width % 2 != 0 || height % 2 != 0 || height < 960 || height > native_height {
            continue;
        }
        let Some((label, _, _, stretch, fov_loss)) =
            ASPECTS.iter().find(|(_, numerator, denominator, _, _)| {
                u64::from(width) * u64::from(*denominator)
                    == u64::from(height) * u64::from(*numerator)
            })
        else {
            continue;
        };
        candidates.push(Resolution {
            width,
            height,
            aspect_label: *label,
            enemy_stretch_percent: *stretch,
            horizontal_fov_loss: *fov_loss,
            native_height: height == native_height,
        });
    }

    candidates.sort_by_key(|candidate| (!candidate.native_height, candidate.width));
    Ok(candidates)
}

pub fn estimate_competitive_fps(
    current_width: u32,
    current_height: u32,
    average_fps: f64,
) -> Result<FpsRecommendation, Box<dyn Error>> {
    if current_width == 0
        || current_height < 2
        || current_width > 32_768
        || current_height > 32_768
        || !average_fps.is_finite()
        || average_fps <= 0.0
    {
        return Err("Informe uma resolução válida e uma média de FPS maior que zero.".into());
    }

    let height = current_height & !1;
    let width = ((u64::from(height) * 4 / 3) & !1) as u32;
    if width == 0 {
        return Err("Não foi possível calcular a resolução 4:3.".into());
    }

    let current_pixels = u64::from(current_width) * u64::from(current_height);
    let recommended_pixels = u64::from(width) * u64::from(height);
    let pixel_reduction_percent = (1.0 - recommended_pixels as f64 / current_pixels as f64) * 100.0;
    let estimated_fps = average_fps * current_pixels as f64 / recommended_pixels as f64;
    if !estimated_fps.is_finite() {
        return Err("A estimativa de FPS excedeu o intervalo numérico.".into());
    }

    Ok(FpsRecommendation {
        resolution: Resolution {
            width,
            height,
            aspect_label: "4:3",
            enemy_stretch_percent: 33,
            horizontal_fov_loss: 8,
            native_height: height == current_height,
        },
        pixel_reduction_percent,
        estimated_fps,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_native_height_targets_and_stretch_metrics() {
        let results = recommend(1920, 1080).expect("valid monitor dimensions");
        assert!(results
            .iter()
            .any(|r| r.width == 1920 && r.height == 1080 && r.enemy_stretch_percent == 0));
        assert!(results
            .iter()
            .any(|r| r.width == 1440 && r.height == 1080 && r.enemy_stretch_percent == 33));
        assert!(results
            .iter()
            .any(|r| r.width == 1728 && r.height == 1080 && r.horizontal_fov_loss == 3));
        assert!(results
            .iter()
            .any(|r| r.width == 1350 && r.height == 1080 && r.horizontal_fov_loss == 10));
    }

    #[test]
    fn filters_odd_tilted_and_too_short_resolutions() {
        let results = recommend(1366, 768).expect("nonzero dimensions");
        assert!(!results.iter().any(|r| r.width == 1366 && r.height == 768));
        let results = recommend(1920, 1080).expect("nonzero dimensions");
        assert!(!results.iter().any(|r| r.width == 1366 && r.height == 960));
        assert!(!results.iter().any(|r| r.width == 1280 && r.height == 720));
        assert!(!results.iter().any(|r| r.width == 1366 && r.height == 768));
        assert!(recommend(0, 1080).is_err());
    }

    #[test]
    fn estimates_fps_from_pixel_count_and_recommends_competitive_4_3() {
        let estimate = estimate_competitive_fps(1920, 1080, 200.0).expect("valid input");
        assert_eq!(estimate.resolution.width, 1440);
        assert_eq!(estimate.resolution.height, 1080);
        assert!((estimate.pixel_reduction_percent - 25.0).abs() < 0.01);
        assert!((estimate.estimated_fps - (200.0 * 4.0 / 3.0)).abs() < 0.01);

        let lower_resolution = estimate_competitive_fps(1280, 720, 144.0).expect("valid input");
        assert_eq!(lower_resolution.resolution.width, 960);
        assert_eq!(lower_resolution.resolution.height, 720);
    }

    #[test]
    fn rejects_invalid_fps_estimate_inputs() {
        assert!(estimate_competitive_fps(0, 1080, 200.0).is_err());
        assert!(estimate_competitive_fps(1920, 1080, 0.0).is_err());
        assert!(estimate_competitive_fps(1920, 1080, f64::INFINITY).is_err());
    }
}
