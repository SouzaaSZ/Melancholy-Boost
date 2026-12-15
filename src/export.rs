use std::error::Error;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::crosshair::{self, CrosshairConfig};
use crate::sens;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Profile {
    pub dpi: u32,
    pub sensitivity: f64,
    pub gamma: f64,
    pub thickness: u32,
    pub sniper_width: u32,
    pub outline: bool,
    pub comment_crosshair: bool,
}

impl Default for Profile {
    fn default() -> Self {
        Self {
            dpi: 1600,
            sensitivity: 0.5,
            gamma: 2.3,
            thickness: 2,
            sniper_width: 2,
            outline: false,
            comment_crosshair: false,
        }
    }
}

pub fn generate_cfg(profile: &Profile) -> Result<String, Box<dyn Error>> {
    let edpi = sens::calculate_edpi(profile.dpi, profile.sensitivity)?;
    let crosshair_block = crosshair::generate(&CrosshairConfig {
        thickness: profile.thickness,
        sniper_width: profile.sniper_width,
        gamma: profile.gamma,
        outline: profile.outline,
        commented: profile.comment_crosshair,
    })?;
    let mut cfg = format!(
        "// Configuração gerada por cs2_optimizer\n\
\n\
// Rede e FPS\n\
fps_max \"999\"\n\
cl_net_buffer_ticks \"0\"\n\
rate \"1000000\"\n\
\n\
// Display\n\
r_fullscreen_gamma \"{}\"\n\
\n\
// Radar\n\
cl_hud_radar_scale \"1.15\"\n\
cl_radar_scale \"0.35\"\n\
cl_radar_always_centered \"0\"\n\
cl_radar_rotate \"1\"\n\
cl_radar_icon_scale_min \"0.6\"\n\
\n\
// Áudio\n\
volume \"0.7\"\n\
snd_mute_losefocus \"0\"\n\
snd_mixahead \"0.025\"\n\
\n\
// Viewmodel\n\
viewmodel_fov \"68\"\n\
viewmodel_offset_x \"2.5\"\n\
viewmodel_offset_y \"0\"\n\
viewmodel_offset_z \"-1.5\"\n\
viewmodel_presetpos \"0\"\n\
\n\
// Sensibilidade: {edpi:.0} eDPI\n\
sensitivity \"{}\"\n\
m_yaw \"0.022\"\n\
m_pitch \"0.022\"\n\
\n",
        format_number(profile.gamma),
        format_number(profile.sensitivity)
    );
    cfg.push_str("// Crosshair\n");
    cfg.push_str(&crosshair_block);
    cfg.push_str(
        "\n// Binds padrão\n\
bind \"w\" \"+forward\"\n\
bind \"a\" \"+left\"\n\
bind \"s\" \"+back\"\n\
bind \"d\" \"+right\"\n\
bind \"mouse1\" \"+attack\"\n\
bind \"mouse2\" \"+attack2\"\n\
bind \"r\" \"+reload\"\n\
bind \"e\" \"+use\"\n\
bind \"space\" \"+jump\"\n\
bind \"ctrl\" \"+duck\"\n\
bind \"shift\" \"+sprint\"\n\
bind \"tab\" \"+showscores\"\n\
bind \"b\" \"buymenu\"\n\
bind \"g\" \"drop\"\n\
bind \"q\" \"lastinv\"\n\
bind \"mwheelup\" \"+jump\"\n\
bind \"mwheeldown\" \"+jump\"\n\
bind \"f\" \"+lookatweapon\"\n\
bind \"y\" \"messagemode\"\n\
bind \"u\" \"messagemode2\"\n\
bind \"v\" \"+voicerecord\"\n\
\n\
host_writeconfig\n",
    );
    Ok(cfg)
}

fn format_number(value: f64) -> String {
    let mut text = format!("{value:.3}");
    while text.contains('.') && text.ends_with('0') {
        text.pop();
    }
    if text.ends_with('.') {
        text.pop();
    }
    text
}

pub fn load_profile(path: &Path) -> Result<Profile, Box<dyn Error>> {
    let content = std::fs::read_to_string(path)?;
    Ok(serde_json::from_str(&content)?)
}

pub fn save_profile(path: &Path, profile: &Profile) -> Result<(), Box<dyn Error>> {
    let json = serde_json::to_string_pretty(profile)?;
    std::fs::write(path, format!("{json}\n"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cfg_contains_required_commands_and_keeps_crosshair_commentable() {
        let profile = Profile {
            comment_crosshair: true,
            ..Profile::default()
        };
        let cfg = generate_cfg(&profile).expect("valid profile");
        assert!(!cfg.contains("unbindall"));
        assert!(cfg.contains("fps_max \"999\""));
        assert!(cfg.contains("rate \"1000000\""));
        assert!(cfg.contains("m_yaw \"0.022\""));
        assert!(cfg.ends_with("host_writeconfig\n"));
        assert!(cfg.contains("// cl_crosshair_drawoutline"));
    }
}
