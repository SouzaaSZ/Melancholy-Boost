use std::error::Error;

use colored::Colorize;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct MouseAudit {
    pub sensitivity: Option<String>,
    pub speed: Option<String>,
    pub threshold_1: Option<String>,
    pub threshold_2: Option<String>,
    pub is_one_to_one: bool,
}

pub fn calculate_edpi(dpi: u32, sensitivity: f64) -> Result<f64, Box<dyn Error>> {
    if dpi == 0 || !sensitivity.is_finite() || sensitivity <= 0.0 {
        return Err("DPI e sensitivity devem ser valores positivos e finitos.".into());
    }
    Ok(f64::from(dpi) * sensitivity)
}

pub fn sensitivity_for_edpi(target_edpi: f64, dpi: u32) -> Result<f64, Box<dyn Error>> {
    if dpi == 0 || !target_edpi.is_finite() || target_edpi <= 0.0 {
        return Err("DPI e eDPI desejado devem ser valores positivos e finitos.".into());
    }
    Ok(target_edpi / f64::from(dpi))
}

pub fn audit_mouse() -> Result<(), Box<dyn Error>> {
    let audit = inspect_mouse()?;
    for (name, value, expected) in [
        ("MouseSensitivity", audit.sensitivity.as_deref(), "10"),
        ("MouseSpeed", audit.speed.as_deref(), "0"),
        ("MouseThreshold1", audit.threshold_1.as_deref(), "0"),
        ("MouseThreshold2", audit.threshold_2.as_deref(), "0"),
    ] {
        match value {
            Some(value) if value == expected => {
                println!("{} {name}={value}", "OK".green().bold());
            }
            Some(value) => println!(
                "{} {name}: atual={value}, esperado={expected}",
                "AJUSTAR".yellow().bold()
            ),
            None => println!(
                "{} {name} ausente; esperado={expected}",
                "AJUSTAR".yellow().bold()
            ),
        }
    }
    Ok(())
}

pub fn inspect_mouse() -> Result<MouseAudit, Box<dyn Error>> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let root = RegKey::predef(HKEY_CURRENT_USER);
        let key = root.open_subkey("Control Panel\\Mouse");
        let read_value = |name: &str| -> Result<Option<String>, Box<dyn Error>> {
            match &key {
                Ok(key) => match key.get_value::<String, _>(name) {
                    Ok(value) => Ok(Some(value)),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                    Err(error) => Err(error.into()),
                },
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(error) => Err(error.to_string().into()),
            }
        };
        let sensitivity = read_value("MouseSensitivity")?;
        let speed = read_value("MouseSpeed")?;
        let threshold_1 = read_value("MouseThreshold1")?;
        let threshold_2 = read_value("MouseThreshold2")?;
        let is_one_to_one = sensitivity.as_deref() == Some("10")
            && speed.as_deref() == Some("0")
            && threshold_1.as_deref() == Some("0")
            && threshold_2.as_deref() == Some("0");
        return Ok(MouseAudit {
            sensitivity,
            speed,
            threshold_1,
            threshold_2,
            is_one_to_one,
        });
    }
    #[cfg(not(windows))]
    Err("A auditoria do Registro só está disponível no Windows.".into())
}

pub fn fix_mouse() -> Result<(), Box<dyn Error>> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let root = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = root.create_subkey("Control Panel\\Mouse")?;
        key.set_value("MouseSensitivity", &"10")?;
        key.set_value("MouseSpeed", &"0")?;
        key.set_value("MouseThreshold1", &"0")?;
        key.set_value("MouseThreshold2", &"0")?;
        println!("{}", "Configurações do mouse atualizadas.".green());
        return Ok(());
    }
    #[cfg(not(windows))]
    Err("A alteração do Registro só está disponível no Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_between_dpi_sensitivity_and_edpi() {
        assert_eq!(calculate_edpi(1600, 0.5).expect("valid inputs"), 800.0);
        assert_eq!(
            sensitivity_for_edpi(800.0, 1600).expect("valid inputs"),
            0.5
        );
        assert!(calculate_edpi(0, 0.5).is_err());
    }
}
