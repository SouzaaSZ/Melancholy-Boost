#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[path = "../../src/crosshair.rs"]
mod crosshair;
#[path = "../../src/export.rs"]
mod export;
#[path = "../../src/optimize.rs"]
mod optimize;
#[path = "../../src/res.rs"]
mod res;
#[path = "../../src/sens.rs"]
mod sens;

use std::collections::{BTreeMap, BTreeSet};
use std::error::Error;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use sysinfo::{Disks, System, MINIMUM_CPU_UPDATE_INTERVAL};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, Window, Wry};

type AppResult<T> = Result<T, Box<dyn Error>>;

#[derive(Clone)]
pub struct ApplyArgs {
    pub apply: bool,
    pub dry_run: bool,
}

pub struct OptimizeArgs {
    pub all_safe: bool,
    pub energy: bool,
    pub games: bool,
    pub audio_keyboard: bool,
    pub interface_telemetry: bool,
    pub clean_update_cache: bool,
    pub apply: ApplyArgs,
}

struct AppState {
    system: Mutex<System>,
    hardware: Mutex<Option<HardwareInfo>>,
    hardware_last_attempt: Mutex<Option<Instant>>,
    tweak_operations: Mutex<()>,
}

impl AppState {
    fn new() -> Self {
        Self {
            system: Mutex::new(System::new_all()),
            hardware: Mutex::new(None),
            hardware_last_attempt: Mutex::new(None),
            tweak_operations: Mutex::new(()),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
struct HardwareInfo {
    gpu: String,
    memory: String,
    storage: String,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WmiNamedValue {
    #[serde(rename = "Name")]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WmiMemoryModule {
    #[serde(rename = "Capacity")]
    capacity: Option<u64>,
    #[serde(rename = "ConfiguredClockSpeed")]
    configured_clock_speed: Option<u32>,
    #[serde(rename = "Speed")]
    speed: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct WmiDiskDrive {
    #[serde(rename = "Model")]
    model: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WmiNetworkAdapter {
    #[serde(rename = "NetConnectionID")]
    connection_id: Option<String>,
    #[serde(rename = "NetEnabled")]
    enabled: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PowerShellHardwareInfo {
    gpu: Vec<String>,
    memory: Vec<WmiMemoryModule>,
    storage: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LatencyMeasurement {
    average_ms: f64,
    successful_samples: usize,
    total_samples: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemStats {
    cpu_usage_percent: f32,
    gpu_usage_percent: Option<f32>,
    memory_used_gb: f64,
    memory_total_gb: f64,
    memory_usage_percent: f32,
    storage_used_gb: f64,
    storage_total_gb: f64,
    storage_usage_percent: f32,
    cpu_model: String,
    gpu_model: String,
    memory_model: String,
    storage_model: String,
    windows_version: String,
    app_user: String,
    computer_name: String,
    is_administrator: bool,
    hardware_error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ResolutionView {
    width: u32,
    height: u32,
    aspect_label: &'static str,
    enemy_stretch_percent: u8,
    horizontal_fov_loss: u8,
    native_height: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DisplayResolution {
    width: u32,
    height: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct FpsRecommendationView {
    width: u32,
    height: u32,
    pixel_reduction_percent: f64,
    estimated_fps: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CrosshairPreview {
    commands: String,
    color: crosshair::CrosshairColor,
}

fn lock_state<'a, T>(mutex: &'a Mutex<T>) -> Result<MutexGuard<'a, T>, String> {
    mutex
        .lock()
        .map_err(|_| "O estado interno do aplicativo ficou indisponível.".to_string())
}

#[tauri::command]
fn window_minimize(window: Window<Wry>) -> Result<(), String> {
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_start_dragging(window: Window<Wry>) -> Result<(), String> {
    window.start_dragging().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_close(window: Window<Wry>) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
fn open_project_repository() -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let operation = "open\0".encode_utf16().collect::<Vec<_>>();
        let url = "https://github.com/SouzaaSZ/Melancholy-Boost\0"
            .encode_utf16()
            .collect::<Vec<_>>();
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                operation.as_ptr(),
                url.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if result as isize <= 32 {
            Err("Não foi possível abrir o repositório no navegador padrão.".into())
        } else {
            Ok(())
        }
    }

    #[cfg(not(windows))]
    {
        Err("A abertura do repositório está disponível somente no Windows.".into())
    }
}

fn show_main_window(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "A janela principal não foi encontrada.".to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
fn list_resolutions(native_width: u32, native_height: u32) -> Result<Vec<ResolutionView>, String> {
    res::recommend(native_width, native_height)
        .map(|resolutions| {
            resolutions
                .into_iter()
                .map(|resolution| ResolutionView {
                    width: resolution.width,
                    height: resolution.height,
                    aspect_label: resolution.aspect_label,
                    enemy_stretch_percent: resolution.enemy_stretch_percent,
                    horizontal_fov_loss: resolution.horizontal_fov_loss,
                    native_height: resolution.native_height,
                })
                .collect()
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn get_display_resolution() -> Result<DisplayResolution, String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN,
        };
        let width = unsafe { GetSystemMetrics(SM_CXSCREEN) };
        let height = unsafe { GetSystemMetrics(SM_CYSCREEN) };
        if width <= 0 || height <= 0 {
            return Err("O Windows não informou a resolução atual da tela.".into());
        }
        return Ok(DisplayResolution {
            width: width as u32,
            height: height as u32,
        });
    }
    #[cfg(not(windows))]
    Err("A resolução de tela automática está disponível somente no Windows.".into())
}

#[tauri::command]
fn estimate_gaming_resolution(
    current_width: u32,
    current_height: u32,
    average_fps: f64,
) -> Result<FpsRecommendationView, String> {
    let estimate = res::estimate_competitive_fps(current_width, current_height, average_fps)
        .map_err(|error| error.to_string())?;
    Ok(FpsRecommendationView {
        width: estimate.resolution.width,
        height: estimate.resolution.height,
        pixel_reduction_percent: estimate.pixel_reduction_percent,
        estimated_fps: estimate.estimated_fps,
    })
}

#[tauri::command]
fn calculate_edpi(dpi: u32, sensitivity: f64) -> Result<f64, String> {
    sens::calculate_edpi(dpi, sensitivity).map_err(|error| error.to_string())
}

#[tauri::command]
fn sensitivity_for_edpi(target_edpi: f64, dpi: u32) -> Result<f64, String> {
    sens::sensitivity_for_edpi(target_edpi, dpi).map_err(|error| error.to_string())
}

#[tauri::command]
fn audit_mouse() -> Result<sens::MouseAudit, String> {
    sens::inspect_mouse().map_err(|error| error.to_string())
}

#[tauri::command]
fn fix_mouse(confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme a operação antes de alterar o Registro do mouse.".into());
    }
    sens::fix_mouse()
        .map(|()| "Configurações do mouse 1:1 atualizadas.".to_string())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn crosshair_preview(
    thickness: u32,
    sniper_width: u32,
    gamma: f64,
    outline: bool,
    commented: bool,
) -> Result<CrosshairPreview, String> {
    let config = crosshair::CrosshairConfig {
        thickness,
        sniper_width,
        gamma,
        outline,
        commented,
    };
    let commands = crosshair::generate(&config).map_err(|error| error.to_string())?;
    let color = crosshair::color_for_gamma(gamma).map_err(|error| error.to_string())?;
    Ok(CrosshairPreview { commands, color })
}

#[tauri::command]
fn save_cfg(profile: export::Profile, app: AppHandle) -> Result<String, String> {
    let cfg = export::generate_cfg(&profile).map_err(|error| error.to_string())?;
    let output: PathBuf = app
        .path()
        .document_dir()
        .map_err(|error| error.to_string())?
        .join("Melancholy Boost")
        .join("Cfg.cfg");
    let parent = output
        .parent()
        .ok_or_else(|| "Não foi possível resolver a pasta de documentos.".to_string())?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    std::fs::write(&output, cfg).map_err(|error| error.to_string())?;
    Ok(output.display().to_string())
}

#[tauri::command]
fn generate_cfg_preview(profile: export::Profile) -> Result<String, String> {
    export::generate_cfg(&profile).map_err(|error| error.to_string())
}

fn run_optimization(
    energy: bool,
    games: bool,
    audio_keyboard: bool,
    interface_telemetry: bool,
    clean_update_cache: bool,
    confirmed: bool,
) -> Result<String, String> {
    let args = OptimizeArgs {
        all_safe: false,
        energy,
        games,
        audio_keyboard,
        interface_telemetry,
        clean_update_cache,
        apply: ApplyArgs {
            apply: true,
            dry_run: false,
        },
    };
    optimize::run_gui(args, confirmed)
        .map(|()| "A operação terminou.".to_string())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn apply_all_safe(
    confirmed: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme o perfil recomendado antes de aplicar alterações.".into());
    }
    let _operation = lock_state(&state.tweak_operations)?;
    let path = tweak_snapshot_path(&app)?;
    enable_recommended_profile(&path)
}

#[tauri::command]
fn apply_optimization_category(category: String, confirmed: bool) -> Result<String, String> {
    match category.as_str() {
        "energy" => run_optimization(true, false, false, false, false, confirmed),
        "games" => run_optimization(false, true, false, false, false, confirmed),
        "audio_keyboard" => run_optimization(false, false, true, false, false, confirmed),
        "interface_telemetry" => run_optimization(false, false, false, true, false, confirmed),
        _ => Err("Categoria de ajuste desconhecida.".into()),
    }
}

#[tauri::command]
fn clean_update_cache(confirmed: bool) -> Result<String, String> {
    run_optimization(false, false, false, false, true, confirmed)
}

#[tauri::command]
fn get_health_audit() -> Result<Vec<optimize::HealthCheck>, String> {
    optimize::audit_health().map_err(|error| error.to_string())
}

fn tweak_snapshot_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join("tweak-snapshots.json"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn get_tweak_states(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<optimize::TweakState>, String> {
    let _operation = lock_state(&state.tweak_operations)?;
    let path = tweak_snapshot_path(&app)?;
    optimize::get_tweak_states(&path).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_tweak_state(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
    confirmed: bool,
) -> Result<optimize::TweakState, String> {
    let _operation = lock_state(&state.tweak_operations)?;
    let path = tweak_snapshot_path(&app)?;
    optimize::set_tweak_state(&path, &id, enabled, confirmed).map_err(|error| error.to_string())
}

#[tauri::command]
fn revert_all_tweaks(
    app: AppHandle,
    state: State<'_, AppState>,
    confirmed: bool,
) -> Result<String, String> {
    let _operation = lock_state(&state.tweak_operations)?;
    let path = tweak_snapshot_path(&app)?;
    optimize::revert_all_tweaks(&path, confirmed).map_err(|error| error.to_string())
}

#[tauri::command]
fn create_system_restore_point(confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme antes de criar um ponto de restauração.".into());
    }
    optimize::create_system_restore_point("Melancholy Boost - antes dos ajustes")
        .map(|()| "Ponto de restauração criado pelo Windows.".into())
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn run_system_repair(tool: String, confirmed: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_system_repair_blocking(tool, confirmed))
        .await
        .map_err(|error| format!("A execução da ferramenta foi interrompida: {error}"))?
}

fn run_system_repair_blocking(tool: String, confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme antes de iniciar a verificação do Windows.".into());
    }
    if !optimize::is_administrator() {
        return Err("DISM e SFC exigem que o aplicativo seja executado como Administrador.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let (executable, arguments): (&str, &[&str]) = match tool.as_str() {
            "dism" => ("dism.exe", &["/Online", "/Cleanup-Image", "/RestoreHealth"]),
            "sfc" => ("sfc.exe", &["/scannow"]),
            _ => return Err("Ferramenta de reparo desconhecida.".into()),
        };
        let system_root = std::env::var_os("SystemRoot")
            .ok_or_else(|| "A pasta do Windows não foi localizada.".to_string())?;
        let executable_path = PathBuf::from(system_root).join("System32").join(executable);
        let output = Command::new(&executable_path)
            .args(arguments)
            .creation_flags(0x08000000)
            .output()
            .map_err(|error| format!("Não foi possível iniciar {executable}: {error}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let result_text = [stdout.trim(), stderr.trim()]
            .into_iter()
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        if !output.status.success() {
            return Err(format!(
                "{executable} encerrou com código {}.\n{}",
                output
                    .status
                    .code()
                    .map(|code| code.to_string())
                    .unwrap_or_else(|| "desconhecido".into()),
                if result_text.is_empty() {
                    "O Windows não retornou detalhes.".into()
                } else {
                    result_text
                }
            ));
        }
        Ok(if result_text.is_empty() {
            format!("{executable} concluído sem retornar texto.")
        } else {
            result_text
        })
    }
    #[cfg(not(windows))]
    {
        let _ = tool;
        Err("DISM e SFC estão disponíveis somente no Windows.".into())
    }
}

fn local_temp_directory() -> Result<PathBuf, String> {
    let profile = std::env::var_os("USERPROFILE")
        .ok_or_else(|| "A pasta de perfil do usuário não foi localizada.".to_string())?;
    let profile = PathBuf::from(profile)
        .canonicalize()
        .map_err(|error| format!("Não foi possível resolver o perfil do usuário: {error}"))?;
    let resolved_temp = std::env::temp_dir()
        .canonicalize()
        .map_err(|error| format!("Não foi possível resolver %TEMP%: {error}"))?;
    if resolved_temp == profile
        || !resolved_temp.starts_with(&profile)
        || !resolved_temp.is_dir()
        || !resolved_temp
            .file_name()
            .map(|name| name.to_string_lossy().eq_ignore_ascii_case("Temp"))
            .unwrap_or(false)
    {
        return Err(
            "%TEMP% não passou pela validação de segurança dentro do perfil do usuário.".into(),
        );
    }
    Ok(resolved_temp)
}

fn directory_size(path: &std::path::Path) -> Result<u64, String> {
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|error| format!("Não foi possível inspecionar {}: {error}", path.display()))?;
    if !metadata.file_type().is_dir() {
        return Ok(metadata.len());
    }
    let mut total = 0u64;
    for entry in std::fs::read_dir(path)
        .map_err(|error| format!("Não foi possível ler {}: {error}", path.display()))?
    {
        total = total.saturating_add(directory_size(
            &entry.map_err(|error| error.to_string())?.path(),
        )?);
    }
    Ok(total)
}

#[tauri::command]
fn clean_user_temp_files(confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme antes de limpar os arquivos temporários.".into());
    }
    let target = local_temp_directory()?;
    let mut removed_items = 0usize;
    let mut freed_bytes = 0u64;
    let mut failures = Vec::new();
    for entry in std::fs::read_dir(&target)
        .map_err(|error| format!("Não foi possível listar a pasta Temp: {error}"))?
    {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let bytes = directory_size(&path)?;
        let result = if entry
            .file_type()
            .map_err(|error| format!("Não foi possível inspecionar {}: {error}", path.display()))?
            .is_dir()
        {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
        match result {
            Ok(()) => {
                removed_items += 1;
                freed_bytes = freed_bytes.saturating_add(bytes);
            }
            Err(error) => failures.push(format!("{}: {error}", path.display())),
        }
    }
    if !failures.is_empty() {
        return Err(format!(
            "{removed_items} item(ns) removidos; {} item(ns) estavam em uso ou sem permissão: {}",
            failures.len(),
            failures.join("; ")
        ));
    }
    Ok(format!(
        "{removed_items} item(ns) removidos; aproximadamente {:.1} MB liberados.",
        freed_bytes as f64 / 1_048_576.0
    ))
}

fn enable_recommended_profile(snapshot_path: &std::path::Path) -> Result<String, String> {
    if !optimize::is_administrator() {
        return Err(
            "O perfil recomendado inclui ajustes do sistema e exige Administrador; nenhuma alteração foi aplicada."
                .into(),
        );
    }
    for id in [
        "game_mode",
        "game_capture",
        "queue_priority",
        "delivery_background",
        "menu_delay",
        "mouse_1_to_1",
        "power_profile",
    ] {
        optimize::set_tweak_state(snapshot_path, id, true, true)
            .map_err(|error| format!("Falha ao habilitar {id}: {error}"))?;
    }
    Ok("Perfil de jogos aplicado. Os estados anteriores foram salvos para reversão.".into())
}

#[cfg(windows)]
fn query_wmi<T>(query: &str) -> Result<Vec<T>, String>
where
    T: DeserializeOwned + Send + 'static,
{
    let query = query.to_string();
    thread::Builder::new()
        .name("melancholy-wmi".into())
        .spawn(move || {
            let com = wmi::COMLibrary::new()
                .map_err(|error| format!("Inicialização WMI falhou: {error}"))?;
            let connection = wmi::WMIConnection::new(com)
                .map_err(|error| format!("Conexão WMI falhou: {error}"))?;
            connection
                .raw_query(&query)
                .map_err(|error| format!("Consulta WMI falhou: {error}"))
        })
        .map_err(|error| format!("Não foi possível iniciar a consulta WMI: {error}"))?
        .join()
        .map_err(|_| "A consulta WMI terminou inesperadamente.".to_string())?
}

#[cfg(not(windows))]
fn query_wmi<T: DeserializeOwned>(_query: &str) -> Result<Vec<T>, String> {
    Err("A telemetria WMI está disponível somente no Windows.".into())
}

fn distinct_hardware_values<T, F>(query: &str, mut select: F) -> Result<String, String>
where
    T: DeserializeOwned + Send + 'static,
    F: FnMut(T) -> Option<String>,
{
    Ok(query_wmi::<T>(query)?
        .into_iter()
        .filter_map(|row| select(row))
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>()
        .join(", "))
}

fn format_memory_summary(modules: &[WmiMemoryModule]) -> Option<String> {
    let mut capacities = BTreeMap::<u64, usize>::new();
    let mut frequencies = BTreeSet::new();

    for module in modules {
        if let Some(capacity) = module.capacity.filter(|capacity| *capacity > 0) {
            *capacities.entry(capacity).or_default() += 1;
        }
        if let Some(speed) = module
            .configured_clock_speed
            .filter(|speed| *speed > 0)
            .or_else(|| module.speed.filter(|speed| *speed > 0))
        {
            frequencies.insert(speed);
        }
    }

    if capacities.is_empty() {
        return None;
    }

    let total_bytes = capacities.iter().fold(0_u64, |total, (capacity, count)| {
        total.saturating_add(capacity.saturating_mul(*count as u64))
    });
    let gigabyte = 1024_f64.powi(3);
    let total_gb = (total_bytes as f64 / gigabyte).round() as u64;
    let layout = capacities
        .iter()
        .map(|(capacity, count)| format!("{count}x{:.0} GB", *capacity as f64 / gigabyte))
        .collect::<Vec<_>>()
        .join(" + ");
    let frequency = if frequencies.is_empty() {
        "N/D".to_string()
    } else {
        frequencies
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join("/")
    };

    Some(format!("{total_gb} GB ({layout}) • {frequency} MHz"))
}

fn hardware_value(
    field: &str,
    result: Result<String, String>,
    fallback_value: Option<String>,
    fallback_error: Option<&str>,
    errors: &mut Vec<String>,
) -> String {
    let primary_error = match result {
        Ok(value) if !value.trim().is_empty() => return value,
        Ok(_) => "nenhum modelo foi retornado pelo WMI".to_string(),
        Err(error) => error,
    };
    if let Some(value) = fallback_value.filter(|value| !value.trim().is_empty()) {
        return value;
    }
    let fallback_detail = fallback_error
        .map(|error| format!("; leitura alternativa: {error}"))
        .unwrap_or_default();
    errors.push(format!("{field}: {primary_error}{fallback_detail}"));
    String::new()
}

fn query_powershell_hardware() -> Result<PowerShellHardwareInfo, String> {
    let script = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
$gpu = @(Get-CimInstance -ClassName Win32_VideoController -ErrorAction Stop | ForEach-Object { $_.Name } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
$memory = @(Get-CimInstance -ClassName Win32_PhysicalMemory -ErrorAction Stop | ForEach-Object {
    [pscustomobject]@{
        Capacity = $_.Capacity
        ConfiguredClockSpeed = $_.ConfiguredClockSpeed
        Speed = $_.Speed
    }
})
$storage = @(Get-CimInstance -ClassName Win32_DiskDrive -ErrorAction Stop | ForEach-Object { $_.Model } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
[pscustomobject]@{ gpu = $gpu; memory = $memory; storage = $storage } | ConvertTo-Json -Compress -Depth 3
"#;
    let output = run_powershell(script)?;
    serde_json::from_str(&output).map_err(|error| {
        format!("Não foi possível interpretar os dados de hardware do Windows: {error}")
    })
}

fn query_hardware_info() -> HardwareInfo {
    let gpu = distinct_hardware_values::<WmiNamedValue, _>(
        "SELECT Name FROM Win32_VideoController",
        |row| row.name,
    );
    let memory = query_wmi::<WmiMemoryModule>(
        "SELECT Capacity, ConfiguredClockSpeed, Speed FROM Win32_PhysicalMemory",
    )
    .map(|modules| format_memory_summary(&modules).unwrap_or_default());
    let storage =
        distinct_hardware_values::<WmiDiskDrive, _>("SELECT Model FROM Win32_DiskDrive", |row| {
            row.model
        });
    let needs_fallback = [&gpu, &memory, &storage]
        .iter()
        .any(|result| !matches!(result, Ok(value) if !value.is_empty()));
    let fallback = needs_fallback.then(query_powershell_hardware);
    let fallback_error = fallback
        .as_ref()
        .and_then(|result| result.as_ref().err())
        .cloned();
    let fallback = fallback.and_then(Result::ok);
    let mut errors = Vec::new();
    let gpu = hardware_value(
        "Placa de vídeo",
        gpu,
        fallback.as_ref().map(|info| info.gpu.join(", ")),
        fallback_error.as_deref(),
        &mut errors,
    );
    let memory = hardware_value(
        "Memória RAM",
        memory,
        fallback
            .as_ref()
            .and_then(|info| format_memory_summary(&info.memory)),
        fallback_error.as_deref(),
        &mut errors,
    );
    let storage = hardware_value(
        "Armazenamento",
        storage,
        fallback.as_ref().map(|info| info.storage.join(", ")),
        fallback_error.as_deref(),
        &mut errors,
    );
    HardwareInfo {
        gpu,
        memory,
        storage,
        error: (!errors.is_empty()).then(|| errors.join(" | ")),
    }
}

fn query_gpu_usage() -> Option<f32> {
    #[cfg(windows)]
    {
        query_gpu_usage_pdh().or_else(query_gpu_usage_nvidia_smi)
    }
    #[cfg(not(windows))]
    {
        None
    }
}

#[cfg(windows)]
fn query_gpu_usage_pdh() -> Option<f32> {
    use windows_sys::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
        PdhOpenQueryW, PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE,
        PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA,
    };

    unsafe {
        let mut query: PDH_HQUERY = std::ptr::null_mut();
        if PdhOpenQueryW(std::ptr::null(), 0, &mut query) != 0 {
            return None;
        }

        let path: Vec<u16> = "\\GPU Engine(*)\\Utilization Percentage\0"
            .encode_utf16()
            .collect();
        let mut counter: PDH_HCOUNTER = std::ptr::null_mut();
        if PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) != 0 {
            PdhCloseQuery(query);
            return None;
        }

        let usage = (|| {
            if PdhCollectQueryData(query) != 0 {
                return None;
            }
            thread::sleep(Duration::from_millis(500));
            if PdhCollectQueryData(query) != 0 {
                return None;
            }

            let mut buffer_size = 0;
            let mut item_count = 0;
            let status = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut buffer_size,
                &mut item_count,
                std::ptr::null_mut(),
            );
            if status != PDH_MORE_DATA || buffer_size == 0 {
                return None;
            }

            let capacity = (buffer_size as usize)
                .checked_add(std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>() - 1)?
                / std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
            let mut items = vec![PDH_FMT_COUNTERVALUE_ITEM_W::default(); capacity];
            let mut actual_size = buffer_size;
            let status = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut actual_size,
                &mut item_count,
                items.as_mut_ptr(),
            );
            if status != 0 {
                return None;
            }
            items.truncate(item_count as usize);

            let mut valid = items.into_iter().filter_map(|item| {
                if item.FmtValue.CStatus != PDH_CSTATUS_VALID_DATA {
                    return None;
                }
                let value = item.FmtValue.Anonymous.doubleValue;
                (value.is_finite() && value >= 0.0).then_some(value as f32)
            });
            let total = valid.try_fold(0.0_f32, |sum, value| {
                let next = sum + value;
                next.is_finite().then_some(next)
            })?;
            Some(total.clamp(0.0, 100.0))
        })();

        PdhCloseQuery(query);
        usage
    }
}

#[cfg(windows)]
fn query_gpu_usage_nvidia_smi() -> Option<f32> {
    let arguments = [
        "--query-gpu=utilization.gpu".to_string(),
        "--format=csv,noheader,nounits".to_string(),
    ];
    let candidates = [
        std::env::var_os("ProgramFiles").map(|root| {
            PathBuf::from(root)
                .join("NVIDIA Corporation")
                .join("NVSMI")
                .join("nvidia-smi.exe")
        }),
        std::env::var_os("SystemRoot")
            .map(|root| PathBuf::from(root).join("System32").join("nvidia-smi.exe")),
        Some(PathBuf::from("nvidia-smi.exe")),
    ];

    candidates
        .into_iter()
        .flatten()
        .filter(|path| path == Path::new("nvidia-smi.exe") || path.is_file())
        .find_map(|path| {
            let output = run_hidden_command(&path.to_string_lossy(), &arguments).ok()?;
            output
                .lines()
                .filter_map(|line| line.trim().parse::<f32>().ok())
                .filter(|value| value.is_finite())
                .max_by(f32::total_cmp)
                .map(|value| value.clamp(0.0, 100.0))
        })
}

fn gb(bytes: u64) -> f64 {
    bytes as f64 / 1_073_741_824.0
}

fn usage_percent(used: u64, total: u64) -> f32 {
    if total == 0 {
        0.0
    } else {
        (used as f64 / total as f64 * 100.0).clamp(0.0, 100.0) as f32
    }
}

const DNS_SERVERS: [&str; 4] = ["1.1.1.1", "8.8.8.8", "9.9.9.9", "208.67.222.222"];
const CLOUDFLARE_LATENCY_ADDRESS: &str = "1.1.1.1:443";
const LATENCY_SAMPLE_COUNT: usize = 10;
const LATENCY_MIN_SUCCESSFUL_SAMPLES: usize = 8;

#[tauri::command]
fn get_network_adapters() -> Result<Vec<String>, String> {
    let wmi_result = query_wmi::<WmiNetworkAdapter>(
        "SELECT NetConnectionID, NetEnabled FROM Win32_NetworkAdapter WHERE NetConnectionID IS NOT NULL AND NetEnabled = TRUE",
    );
    if let Ok(rows) = &wmi_result {
        let adapters = rows
            .iter()
            .filter(|row| row.enabled.unwrap_or(false))
            .filter_map(|row| row.connection_id.as_deref())
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_string)
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        if !adapters.is_empty() {
            return Ok(adapters);
        }
    }

    match active_network_adapters_powershell() {
        Ok(adapters) if !adapters.is_empty() => Ok(adapters),
        Ok(_) => Err("O Windows não encontrou adaptadores de rede conectados.".into()),
        Err(error) => Err(format!(
            "Não foi possível listar os adaptadores. WMI: {}; leitura alternativa: {error}",
            wmi_result
                .err()
                .unwrap_or_else(|| "nenhuma interface ativa foi retornada".into())
        )),
    }
}

#[tauri::command]
fn measure_dns_latency(server: String) -> Result<LatencyMeasurement, String> {
    if !DNS_SERVERS.contains(&server.as_str()) {
        return Err("Servidor DNS não permitido.".into());
    }
    let address: SocketAddr = format!("{server}:53")
        .parse()
        .map_err(|error| format!("Endereço DNS inválido: {error}"))?;
    measure_tcp_latency(address)
}

#[tauri::command]
fn flush_dns_cache(confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme antes de limpar o cache DNS.".into());
    }
    run_hidden_command("ipconfig", &["/flushdns".into()]).map(|output| output.trim().to_string())
}

#[tauri::command]
fn set_dns_server(adapter: String, server: String, confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme antes de alterar o servidor DNS.".into());
    }
    if !optimize::is_administrator() {
        return Err("Alterar DNS exige privilégios de Administrador.".into());
    }
    if !DNS_SERVERS.contains(&server.as_str()) {
        return Err("Servidor DNS não permitido.".into());
    }
    let adapter = get_network_adapters()?
        .into_iter()
        .find(|name| name.eq_ignore_ascii_case(&adapter))
        .ok_or_else(|| "O adaptador selecionado não está ativo.".to_string())?;
    run_hidden_command(
        "netsh",
        &[
            "interface".into(),
            "ipv4".into(),
            "set".into(),
            "dnsservers".into(),
            format!("name={adapter}"),
            "source=static".into(),
            server,
            "register=primary".into(),
            "validate=no".into(),
        ],
    )
    .map(|output| output.trim().to_string())
}

#[tauri::command]
fn set_dns_auto(adapter: String, confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirme antes de restaurar o DNS automático.".into());
    }
    if !optimize::is_administrator() {
        return Err("Alterar DNS exige privilégios de Administrador.".into());
    }
    let adapter = get_network_adapters()?
        .into_iter()
        .find(|name| name.eq_ignore_ascii_case(&adapter))
        .ok_or_else(|| "O adaptador selecionado não está ativo.".to_string())?;
    run_hidden_command(
        "netsh",
        &[
            "interface".into(),
            "ipv4".into(),
            "set".into(),
            "dnsservers".into(),
            format!("name={adapter}"),
            "source=dhcp".into(),
        ],
    )
    .map(|output| output.trim().to_string())
}

fn run_hidden_command(program: &str, arguments: &[String]) -> Result<String, String> {
    let mut command = Command::new(program);
    command.args(arguments);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .output()
        .map_err(|error| format!("Não foi possível executar {program}: {error}"))?;
    if !output.status.success() {
        let error = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if error.is_empty() {
            format!("{program} terminou com o código {}.", output.status)
        } else {
            error
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn run_powershell(script: &str) -> Result<String, String> {
    #[cfg(windows)]
    {
        let system_root = std::env::var_os("SystemRoot")
            .ok_or_else(|| "A pasta do Windows não foi localizada.".to_string())?;
        let executable = PathBuf::from(system_root)
            .join("System32")
            .join("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe");
        if !executable.is_file() {
            return Err("O Windows PowerShell não foi encontrado.".into());
        }
        let program = executable.to_string_lossy().into_owned();
        let arguments = [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            script,
        ]
        .into_iter()
        .map(str::to_string)
        .collect::<Vec<_>>();
        return run_hidden_command(&program, &arguments);
    }
    #[cfg(not(windows))]
    {
        let _ = script;
        Err("A leitura alternativa via PowerShell está disponível somente no Windows.".into())
    }
}

fn active_network_adapters_powershell() -> Result<Vec<String>, String> {
    let script = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
Get-NetAdapter -ErrorAction Stop | Where-Object { $_.Status -eq 'Up' } | ForEach-Object { $_.Name }
"#;
    let output = run_powershell(script)?;
    let adapters = output
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    Ok(adapters)
}

fn tcp_ping_ms(address: SocketAddr) -> Result<f64, String> {
    let started = Instant::now();
    TcpStream::connect_timeout(&address, Duration::from_millis(1500))
        .map_err(|error| format!("Falha no teste de conexão TCP: {error}"))?;
    Ok(started.elapsed().as_secs_f64() * 1_000.0)
}

fn measure_tcp_latency(address: SocketAddr) -> Result<LatencyMeasurement, String> {
    let mut samples = Vec::with_capacity(LATENCY_SAMPLE_COUNT);
    for index in 0..LATENCY_SAMPLE_COUNT {
        if let Ok(sample) = tcp_ping_ms(address) {
            samples.push(sample);
        }
        if index + 1 < LATENCY_SAMPLE_COUNT {
            thread::sleep(Duration::from_millis(250));
        }
    }

    summarize_latency_samples(&samples)
}

fn summarize_latency_samples(samples: &[f64]) -> Result<LatencyMeasurement, String> {
    if samples.len() < LATENCY_MIN_SUCCESSFUL_SAMPLES {
        return Err(format!(
            "Apenas {} de {LATENCY_SAMPLE_COUNT} amostras responderam; são necessárias pelo menos {LATENCY_MIN_SUCCESSFUL_SAMPLES}.",
            samples.len()
        ));
    }

    Ok(LatencyMeasurement {
        average_ms: samples.iter().sum::<f64>() / samples.len() as f64,
        successful_samples: samples.len(),
        total_samples: LATENCY_SAMPLE_COUNT,
    })
}

#[tauri::command]
fn test_connection() -> Result<LatencyMeasurement, String> {
    let address = CLOUDFLARE_LATENCY_ADDRESS
        .parse()
        .map_err(|error| format!("Endereço de teste inválido: {error}"))?;
    measure_tcp_latency(address)
}

#[derive(Clone, Copy)]
struct CpuTimes {
    idle: u64,
    kernel: u64,
    user: u64,
}

fn cpu_usage_from_times(previous: CpuTimes, current: CpuTimes) -> Option<f32> {
    let kernel_delta = current.kernel.checked_sub(previous.kernel)?;
    let user_delta = current.user.checked_sub(previous.user)?;
    let idle_delta = current.idle.checked_sub(previous.idle)?;
    let total_delta = kernel_delta.checked_add(user_delta)?;
    if total_delta == 0 || idle_delta > total_delta {
        return None;
    }

    Some(((total_delta - idle_delta) as f64 / total_delta as f64 * 100.0).clamp(0.0, 100.0) as f32)
}

#[cfg(windows)]
fn system_cpu_times() -> Result<CpuTimes, String> {
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    fn filetime_value(value: FILETIME) -> u64 {
        ((value.dwHighDateTime as u64) << 32) | value.dwLowDateTime as u64
    }

    let mut idle = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 {
        return Err(format!(
            "GetSystemTimes falhou: {}",
            std::io::Error::last_os_error()
        ));
    }

    Ok(CpuTimes {
        idle: filetime_value(idle),
        kernel: filetime_value(kernel),
        user: filetime_value(user),
    })
}

#[cfg(windows)]
fn windows_cpu_usage_fallback() -> Result<f32, String> {
    let previous = system_cpu_times()?;
    thread::sleep(MINIMUM_CPU_UPDATE_INTERVAL);
    let current = system_cpu_times()?;
    cpu_usage_from_times(previous, current)
        .ok_or_else(|| "GetSystemTimes não forneceu um intervalo válido de CPU.".into())
}

#[cfg(not(windows))]
fn windows_cpu_usage_fallback() -> Result<f32, String> {
    Err("O fallback GetSystemTimes só está disponível no Windows.".into())
}

fn refresh_cpu_usage(system: &mut System) -> f32 {
    system.refresh_cpu();
    thread::sleep(MINIMUM_CPU_UPDATE_INTERVAL);
    system.refresh_cpu();
    let usage = system.global_cpu_info().cpu_usage().clamp(0.0, 100.0);
    if usage > 0.0 {
        return usage;
    }

    match windows_cpu_usage_fallback() {
        Ok(fallback_usage) => fallback_usage,
        Err(error) => {
            eprintln!("Fallback de uso de CPU indisponível: {error}");
            usage
        }
    }
}

#[tauri::command]
fn get_system_stats(state: State<'_, AppState>) -> Result<SystemStats, String> {
    let (cpu_usage, memory_used, memory_total, cpu_model) = {
        let mut system = lock_state(&state.system)?;
        let cpu_usage = refresh_cpu_usage(&mut system);
        system.refresh_memory();
        let cpu_model = system
            .cpus()
            .first()
            .map(|cpu| cpu.brand().trim().to_string())
            .filter(|model| !model.is_empty())
            .unwrap_or_else(|| "Não detectado".into());
        (
            cpu_usage,
            system.used_memory(),
            system.total_memory(),
            cpu_model,
        )
    };

    let disks = Disks::new_with_refreshed_list();
    let system_disk = disks.list().iter().find(|disk| {
        disk.mount_point()
            .to_string_lossy()
            .trim_end_matches('\\')
            .eq_ignore_ascii_case("C:")
    });
    let (storage_total, storage_used) = system_disk
        .map(|disk| {
            let total = disk.total_space();
            (total, total.saturating_sub(disk.available_space()))
        })
        .unwrap_or((0, 0));

    let (hardware, hardware_error) = {
        let mut cached = lock_state(&state.hardware)?;
        let mut last_attempt = lock_state(&state.hardware_last_attempt)?;
        let retry_failed_query = cached
            .as_ref()
            .map(|info| info.error.is_some())
            .unwrap_or(true)
            && last_attempt
                .as_ref()
                .map(|attempted| attempted.elapsed() >= Duration::from_secs(30))
                .unwrap_or(true);
        if retry_failed_query {
            *cached = Some(query_hardware_info());
            *last_attempt = Some(Instant::now());
        }
        match cached.as_ref() {
            Some(info) => (info.clone(), info.error.clone()),
            None => return Err("A detecção dos modelos de hardware não foi inicializada.".into()),
        }
    };
    let gpu_usage_percent = query_gpu_usage();
    let computer_name = std::env::var("COMPUTERNAME")
        .ok()
        .filter(|name| !name.trim().is_empty())
        .or_else(System::host_name)
        .unwrap_or_else(|| "Não detectada".into());

    Ok(SystemStats {
        cpu_usage_percent: cpu_usage,
        gpu_usage_percent,
        memory_used_gb: gb(memory_used),
        memory_total_gb: gb(memory_total),
        memory_usage_percent: usage_percent(memory_used, memory_total),
        storage_used_gb: gb(storage_used),
        storage_total_gb: gb(storage_total),
        storage_usage_percent: usage_percent(storage_used, storage_total),
        cpu_model,
        gpu_model: if hardware.gpu.is_empty() {
            "Não detectado".into()
        } else {
            hardware.gpu
        },
        memory_model: if hardware.memory.is_empty() {
            "Não detectado".into()
        } else {
            hardware.memory
        },
        storage_model: if hardware.storage.is_empty() {
            "Não detectado".into()
        } else {
            hardware.storage
        },
        windows_version: System::long_os_version().unwrap_or_else(|| "Windows".into()),
        app_user: "user".into(),
        computer_name,
        is_administrator: optimize::is_administrator(),
        hardware_error,
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(AppState::new())
        .setup(|app| {
            let open_item =
                MenuItem::with_id(app, "open", "Abrir Melancholy Boost", true, None::<&str>)?;
            let exit_item = MenuItem::with_id(app, "exit", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &exit_item])?;
            let icon = app.default_window_icon().cloned().ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "O ícone padrão da janela não foi carregado.",
                )
            })?;

            TrayIconBuilder::new()
                .icon(icon)
                .tooltip("Melancholy Boost")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => {
                        if let Err(error) = show_main_window(app) {
                            eprintln!("Falha ao abrir a janela principal: {error}");
                        }
                    }
                    "exit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                    | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } = event
                    {
                        if let Err(error) = show_main_window(tray.app_handle()) {
                            eprintln!("Falha ao abrir a janela principal: {error}");
                        }
                    }
                })
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_minimize,
            window_start_dragging,
            window_close,
            open_project_repository,
            list_resolutions,
            get_display_resolution,
            estimate_gaming_resolution,
            calculate_edpi,
            sensitivity_for_edpi,
            audit_mouse,
            fix_mouse,
            crosshair_preview,
            save_cfg,
            generate_cfg_preview,
            apply_all_safe,
            apply_optimization_category,
            clean_update_cache,
            get_health_audit,
            get_system_stats,
            get_tweak_states,
            set_tweak_state,
            revert_all_tweaks,
            create_system_restore_point,
            run_system_repair,
            clean_user_temp_files,
            get_network_adapters,
            measure_dns_latency,
            flush_dns_cache,
            set_dns_server,
            set_dns_auto,
            test_connection
        ])
        .run(tauri::generate_context!())
        .expect("falha ao iniciar Melancholy Boost");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn latency_average_uses_successful_samples_and_requires_eight() {
        let samples = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0];
        let result = summarize_latency_samples(&samples).expect("eight samples should be enough");
        assert_eq!(result.average_ms, 4.5);
        assert_eq!(result.successful_samples, 8);
        assert_eq!(result.total_samples, 10);
        assert!(summarize_latency_samples(&samples[..7]).is_err());
    }

    #[test]
    fn gpu_usage_is_missing_or_a_valid_percentage() {
        assert!(query_gpu_usage().map_or(true, |usage| {
            usage.is_finite() && (0.0..=100.0).contains(&usage)
        }));
    }

    #[test]
    fn windows_cpu_fallback_uses_kernel_user_and_idle_deltas() {
        let previous = CpuTimes {
            idle: 100,
            kernel: 500,
            user: 200,
        };
        let current = CpuTimes {
            idle: 160,
            kernel: 600,
            user: 300,
        };

        assert_eq!(cpu_usage_from_times(previous, current), Some(70.0));
        assert_eq!(cpu_usage_from_times(previous, previous), None);
    }

    #[test]
    fn memory_summary_uses_module_capacity_and_configured_speed() {
        let module_capacity = 16 * 1024 * 1024 * 1024;
        let modules = [
            WmiMemoryModule {
                capacity: Some(module_capacity),
                configured_clock_speed: Some(2666),
                speed: Some(3200),
            },
            WmiMemoryModule {
                capacity: Some(module_capacity),
                configured_clock_speed: Some(2666),
                speed: Some(3200),
            },
        ];

        assert_eq!(
            format_memory_summary(&modules).as_deref(),
            Some("32 GB (2x16 GB) • 2666 MHz")
        );
    }

    #[test]
    fn memory_summary_falls_back_to_speed_and_keeps_mixed_module_sizes() {
        let modules = [
            WmiMemoryModule {
                capacity: Some(8 * 1024 * 1024 * 1024),
                configured_clock_speed: None,
                speed: Some(3200),
            },
            WmiMemoryModule {
                capacity: Some(16 * 1024 * 1024 * 1024),
                configured_clock_speed: Some(0),
                speed: Some(3200),
            },
        ];

        assert_eq!(
            format_memory_summary(&modules).as_deref(),
            Some("24 GB (1x8 GB + 1x16 GB) • 3200 MHz")
        );
    }
}
