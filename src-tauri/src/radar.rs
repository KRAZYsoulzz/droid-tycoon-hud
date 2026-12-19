use crate::ocr::OcrTextBox;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

const PATCH_W: usize = 16;
const PATCH_H: usize = 10;
const SEARCH_STEP_PX: i32 = 2;
const SEARCH_RADIUS_PX: i32 = 16;
const MAX_SAD_PER_PX: f32 = 36.0;
const MAX_MISS_FRAMES: u8 = 10;
const TRACK_OCR_TTL: Duration = Duration::from_millis(1600);
const RADAR_INTERVAL: Duration = Duration::from_millis(320);

pub const RADAR_TRACK_W: usize = 320;
pub const RADAR_TRACK_H: usize = 180;

pub fn downsample_nearest_rgba(
    src: &[u8],
    sw: usize,
    sh: usize,
    dw: usize,
    dh: usize,
    dst: &mut Vec<u8>,
) {
    dst.resize(dw * dh * 4, 0);
    if sw == 0 || sh == 0 || src.len() < sw * sh * 4 {
        return;
    }
    for y in 0..dh {
        let sy = (y * sh) / dh;
        let srow = sy * sw;
        let drow = y * dw;
        for x in 0..dw {
            let sx = (x * sw) / dw;
            let si = (srow + sx) * 4;
            let di = (drow + x) * 4;
            dst[di..di + 4].copy_from_slice(&src[si..si + 4]);
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RadarTarget {
    pub droid_id: String,
    pub label: String,
    pub subtitle: String,
    #[serde(default)]
    pub is_shortcut: bool,
    #[serde(default)]
    pub first_rb: u32,
    #[serde(default)]
    pub aliases: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RadarPin {
    pub id: u64,
    pub droid_id: String,
    pub label: String,
    pub subtitle: String,
    pub is_shortcut: bool,
    pub first_rb: u32,
    /// Normalized screen coords [0..1] on the target monitor
    pub nx: f32,
    pub ny: f32,
    pub nw: f32,
    pub nh: f32,
}

#[derive(Debug, Clone)]
struct ActiveTrack {
    id: u64,
    droid_id: String,
    label: String,
    subtitle: String,
    is_shortcut: bool,
    first_rb: u32,
    /// Center & size in normalized [0..1] full-monitor coords (name text box center)
    nx: f32,
    ny: f32,
    nw: f32,
    nh: f32,
    /// Grayscale template sampled slightly above the name text (card portrait/body)
    patch: Vec<u8>,
    /// Patch center & pixel size in full-monitor coords at sample time
    patch_half_w: i32,
    patch_half_h: i32,
    patch_off_y: i32,
    last_ocr_seen: Instant,
    miss_frames: u8,
}

pub struct RadarState {
    pub enabled: bool,
    pub monitor_index: i32,
    targets: Vec<RadarTarget>,
    tracks: Vec<ActiveTrack>,
    next_id: u64,
    last_ocr_at: Instant,
    last_emit_nonempty: bool,
}

impl Default for RadarState {
    fn default() -> Self {
        Self {
            enabled: false,
            monitor_index: -1,
            targets: Vec::new(),
            tracks: Vec::new(),
            next_id: 1,
            last_ocr_at: Instant::now() - Duration::from_secs(5),
            last_emit_nonempty: false,
        }
    }
}

fn normalize_compact(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn tokenize_alnum(raw: &str) -> Vec<String> {
    raw.split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_uppercase())
        .collect()
}

fn ocr_confusable_eq(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    if a.len() != b.len() {
        return false;
    }
    let mut diffs = 0;
    for (ca, cb) in a.bytes().zip(b.bytes()) {
        if ca == cb {
            continue;
        }
        let confusable = matches!(
            (ca, cb),
            (b'0', b'O')
                | (b'O', b'0')
                | (b'1', b'I')
                | (b'I', b'1')
                | (b'1', b'L')
                | (b'L', b'1')
                | (b'5', b'S')
                | (b'S', b'5')
                | (b'8', b'B')
                | (b'B', b'8')
                | (b'2', b'Z')
                | (b'Z', b'2')
        );
        if confusable {
            diffs += 1;
            if diffs > 1 {
                return false;
            }
        } else {
            return false;
        }
    }
    diffs == 1
}

/// Strictly matches OCR text from a belt or ground card against the user's needed droid list.
/// Border-color-agnostic: never rejects a card because of metal/gold/rainbow/purple/scourge borders.
pub fn match_target_in_text<'a>(raw_text: &str, targets: &'a [RadarTarget]) -> Option<&'a RadarTarget> {
    let trimmed = raw_text.trim();
    if trimmed.len() < 2 || trimmed.len() > 28 {
        return None;
    }
    let upper = trimmed.to_ascii_uppercase();
    // Ignore obvious HUD / UI noise phrases immediately
    if upper.contains("PLAYTIME")
        || upper.contains("REWARD")
        || upper.contains("CLAIM")
        || upper.contains("PICKAXE")
        || upper.contains("MISSION")
        || upper.contains("BLUEPRINT")
        || upper.contains("SCOURGE") && upper.len() <= 8
        || upper.contains("SANDCRAWLER")
        || upper.contains("SPAWNED")
        || upper.contains("CRATE")
    {
        return None;
    }

    let compact = normalize_compact(&upper);
    if compact.len() < 2 {
        return None;
    }
    let tokens = tokenize_alnum(&upper);

    // Prefer longest key match first so "B1 HEAVY" beats "B1" and "ROLL-R" beats "R"
    let mut best: Option<(&RadarTarget, usize)> = None;

    for t in targets {
        let keys = std::iter::once(t.droid_id.as_str()).chain(t.aliases.iter().map(|s| s.as_str()));
        for raw_key in keys {
            let key = normalize_compact(raw_key);
            if key.len() < 2 {
                continue;
            }
            let matched = if key.len() <= 3 {
                // Short droid IDs (R5, R7, CB, IG, KX, RIC, PIT, LEP, BB) require an exact whole token match
                // so substrings inside unrelated words never false-trigger.
                tokens.iter().any(|tok| tok == &key) || compact == key
            } else if compact == key || ocr_confusable_eq(&compact, &key) {
                true
            } else if compact.len() >= key.len() && compact.len() <= key.len() + 3 {
                compact.contains(&key)
            } else {
                // Multi-word OCR boxes like "B1 BATTLE 48K"
                key.len() >= 5 && compact.contains(&key) && !upper.contains("NEXT")
            };

            if matched && best.map(|(_, l)| key.len() > l).unwrap_or(true) {
                best = Some((t, key.len()));
            }
        }
    }

    best.map(|(t, _)| t)
}

#[inline]
fn rgba_luma(rgba: &[u8], idx: usize) -> u8 {
    let r = rgba[idx] as u32;
    let g = rgba[idx + 1] as u32;
    let b = rgba[idx + 2] as u32;
    ((r * 77 + g * 150 + b * 29) >> 8) as u8
}

fn sample_patch(
    rgba: &[u8],
    fw: usize,
    fh: usize,
    cx: i32,
    cy: i32,
    half_w: i32,
    half_h: i32,
    out: &mut Vec<u8>,
) -> bool {
    let x0 = cx - half_w;
    let y0 = cy - half_h;
    let x1 = cx + half_w;
    let y1 = cy + half_h;
    if x0 < 0 || y0 < 0 || x1 >= fw as i32 || y1 >= fh as i32 || half_w <= 2 || half_h <= 2 {
        return false;
    }
    out.clear();
    out.reserve(PATCH_W * PATCH_H);
    let span_x = (x1 - x0) as f32;
    let span_y = (y1 - y0) as f32;
    for py in 0..PATCH_H {
        let sy = (y0 as f32 + (py as f32 + 0.5) * span_y / PATCH_H as f32) as usize;
        let row_off = sy * fw;
        for px in 0..PATCH_W {
            let sx = (x0 as f32 + (px as f32 + 0.5) * span_x / PATCH_W as f32) as usize;
            let idx = (row_off + sx) * 4;
            if idx + 2 < rgba.len() {
                out.push(rgba_luma(rgba, idx));
            } else {
                out.push(0);
            }
        }
    }
    true
}

fn patch_sad(
    rgba: &[u8],
    fw: usize,
    fh: usize,
    cx: i32,
    cy: i32,
    half_w: i32,
    half_h: i32,
    tmpl: &[u8],
) -> Option<f32> {
    let x0 = cx - half_w;
    let y0 = cy - half_h;
    let x1 = cx + half_w;
    let y1 = cy + half_h;
    if x0 < 0 || y0 < 0 || x1 >= fw as i32 || y1 >= fh as i32 || tmpl.len() != PATCH_W * PATCH_H {
        return None;
    }
    let span_x = (x1 - x0) as f32;
    let span_y = (y1 - y0) as f32;
    let mut sum = 0u32;
    let mut k = 0usize;
    for py in 0..PATCH_H {
        let sy = (y0 as f32 + (py as f32 + 0.5) * span_y / PATCH_H as f32) as usize;
        let row_off = sy * fw;
        for px in 0..PATCH_W {
            let sx = (x0 as f32 + (px as f32 + 0.5) * span_x / PATCH_W as f32) as usize;
            let idx = (row_off + sx) * 4;
            let lum = rgba_luma(rgba, idx) as i32;
            sum += (lum - tmpl[k] as i32).unsigned_abs();
            k += 1;
        }
    }
    Some(sum as f32 / (PATCH_W * PATCH_H) as f32)
}

impl RadarState {
    pub fn set_enabled(&mut self, enabled: bool, monitor_index: i32) {
        self.enabled = enabled;
        self.monitor_index = monitor_index;
        if !enabled {
            self.tracks.clear();
        }
    }

    pub fn set_targets(&mut self, targets: Vec<RadarTarget>) {
        self.targets = targets;
        // Drop any active track whose droid is no longer needed
        self.tracks
            .retain(|tr| self.targets.iter().any(|t| t.droid_id == tr.droid_id));
    }

    pub fn has_targets(&self) -> bool {
        !self.targets.is_empty()
    }

    pub fn ocr_due(&self, now: Instant) -> bool {
        self.enabled && !self.targets.is_empty() && now.duration_since(self.last_ocr_at) >= RADAR_INTERVAL
    }

    pub fn mark_ocr_dispatched(&mut self, now: Instant) {
        self.last_ocr_at = now;
    }

    pub fn clear_tracks_emit(&mut self) -> Option<Vec<RadarPin>> {
        self.tracks.clear();
        if self.last_emit_nonempty {
            self.last_emit_nonempty = false;
            Some(Vec::new())
        } else {
            None
        }
    }

    /// Runs lightweight frame-by-frame local patch tracking on every capture tick so pins glide
    /// smoothly with moving belt cards and ground cards while walking/panning.
    pub fn update_tracks_from_frame(
        &mut self,
        rgba: &[u8],
        fw: usize,
        fh: usize,
        now: Instant,
    ) -> Option<Vec<RadarPin>> {
        if !self.enabled || self.tracks.is_empty() {
            return self.clear_if_needed();
        }

        let mut kept: Vec<ActiveTrack> = Vec::with_capacity(self.tracks.len());
        let scale_radius = ((fw as f32 / 320.0) * SEARCH_RADIUS_PX as f32).round().max(10.0) as i32;
        let step = ((fw as f32 / 320.0) * SEARCH_STEP_PX as f32).round().max(2.0) as i32;

        for mut tr in self.tracks.drain(..) {
            if now.duration_since(tr.last_ocr_seen) > TRACK_OCR_TTL {
                continue;
            }
            if tr.patch.len() == PATCH_W * PATCH_H && fw > 64 && fh > 64 {
                let cx = (tr.nx * fw as f32).round() as i32;
                let cy = (tr.ny * fh as f32).round() as i32 + tr.patch_off_y;
                let mut best_sad = f32::INFINITY;
                let mut best_dx = 0i32;
                let mut best_dy = 0i32;

                // Coarse local search around previous patch position
                let mut dy = -scale_radius;
                while dy <= scale_radius {
                    let mut dx = -scale_radius;
                    while dx <= scale_radius {
                        if let Some(sad) = patch_sad(
                            rgba,
                            fw,
                            fh,
                            cx + dx,
                            cy + dy,
                            tr.patch_half_w,
                            tr.patch_half_h,
                            &tr.patch,
                        ) {
                            if sad < best_sad {
                                best_sad = sad;
                                best_dx = dx;
                                best_dy = dy;
                            }
                        }
                        dx += step;
                    }
                    dy += step;
                }

                if best_sad <= MAX_SAD_PER_PX {
                    // Slight fine refinement (+/- step/2)
                    let fine = (step / 2).max(1);
                    for fdy in [-fine, 0, fine] {
                        for fdx in [-fine, 0, fine] {
                            if let Some(sad) = patch_sad(
                                rgba,
                                fw,
                                fh,
                                cx + best_dx + fdx,
                                cy + best_dy + fdy,
                                tr.patch_half_w,
                                tr.patch_half_h,
                                &tr.patch,
                            ) {
                                if sad < best_sad {
                                    best_sad = sad;
                                    best_dx += fdx;
                                    best_dy += fdy;
                                }
                            }
                        }
                    }
                    tr.nx = ((tr.nx * fw as f32 + best_dx as f32) / fw as f32).clamp(0.02, 0.98);
                    tr.ny = ((tr.ny * fh as f32 + best_dy as f32) / fh as f32).clamp(0.02, 0.98);
                    tr.miss_frames = 0;
                    kept.push(tr);
                } else {
                    tr.miss_frames = tr.miss_frames.saturating_add(1);
                    if tr.miss_frames <= MAX_MISS_FRAMES {
                        kept.push(tr);
                    }
                }
            } else {
                kept.push(tr);
            }
        }

        self.tracks = kept;
        let pins = self.snapshot_pins();
        if pins.is_empty() {
            if self.last_emit_nonempty {
                self.last_emit_nonempty = false;
                Some(pins)
            } else {
                None
            }
        } else {
            self.last_emit_nonempty = true;
            Some(pins)
        }
    }

    /// Updates active tracks from a completed Radar OCR pass over the playfield band.
    pub fn apply_ocr_boxes(
        &mut self,
        texts: &[OcrTextBox],
        img_w: usize,
        img_h: usize,
        crop_x: usize,
        crop_y: usize,
        crop_w: usize,
        crop_h: usize,
        mon_w: usize,
        mon_h: usize,
        frame_rgba: &[u8],
        frame_w: usize,
        frame_h: usize,
        now: Instant,
    ) -> Option<Vec<RadarPin>> {
        if !self.enabled {
            return self.clear_tracks_emit();
        }
        let iw = img_w.max(1) as f32;
        let ih = img_h.max(1) as f32;
        let mw = mon_w.max(1) as f32;
        let mh = mon_h.max(1) as f32;

        let mut fresh_hits: Vec<(RadarTarget, f32, f32, f32, f32)> = Vec::new();
        for tb in texts {
            if tb.mean < 0.55 {
                continue;
            }
            let Some(target) = match_target_in_text(&tb.text, &self.targets) else {
                continue;
            };
            let min_x = tb.bbox.iter().map(|p| p[0]).fold(f32::INFINITY, f32::min);
            let max_x = tb.bbox.iter().map(|p| p[0]).fold(f32::NEG_INFINITY, f32::max);
            let min_y = tb.bbox.iter().map(|p| p[1]).fold(f32::INFINITY, f32::min);
            let max_y = tb.bbox.iter().map(|p| p[1]).fold(f32::NEG_INFINITY, f32::max);

            let bw = ((max_x - min_x) / iw) * (crop_w as f32 / mw);
            let bh = ((max_y - min_y) / ih) * (crop_h as f32 / mh);
            if bw < 0.012 || bw > 0.28 || bh < 0.008 || bh > 0.14 {
                continue;
            }

            let cx_crop = ((min_x + max_x) * 0.5) / iw;
            let cy_crop = ((min_y + max_y) * 0.5) / ih;
            let nx = (crop_x as f32 + cx_crop * crop_w as f32) / mw;
            let ny = (crop_y as f32 + cy_crop * crop_h as f32) / mh;

            // Deduplicate identical droid hits sitting right on top of each other
            if fresh_hits.iter().any(|(t, hx, hy, _, _)| {
                t.droid_id == target.droid_id && (hx - nx).abs() < 0.06 && (hy - ny).abs() < 0.08
            }) {
                continue;
            }
            fresh_hits.push((target.clone(), nx, ny, bw, bh));
        }

        // Refresh matching existing tracks or spawn new ones
        let mut matched_track_ids: Vec<u64> = Vec::new();
        for (target, nx, ny, bw, bh) in fresh_hits {
            let half_w = ((bw * 0.72) * frame_w as f32).round().clamp(5.0, 40.0) as i32;
            let half_h = ((bh * 1.4) * frame_h as f32).round().clamp(4.0, 28.0) as i32;
            let off_y = -((bh * 1.5) * frame_h as f32).round().clamp(3.0, 24.0) as i32;
            let pcx = (nx * frame_w as f32).round() as i32;
            let pcy = (ny * frame_h as f32).round() as i32 + off_y;
            let mut patch = Vec::new();
            let _ = sample_patch(frame_rgba, frame_w, frame_h, pcx, pcy, half_w, half_h, &mut patch);

            if let Some(existing) = self.tracks.iter_mut().find(|tr| {
                !matched_track_ids.contains(&tr.id)
                    && tr.droid_id == target.droid_id
                    && (tr.nx - nx).abs() < 0.14
                    && (tr.ny - ny).abs() < 0.12
            }) {
                existing.nx = nx;
                existing.ny = ny;
                existing.nw = bw;
                existing.nh = bh;
                existing.label = target.label;
                existing.subtitle = target.subtitle;
                existing.is_shortcut = target.is_shortcut;
                existing.first_rb = target.first_rb;
                existing.last_ocr_seen = now;
                existing.miss_frames = 0;
                if patch.len() == PATCH_W * PATCH_H {
                    existing.patch = patch;
                    existing.patch_half_w = half_w;
                    existing.patch_half_h = half_h;
                    existing.patch_off_y = off_y;
                }
                matched_track_ids.push(existing.id);
            } else {
                let id = self.next_id;
                self.next_id = self.next_id.wrapping_add(1).max(1);
                self.tracks.push(ActiveTrack {
                    id,
                    droid_id: target.droid_id,
                    label: target.label,
                    subtitle: target.subtitle,
                    is_shortcut: target.is_shortcut,
                    first_rb: target.first_rb,
                    nx,
                    ny,
                    nw: bw,
                    nh: bh,
                    patch,
                    patch_half_w: half_w,
                    patch_half_h: half_h,
                    patch_off_y: off_y,
                    last_ocr_seen: now,
                    miss_frames: 0,
                });
                matched_track_ids.push(id);
            }
        }

        // Expire tracks no longer refreshed by OCR
        self.tracks
            .retain(|tr| now.duration_since(tr.last_ocr_seen) <= TRACK_OCR_TTL);
        if self.tracks.len() > 8 {
            self.tracks.sort_by_key(|tr| std::cmp::Reverse(tr.last_ocr_seen));
            self.tracks.truncate(8);
        }

        let pins = self.snapshot_pins();
        if pins.is_empty() {
            if self.last_emit_nonempty {
                self.last_emit_nonempty = false;
                Some(pins)
            } else {
                None
            }
        } else {
            self.last_emit_nonempty = true;
            Some(pins)
        }
    }

    fn clear_if_needed(&mut self) -> Option<Vec<RadarPin>> {
        if self.last_emit_nonempty {
            self.last_emit_nonempty = false;
            Some(Vec::new())
        } else {
            None
        }
    }

    fn snapshot_pins(&self) -> Vec<RadarPin> {
        self.tracks
            .iter()
            .map(|tr| RadarPin {
                id: tr.id,
                droid_id: tr.droid_id.clone(),
                label: tr.label.clone(),
                subtitle: tr.subtitle.clone(),
                is_shortcut: tr.is_shortcut,
                first_rb: tr.first_rb,
                nx: tr.nx,
                ny: tr.ny,
                nw: tr.nw,
                nh: tr.nh,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_target(id: &str, rb: u32) -> RadarTarget {
        RadarTarget {
            droid_id: id.into(),
            label: format!("NEED · RB {rb}"),
            subtitle: "Gold".into(),
            is_shortcut: false,
            first_rb: rb,
            aliases: vec![],
        }
    }

    #[test]
    fn matches_belt_and_ground_names_without_border_color() {
        let targets = vec![
            mk_target("ROLL-R", 26),
            mk_target("B1 BATTLE", 27),
            mk_target("R5", 12),
            mk_target("CB", 28),
        ];

        assert_eq!(match_target_in_text("ROLL-R", &targets).unwrap().droid_id, "ROLL-R");
        assert_eq!(match_target_in_text("ROLL R", &targets).unwrap().droid_id, "ROLL-R");
        assert_eq!(match_target_in_text("B1 BATTLE", &targets).unwrap().droid_id, "B1 BATTLE");
        assert_eq!(match_target_in_text("B1BATTLE", &targets).unwrap().droid_id, "B1 BATTLE");
        assert_eq!(match_target_in_text("R5", &targets).unwrap().droid_id, "R5");
        assert_eq!(match_target_in_text("CB", &targets).unwrap().droid_id, "CB");
    }

    #[test]
    fn rejects_short_substrings_and_hud_noise() {
        let targets = vec![mk_target("R5", 12), mk_target("CB", 28), mk_target("ROLL-R", 26)];

        assert!(match_target_in_text("PICKAXE", &targets).is_none());
        assert!(match_target_in_text("PLAYTIME REWARD", &targets).is_none());
        assert!(match_target_in_text("NEXT BLUEPRINT", &targets).is_none());
        assert!(match_target_in_text("ABCBR", &targets).is_none());
        assert!(match_target_in_text("SR5X", &targets).is_none());
    }
}
