// createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe
//! Exercise engine + IELTS settings stored in the `settings` table, with min/max validation
//! (plan exercise-engine-v2 §Exercise generation cronjob).
//! 1. Bounds & defaults — 2. get_exercise_config — 3. set_exercise_config — 4. IELTS band config.

use serde::{Deserialize, Serialize};
use sqlx::PgPool;

pub const KEY_INTERVAL_HOURS: &str = "exercise.interval_hours";
pub const KEY_BATCH_SIZE: &str = "exercise.batch_size";
pub const KEY_LEVEL: &str = "exercise.level";
pub const KEY_BAND_TARGET: &str = "ielts.band_target";

/// Hard cap for the IELTS band target (band 9-only density is out of scope).
pub const MAX_BAND_TARGET: f64 = 8.0;
pub const MIN_BAND_TARGET: f64 = 5.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bounds {
    pub interval_hours: i64,
    pub batch_size: i64,
    pub level: i64,
    pub band_target: f64,
}

/// Config view returned to the frontend: current values plus the allowed min/max.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExerciseConfigView {
    pub interval_hours: i64,
    pub batch_size: i64,
    pub level: i64,
    pub band_target: f64,
    pub min: Bounds,
    pub max: Bounds,
}

fn min_bounds() -> Bounds {
    Bounds { interval_hours: 1, batch_size: 3, level: 1, band_target: MIN_BAND_TARGET }
}

fn max_bounds() -> Bounds {
    Bounds { interval_hours: 24, batch_size: 20, level: 3, band_target: MAX_BAND_TARGET }
}

fn setting_i64(map: &serde_json::Map<String, serde_json::Value>, key: &str, default: i64) -> i64 {
    map.get(key).and_then(|v| v.as_i64()).unwrap_or(default)
}

fn setting_f64(map: &serde_json::Map<String, serde_json::Value>, key: &str, default: f64) -> f64 {
    map.get(key).and_then(|v| v.as_f64()).unwrap_or(default)
}

/// Read the exercise/IELTS config from `settings`, falling back to plan defaults.
pub async fn get_exercise_config(pool: &PgPool) -> anyhow::Result<ExerciseConfigView> {
    let map = crate::db::get_settings(pool).await?;
    Ok(ExerciseConfigView {
        interval_hours: setting_i64(&map, KEY_INTERVAL_HOURS, 4),
        batch_size: setting_i64(&map, KEY_BATCH_SIZE, 5),
        level: setting_i64(&map, KEY_LEVEL, 2),
        band_target: setting_f64(&map, KEY_BAND_TARGET, 7.0),
        min: min_bounds(),
        max: max_bounds(),
    })
}

/// Validate and persist one config key. Accepted keys (with or without the `exercise.` prefix):
/// `interval_hours` (1-24), `batch_size` (3-20), `level` (1-3), `band_target` (5.0-8.0, 0.5 steps).
/// 1. Normalize the key and reject unknown keys.
/// 2. Validate the value against the min/max bounds.
/// 3. Write to the `settings` table.
pub async fn set_exercise_config(pool: &PgPool, key: &str, value: &serde_json::Value) -> anyhow::Result<()> {
    // 1. Normalize key.
    let normalized = key.trim().trim_start_matches("exercise.").trim_start_matches("ielts.");
    let (settings_key, parsed) = match normalized {
        "interval_hours" => {
            let v = value.as_i64().ok_or_else(|| anyhow::anyhow!("interval_hours must be an integer"))?;
            anyhow::ensure!((1..=24).contains(&v), "interval_hours must be between 1 and 24");
            (KEY_INTERVAL_HOURS, serde_json::json!(v))
        }
        "batch_size" => {
            let v = value.as_i64().ok_or_else(|| anyhow::anyhow!("batch_size must be an integer"))?;
            anyhow::ensure!((3..=20).contains(&v), "batch_size must be between 3 and 20");
            (KEY_BATCH_SIZE, serde_json::json!(v))
        }
        "level" => {
            let v = value.as_i64().ok_or_else(|| anyhow::anyhow!("level must be an integer"))?;
            anyhow::ensure!((1..=3).contains(&v), "level must be between 1 and 3");
            (KEY_LEVEL, serde_json::json!(v))
        }
        "band_target" => (KEY_BAND_TARGET, serde_json::json!(validate_band_target(value.as_f64().ok_or_else(|| anyhow::anyhow!("band_target must be a number"))?))),
        other => anyhow::bail!("unknown exercise config key: {other}"),
    };

    // 2./3. Persist.
    crate::db::set_setting(pool, settings_key, &parsed).await
}

/// Clamp the band target to [5.0, 8.0] and snap to 0.5 steps.
pub fn validate_band_target(band: f64) -> f64 {
    let clamped = band.clamp(MIN_BAND_TARGET, MAX_BAND_TARGET);
    (clamped * 2.0).round() / 2.0
}

/// Current IELTS band target (default 7.0, max 8.0).
pub async fn get_ielts_band(pool: &PgPool) -> anyhow::Result<f64> {
    let map = crate::db::get_settings(pool).await?;
    Ok(validate_band_target(setting_f64(&map, KEY_BAND_TARGET, 7.0)))
}

/// Validate (max 8.0) and persist the IELTS band target.
pub async fn set_ielts_band(pool: &PgPool, band_target: f64) -> anyhow::Result<f64> {
    let band = validate_band_target(band_target);
    crate::db::set_setting(pool, KEY_BAND_TARGET, &serde_json::json!(band)).await?;
    Ok(band)
}
