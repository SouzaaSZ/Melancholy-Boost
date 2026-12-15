use std::error::Error;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct CrosshairColor {
    pub red: u8,
    pub green: u8,
    pub blue: u8,
    pub name: &'static str,
}

#[derive(Debug, Clone)]
pub struct CrosshairConfig {
    pub thickness: u32,
    pub sniper_width: u32,
    pub gamma: f64,
    pub outline: bool,
    pub commented: bool,
}

pub fn color_for_gamma(gamma: f64) -> Result<CrosshairColor, Box<dyn Error>> {
    if !gamma.is_finite() || !(1.0..=3.0).contains(&gamma) {
        return Err("Gamma deve estar entre 1.0 e 3.0.".into());
    }

    let (red, green, blue, name) = if gamma < 2.25 {
        (0, 0, 139, "Azul-Marinho")
    } else {
        (255, 255, 0, "Amarelo Puro")
    };
    Ok(CrosshairColor {
        red,
        green,
        blue,
        name,
    })
}

pub fn generate(config: &CrosshairConfig) -> Result<String, Box<dyn Error>> {
    if config.thickness < 2 || config.thickness % 2 != 0 {
        return Err("A espessura da mira deve ser um número par maior ou igual a 2.".into());
    }
    if config.sniper_width < 2 || config.sniper_width % 2 != 0 {
        return Err(
            "A largura da mira do sniper deve ser um número par maior ou igual a 2.".into(),
        );
    }
    let color = color_for_gamma(config.gamma)?;
    let outline = u8::from(config.outline);
    let mut lines = vec![
        format!("// Crosshair: {} (gamma {:.2})", color.name, config.gamma),
        format!("cl_crosshair_drawoutline \"{outline}\""),
        format!(
            "cl_crosshair_outlinethickness \"{}\"",
            if config.outline { 1 } else { 0 }
        ),
        format!("cl_crosshairthickness \"{}\"", config.thickness),
        format!("cl_crosshair_sniper_width \"{}\"", config.sniper_width),
        format!("cl_crosshaircolor \"5\""),
        format!("cl_crosshaircolor_r \"{}\"", color.red),
        format!("cl_crosshaircolor_g \"{}\"", color.green),
        format!("cl_crosshaircolor_b \"{}\"", color.blue),
        "cl_crosshairalpha \"255\"".to_string(),
        "cl_crosshairdot \"0\"".to_string(),
        "cl_crosshairgap \"-3\"".to_string(),
        "cl_crosshairsize \"2\"".to_string(),
        "cl_crosshairstyle \"4\"".to_string(),
    ];
    if config.commented {
        lines = lines.into_iter().map(|line| format!("// {line}")).collect();
    }
    Ok(format!("{}\n", lines.join("\n")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> CrosshairConfig {
        CrosshairConfig {
            thickness: 2,
            sniper_width: 2,
            gamma: 2.3,
            outline: false,
            commented: false,
        }
    }

    #[test]
    fn selects_color_and_comments_every_line_when_requested() {
        let mut settings = config();
        settings.gamma = 2.2;
        settings.commented = true;
        let output = generate(&settings).expect("valid settings");
        assert!(output.lines().all(|line| line.starts_with("// ")));
        assert!(output.contains("cl_crosshaircolor_r \"0\""));
        settings.gamma = 2.25;
        settings.commented = false;
        assert!(generate(&settings)
            .expect("valid settings")
            .contains("cl_crosshaircolor_r \"255\""));
    }

    #[test]
    fn rejects_odd_pixel_widths() {
        let mut settings = config();
        settings.thickness = 3;
        assert!(generate(&settings).is_err());
    }
}
