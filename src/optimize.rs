use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

use colored::Colorize;
use serde::{Deserialize, Serialize};

use crate::{AppResult, OptimizeArgs};

const ULTIMATE_PERFORMANCE_GUID: &str = "e9a42b02-d5df-448d-aa00-03f14749eb61";
const USB_SUBGROUP_GUID: &str = "2a737441-1930-4402-8d77-b2bebba308a3";
const USB_SELECTIVE_SUSPEND_GUID: &str = "48e6b7a6-50f5-4782-a5d4-53bb8f07e226";

pub fn run(args: OptimizeArgs) -> AppResult<()> {
    run_with_confirmation(args, None)
}

pub fn run_gui(args: OptimizeArgs, confirmed: bool) -> AppResult<()> {
    if !confirmed {
        return Err("Confirme a operação na interface antes de aplicar alterações.".into());
    }
    run_with_confirmation(args, Some(true))
}

fn run_with_confirmation(args: OptimizeArgs, confirmed: Option<bool>) -> AppResult<()> {
    let all_safe = args.all_safe;
    let energy = all_safe || args.energy;
    let games = all_safe || args.games;
    let audio_keyboard = all_safe || args.audio_keyboard;
    let interface_telemetry = all_safe || args.interface_telemetry;
    let clean_cache = args.clean_update_cache;

    if !(energy || games || audio_keyboard || interface_telemetry || clean_cache) {
        return Err("Selecione ao menos uma categoria ou use --all-safe.".into());
    }
    if args.apply.apply {
        if (energy || interface_telemetry || clean_cache) && !is_administrator() {
            return Err(
                "Esta seleção exige privilégios de Administrador (powercfg, HKLM ou cache de atualização)."
                    .into(),
            );
        }
        let accepted = match confirmed {
            Some(accepted) => accepted,
            None => confirm_apply("Aplicar as alterações selecionadas do Windows?")?,
        };
        if !accepted {
            println!("{}", "Operação cancelada.".yellow());
            return Ok(());
        }
    } else {
        println!(
            "{}",
            "Modo simulação: nenhuma alteração será aplicada."
                .yellow()
                .bold()
        );
    }

    if energy {
        if args.apply.apply {
            configure_power()?;
        } else {
            println!("Simulação: duplicar/ativar Desempenho Máximo, desativar suspensão seletiva USB e hibernação/inicialização rápida.");
        }
    }
    if games {
        apply_registry_set(
            "Configurações de jogos",
            &[
                (
                    Hive::CurrentUser,
                    "Software\\Microsoft\\GameBar",
                    "AutoGameModeEnabled",
                    RegistryValue::Dword(1),
                ),
                (
                    Hive::CurrentUser,
                    "System\\GameConfigStore",
                    "GameDVR_Enabled",
                    RegistryValue::Dword(0),
                ),
                (
                    Hive::CurrentUser,
                    "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\GameDVR",
                    "AppCaptureEnabled",
                    RegistryValue::Dword(0),
                ),
            ],
            args.apply.apply,
        )?;
        println!("{}", "Assistente de Foco: confira e desative manualmente em Configurações > Sistema > Foco; o estado é armazenado em formato interno do Windows.".yellow());
    }
    if audio_keyboard {
        apply_registry_set(
            "Áudio e teclado",
            &[
                (
                    Hive::CurrentUser,
                    "Software\\Microsoft\\Multimedia\\Audio",
                    "UserDuckingPreference",
                    RegistryValue::Dword(3),
                ),
                (
                    Hive::CurrentUser,
                    "Keyboard Layout\\Toggle",
                    "Hotkey",
                    RegistryValue::String("3"),
                ),
                (
                    Hive::CurrentUser,
                    "Keyboard Layout\\Toggle",
                    "Language Hotkey",
                    RegistryValue::String("3"),
                ),
            ],
            args.apply.apply,
        )?;
    }
    if interface_telemetry {
        apply_registry_set(
            "Interface, telemetria e apps em segundo plano",
            &[
                (
                    Hive::CurrentUser,
                    "Control Panel\\Desktop",
                    "MenuShowDelay",
                    RegistryValue::String("0"),
                ),
                (
                    Hive::CurrentUser,
                    "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
                    "EnableTransparency",
                    RegistryValue::Dword(0),
                ),
                (
                    Hive::LocalMachine,
                    "SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection",
                    "AllowTelemetry",
                    RegistryValue::Dword(0),
                ),
                (
                    Hive::LocalMachine,
                    "SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization",
                    "DODownloadMode",
                    RegistryValue::Dword(0),
                ),
                (
                    Hive::CurrentUser,
                    "Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications",
                    "GlobalUserDisabled",
                    RegistryValue::Dword(1),
                ),
            ],
            args.apply.apply,
        )?;
    }
    if clean_cache {
        if args.apply.apply {
            clean_update_cache()?;
        } else {
            println!(
                "Simulação: limpar somente os itens de {}.",
                update_cache_path().display()
            );
        }
    }
    print_manual_checklist();
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthCheck {
    pub id: &'static str,
    pub label: &'static str,
    pub passed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TweakState {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub requires_admin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedRegistryValue {
    value_type: u32,
    bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RegistryBackup {
    hive: String,
    path: String,
    name: String,
    previous: Option<SavedRegistryValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PowerBackup {
    original_scheme: String,
    duplicated_scheme: Option<String>,
    hibernation_was_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ServiceBackup {
    name: String,
    start_type: u32,
    was_running: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct TweakLedger {
    registry: BTreeMap<String, Vec<RegistryBackup>>,
    enabled: BTreeSet<String>,
    power: Option<PowerBackup>,
    #[serde(default)]
    services: BTreeMap<String, ServiceBackup>,
}

struct RegistryMutation {
    hive: Hive,
    path: &'static str,
    name: &'static str,
    value: RegistryValue,
}

struct TweakDefinition {
    id: &'static str,
    label: &'static str,
    requires_admin: bool,
    mutations: Vec<RegistryMutation>,
}

#[derive(Clone, Copy)]
struct ServiceDefinition {
    id: &'static str,
    name: &'static str,
    label: &'static str,
}

fn service_definitions() -> [ServiceDefinition; 10] {
    [
        ServiceDefinition {
            id: "service_diagtrack",
            name: "DiagTrack",
            label: "Connected User Experiences and Telemetry (DiagTrack)",
        },
        ServiceDefinition {
            id: "service_dmwappush",
            name: "dmwappushservice",
            label: "WAP Push Message Routing (dmwappushservice)",
        },
        ServiceDefinition {
            id: "service_mapsbroker",
            name: "MapsBroker",
            label: "Downloaded Maps Manager (MapsBroker)",
        },
        ServiceDefinition {
            id: "service_retaildemo",
            name: "RetailDemo",
            label: "Retail Demo Service",
        },
        ServiceDefinition {
            id: "service_fax",
            name: "Fax",
            label: "Fax",
        },
        ServiceDefinition {
            id: "service_sysmain",
            name: "SysMain",
            label: "SysMain",
        },
        ServiceDefinition {
            id: "service_wsearch",
            name: "WSearch",
            label: "Windows Search (WSearch)",
        },
        ServiceDefinition {
            id: "service_wersvc",
            name: "WerSvc",
            label: "Windows Error Reporting (WerSvc)",
        },
        ServiceDefinition {
            id: "service_spooler",
            name: "Spooler",
            label: "Print Spooler (Spooler)",
        },
        ServiceDefinition {
            id: "service_bthserv",
            name: "bthserv",
            label: "Bluetooth Support Service (bthserv)",
        },
    ]
}

const PROTECTED_SERVICES: [&str; 6] = [
    "BITS",
    "wuauserv",
    "XblAuthManager",
    "XblGameSave",
    "XboxGipSvc",
    "XboxNetApiSvc",
];

fn tweak_definitions() -> Vec<TweakDefinition> {
    vec![
        TweakDefinition {
            id: "game_mode",
            label: "Modo de Jogo",
            requires_admin: false,
            mutations: vec![RegistryMutation {
                hive: Hive::CurrentUser,
                path: "Software\\Microsoft\\GameBar",
                name: "AutoGameModeEnabled",
                value: RegistryValue::Dword(1),
            }],
        },
        TweakDefinition {
            id: "game_capture",
            label: "Captura de jogos (Game DVR)",
            requires_admin: false,
            mutations: vec![
                RegistryMutation {
                    hive: Hive::CurrentUser,
                    path: "System\\GameConfigStore",
                    name: "GameDVR_Enabled",
                    value: RegistryValue::Dword(0),
                },
                RegistryMutation {
                    hive: Hive::CurrentUser,
                    path: "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\GameDVR",
                    name: "AppCaptureEnabled",
                    value: RegistryValue::Dword(0),
                },
            ],
        },
        TweakDefinition {
            id: "queue_priority",
            label: "Prioridade multimídia para jogos",
            requires_admin: true,
            mutations: vec![
                RegistryMutation {
                    hive: Hive::LocalMachine,
                    path: "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games",
                    name: "GPU Priority",
                    value: RegistryValue::Dword(8),
                },
                RegistryMutation {
                    hive: Hive::LocalMachine,
                    path: "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games",
                    name: "Priority",
                    value: RegistryValue::Dword(6),
                },
                RegistryMutation {
                    hive: Hive::LocalMachine,
                    path: "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games",
                    name: "Scheduling Category",
                    value: RegistryValue::String("High"),
                },
                RegistryMutation {
                    hive: Hive::LocalMachine,
                    path: "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games",
                    name: "SFIO Priority",
                    value: RegistryValue::String("High"),
                },
            ],
        },
        TweakDefinition {
            id: "delivery_background",
            label: "Entrega P2P e apps em segundo plano",
            requires_admin: true,
            mutations: vec![
                RegistryMutation {
                    hive: Hive::LocalMachine,
                    path: "SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization",
                    name: "DODownloadMode",
                    value: RegistryValue::Dword(0),
                },
                RegistryMutation {
                    hive: Hive::CurrentUser,
                    path: "Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications",
                    name: "GlobalUserDisabled",
                    value: RegistryValue::Dword(1),
                },
            ],
        },
        TweakDefinition {
            id: "menu_delay",
            label: "Resposta de menus",
            requires_admin: false,
            mutations: vec![RegistryMutation {
                hive: Hive::CurrentUser,
                path: "Control Panel\\Desktop",
                name: "MenuShowDelay",
                value: RegistryValue::String("0"),
            }],
        },
        TweakDefinition {
            id: "mouse_1_to_1",
            label: "Mouse 1:1",
            requires_admin: false,
            mutations: vec![
                RegistryMutation {
                    hive: Hive::CurrentUser,
                    path: "Control Panel\\Mouse",
                    name: "MouseSensitivity",
                    value: RegistryValue::String("10"),
                },
                RegistryMutation {
                    hive: Hive::CurrentUser,
                    path: "Control Panel\\Mouse",
                    name: "MouseSpeed",
                    value: RegistryValue::String("0"),
                },
                RegistryMutation {
                    hive: Hive::CurrentUser,
                    path: "Control Panel\\Mouse",
                    name: "MouseThreshold1",
                    value: RegistryValue::String("0"),
                },
                RegistryMutation {
                    hive: Hive::CurrentUser,
                    path: "Control Panel\\Mouse",
                    name: "MouseThreshold2",
                    value: RegistryValue::String("0"),
                },
            ],
        },
    ]
}

fn service_definition(id: &str) -> Option<ServiceDefinition> {
    service_definitions()
        .into_iter()
        .find(|definition| definition.id == id && !PROTECTED_SERVICES.contains(&definition.name))
}

pub fn get_tweak_states(snapshot_path: &Path) -> AppResult<Vec<TweakState>> {
    let ledger = load_tweak_ledger(snapshot_path)?;
    let mut states = tweak_definitions()
        .into_iter()
        .map(|definition| TweakState {
            id: definition.id.to_string(),
            label: definition.label.to_string(),
            enabled: ledger.enabled.contains(definition.id),
            requires_admin: definition.requires_admin || definition.id == "power_profile",
        })
        .chain(std::iter::once(TweakState {
            id: "power_profile".into(),
            label: "Desempenho Máximo e USB seletivo OFF".into(),
            enabled: ledger.enabled.contains("power_profile"),
            requires_admin: true,
        }))
        .collect::<Vec<_>>();
    states.extend(
        service_definitions()
            .into_iter()
            .map(|definition| TweakState {
                id: definition.id.into(),
                label: definition.label.into(),
                enabled: ledger.enabled.contains(definition.id),
                requires_admin: true,
            }),
    );
    Ok(states)
}

pub fn set_tweak_state(
    snapshot_path: &Path,
    id: &str,
    enabled: bool,
    confirmed: bool,
) -> AppResult<TweakState> {
    if !confirmed {
        return Err("Confirme a alteração antes de modificar o Windows.".into());
    }
    let definition = tweak_definitions()
        .into_iter()
        .find(|definition| definition.id == id);
    let service = service_definition(id);
    if id != "power_profile" && definition.is_none() && service.is_none() {
        return Err("Ajuste desconhecido.".into());
    }
    let requires_admin = id == "power_profile"
        || service.is_some()
        || definition
            .as_ref()
            .map(|item| item.requires_admin)
            .unwrap_or(false);
    if requires_admin && !is_administrator() {
        return Err("Este ajuste exige privilégios de Administrador.".into());
    }

    let mut ledger = load_tweak_ledger(snapshot_path)?;
    if enabled {
        if ledger.enabled.contains(id) {
            return Ok(state_for(id, true, requires_admin));
        }
        if id == "power_profile" {
            enable_power_profile(snapshot_path, &mut ledger)?;
        } else if let Some(service) = service {
            enable_service(snapshot_path, &mut ledger, id, service)?;
        } else if let Some(definition) = definition {
            let backups = capture_registry_values(&definition.mutations)?;
            ledger.registry.insert(id.to_string(), backups);
            ledger.enabled.insert(id.to_string());
            save_tweak_ledger(snapshot_path, &ledger)?;
            for mutation in &definition.mutations {
                set_registry_value(mutation.hive, mutation.path, mutation.name, &mutation.value)?;
            }
            save_tweak_ledger(snapshot_path, &ledger)?;
        }
    } else if id == "power_profile" {
        if ledger.power.is_some() {
            restore_power_profile(&mut ledger)?;
            ledger.enabled.remove(id);
            save_tweak_ledger(snapshot_path, &ledger)?;
        }
    } else if service.is_some() {
        if let Some(backup) = ledger.services.get(id).cloned() {
            restore_service(&backup)?;
            ledger.services.remove(id);
            ledger.enabled.remove(id);
            save_tweak_ledger(snapshot_path, &ledger)?;
        } else {
            ledger.enabled.remove(id);
            save_tweak_ledger(snapshot_path, &ledger)?;
        }
    } else if let Some(backups) = ledger.registry.get(id).cloned() {
        for backup in &backups {
            restore_registry_value(backup)?;
        }
        ledger.registry.remove(id);
        ledger.enabled.remove(id);
        save_tweak_ledger(snapshot_path, &ledger)?;
    } else {
        ledger.enabled.remove(id);
        save_tweak_ledger(snapshot_path, &ledger)?;
    }

    Ok(state_for(id, ledger.enabled.contains(id), requires_admin))
}

pub fn revert_all_tweaks(snapshot_path: &Path, confirmed: bool) -> AppResult<String> {
    if !confirmed {
        return Err("Confirme antes de reverter os ajustes registrados.".into());
    }
    let mut ledger = load_tweak_ledger(snapshot_path)?;
    for (id, backups) in ledger.registry.clone() {
        for backup in &backups {
            restore_registry_value(backup)?;
        }
        ledger.registry.remove(&id);
        ledger.enabled.remove(&id);
        save_tweak_ledger(snapshot_path, &ledger)?;
    }
    for (id, backup) in ledger.services.clone() {
        restore_service(&backup)?;
        ledger.services.remove(&id);
        ledger.enabled.remove(&id);
        save_tweak_ledger(snapshot_path, &ledger)?;
    }
    if ledger.power.is_some() {
        restore_power_profile(&mut ledger)?;
        ledger.enabled.remove("power_profile");
        save_tweak_ledger(snapshot_path, &ledger)?;
    }
    Ok("Os ajustes com snapshot foram revertidos aos valores anteriores.".into())
}

pub fn create_system_restore_point(description: &str) -> AppResult<()> {
    #[cfg(windows)]
    {
        if !is_administrator() {
            return Err("Criar um ponto de restauração exige privilégios de Administrador.".into());
        }
        let mut description_utf16: Vec<u16> = description.encode_utf16().take(255).collect();
        description_utf16.push(0);
        let mut info = RestorePointInfo {
            event_type: 100,
            restore_point_type: 12,
            sequence_number: 0,
            description: [0; 256],
        };
        info.description[..description_utf16.len()].copy_from_slice(&description_utf16);
        let mut status = RestorePointStatus {
            status: 0,
            sequence_number: 0,
        };
        let library_name: Vec<u16> = "SrClient.dll\0".encode_utf16().collect();
        let module = unsafe { LoadLibraryW(library_name.as_ptr()) };
        if module.is_null() {
            return Err(std::io::Error::last_os_error().into());
        }
        let procedure = unsafe { GetProcAddress(module, b"SRSetRestorePointW\0".as_ptr().cast()) };
        if procedure.is_null() {
            unsafe {
                FreeLibrary(module);
            }
            return Err("A API de restauração do Windows não está disponível.".into());
        }
        let set_restore_point: unsafe extern "system" fn(
            *mut RestorePointInfo,
            *mut RestorePointStatus,
        ) -> i32 = unsafe { std::mem::transmute(procedure) };
        let started = unsafe { set_restore_point(&mut info, &mut status) };
        if started == 0 || status.status != 0 {
            unsafe {
                FreeLibrary(module);
            }
            return Err(format!(
                "O Windows não criou o ponto de restauração (código {}).",
                status.status
            )
            .into());
        }

        info.event_type = 101;
        info.sequence_number = match u32::try_from(status.sequence_number) {
            Ok(sequence_number) => sequence_number,
            Err(_) => {
                unsafe {
                    FreeLibrary(module);
                }
                return Err(
                    "O Windows retornou um identificador inválido para o ponto de restauração."
                        .into(),
                );
            }
        };
        let ended = unsafe { set_restore_point(&mut info, &mut status) };
        unsafe {
            FreeLibrary(module);
        }
        if ended == 0 || status.status != 0 {
            return Err(format!(
                "O Windows iniciou, mas não concluiu o ponto de restauração (código {}).",
                status.status
            )
            .into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = description;
        Err("Pontos de restauração estão disponíveis somente no Windows.".into())
    }
}

#[cfg(windows)]
#[repr(C)]
struct RestorePointInfo {
    event_type: u32,
    restore_point_type: u32,
    sequence_number: u32,
    description: [u16; 256],
}

#[cfg(windows)]
#[repr(C)]
struct RestorePointStatus {
    status: u32,
    sequence_number: i64,
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryW(name: *const u16) -> *mut std::ffi::c_void;
    fn GetProcAddress(
        module: *mut std::ffi::c_void,
        name: *const std::ffi::c_char,
    ) -> *mut std::ffi::c_void;
    fn FreeLibrary(module: *mut std::ffi::c_void) -> i32;
}

fn state_for(id: &str, enabled: bool, requires_admin: bool) -> TweakState {
    let label = tweak_definitions()
        .into_iter()
        .find(|definition| definition.id == id)
        .map(|definition| definition.label.to_string())
        .or_else(|| service_definition(id).map(|definition| definition.label.into()))
        .unwrap_or_else(|| "Desempenho Máximo e USB seletivo OFF".into());
    TweakState {
        id: id.into(),
        label,
        enabled,
        requires_admin,
    }
}

fn load_tweak_ledger(path: &Path) -> AppResult<TweakLedger> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(TweakLedger::default()),
        Err(error) => Err(error.into()),
    }
}

fn save_tweak_ledger(path: &Path, ledger: &TweakLedger) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let temp_path = path.with_extension("tmp");
    std::fs::write(&temp_path, serde_json::to_vec_pretty(ledger)?)?;
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let source: Vec<u16> = temp_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let destination: Vec<u16> = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let moved = unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), 0x1 | 0x8) };
        if moved == 0 {
            let error = std::io::Error::last_os_error();
            let _ = std::fs::remove_file(&temp_path);
            return Err(error.into());
        }
    }
    #[cfg(not(windows))]
    std::fs::rename(&temp_path, path)?;
    Ok(())
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn MoveFileExW(existing_file: *const u16, new_file: *const u16, flags: u32) -> i32;
}

#[cfg(windows)]
fn capture_registry_values(mutations: &[RegistryMutation]) -> AppResult<Vec<RegistryBackup>> {
    use winreg::{enums::*, RegKey};
    mutations
        .iter()
        .map(|mutation| {
            let (hive, root) = match mutation.hive {
                Hive::CurrentUser => ("HKCU", RegKey::predef(HKEY_CURRENT_USER)),
                Hive::LocalMachine => ("HKLM", RegKey::predef(HKEY_LOCAL_MACHINE)),
            };
            let previous = match root.open_subkey(mutation.path) {
                Ok(key) => match key.get_raw_value(mutation.name) {
                    Ok(value) => Some(SavedRegistryValue {
                        value_type: value.vtype as isize as u32,
                        bytes: value.bytes,
                    }),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                    Err(error) => return Err(error.into()),
                },
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(error.into()),
            };
            Ok(RegistryBackup {
                hive: hive.into(),
                path: mutation.path.into(),
                name: mutation.name.into(),
                previous,
            })
        })
        .collect()
}

#[cfg(not(windows))]
fn capture_registry_values(_mutations: &[RegistryMutation]) -> AppResult<Vec<RegistryBackup>> {
    Err("Ajustes do Registro só estão disponíveis no Windows.".into())
}

#[cfg(windows)]
fn restore_registry_value(backup: &RegistryBackup) -> AppResult<()> {
    use winreg::{enums::*, RegKey, RegValue};
    let root = match backup.hive.as_str() {
        "HKCU" => RegKey::predef(HKEY_CURRENT_USER),
        "HKLM" => RegKey::predef(HKEY_LOCAL_MACHINE),
        _ => return Err("Snapshot contém uma hive de Registro inválida.".into()),
    };
    match &backup.previous {
        Some(previous) => {
            let (key, _) = root.create_subkey(&backup.path)?;
            let value_type = registry_type_from_number(previous.value_type)?;
            key.set_raw_value(
                &backup.name,
                &RegValue {
                    vtype: value_type,
                    bytes: previous.bytes.clone(),
                },
            )?;
        }
        None => match root.open_subkey_with_flags(&backup.path, KEY_SET_VALUE) {
            Ok(key) => match key.delete_value(&backup.name) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        },
    }
    Ok(())
}

#[cfg(windows)]
fn registry_type_from_number(value: u32) -> AppResult<winreg::enums::RegType> {
    use winreg::enums::*;
    match value {
        0 => Ok(REG_NONE),
        1 => Ok(REG_SZ),
        2 => Ok(REG_EXPAND_SZ),
        3 => Ok(REG_BINARY),
        4 => Ok(REG_DWORD),
        5 => Ok(REG_DWORD_BIG_ENDIAN),
        6 => Ok(REG_LINK),
        7 => Ok(REG_MULTI_SZ),
        8 => Ok(REG_RESOURCE_LIST),
        9 => Ok(REG_FULL_RESOURCE_DESCRIPTOR),
        10 => Ok(REG_RESOURCE_REQUIREMENTS_LIST),
        11 => Ok(REG_QWORD),
        _ => Err("Snapshot contém um tipo de valor do Registro desconhecido.".into()),
    }
}

#[cfg(not(windows))]
fn restore_registry_value(_backup: &RegistryBackup) -> AppResult<()> {
    Err("A restauração do Registro só está disponível no Windows.".into())
}

fn enable_service(
    path: &Path,
    ledger: &mut TweakLedger,
    id: &str,
    definition: ServiceDefinition,
) -> AppResult<()> {
    if PROTECTED_SERVICES.contains(&definition.name) {
        return Err(
            "Serviços de atualização, BITS e Xbox são protegidos e não podem ser alterados.".into(),
        );
    }
    let backup = capture_service(&definition.name)?;
    ledger.services.insert(
        id.to_string(),
        ServiceBackup {
            name: definition.name.into(),
            start_type: backup.start_type,
            was_running: backup.was_running,
        },
    );
    ledger.enabled.insert(id.to_string());
    save_tweak_ledger(path, ledger)?;
    if let Err(operation_error) = disable_service(&definition.name) {
        return match restore_service(&backup) {
            Ok(()) => {
                ledger.services.remove(id);
                ledger.enabled.remove(id);
                save_tweak_ledger(path, ledger)?;
                Err(operation_error)
            }
            Err(restore_error) => Err(format!(
                "{operation_error}; também não foi possível restaurar o estado original do serviço: {restore_error}"
            )
            .into()),
        };
    }
    save_tweak_ledger(path, ledger)
}

#[cfg(windows)]
struct ServiceHandle(windows_sys::Win32::System::Services::SC_HANDLE);

#[cfg(windows)]
impl Drop for ServiceHandle {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::Services::CloseServiceHandle(self.0);
        }
    }
}

#[cfg(windows)]
fn service_api_error(action: &str) -> Box<dyn std::error::Error> {
    let error = std::io::Error::last_os_error();
    format!("{action}: {error}").into()
}

#[cfg(windows)]
fn open_service(name: &str, access: u32) -> AppResult<(ServiceHandle, ServiceHandle)> {
    use windows_sys::Win32::System::Services::{OpenSCManagerW, OpenServiceW, SC_MANAGER_CONNECT};
    let manager = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT) };
    if manager.is_null() {
        return Err(service_api_error(
            "Não foi possível abrir o Gerenciador de Serviços",
        ));
    }
    let manager = ServiceHandle(manager);
    let service_name: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let service = unsafe { OpenServiceW(manager.0, service_name.as_ptr(), access) };
    if service.is_null() {
        return Err(service_api_error(&format!(
            "Não foi possível abrir o serviço {name}"
        )));
    }
    Ok((manager, ServiceHandle(service)))
}

#[cfg(windows)]
fn capture_service(name: &str) -> AppResult<ServiceBackup> {
    use windows_sys::Win32::System::Services::{
        QueryServiceConfigW, QueryServiceStatusEx, QUERY_SERVICE_CONFIGW, SC_STATUS_PROCESS_INFO,
        SERVICE_QUERY_CONFIG, SERVICE_QUERY_STATUS, SERVICE_STATUS_PROCESS,
    };
    let (_manager, service) = open_service(name, SERVICE_QUERY_CONFIG | SERVICE_QUERY_STATUS)?;

    let mut required = 0u32;
    unsafe {
        QueryServiceConfigW(service.0, std::ptr::null_mut(), 0, &mut required);
    }
    if required == 0 {
        return Err(service_api_error(&format!(
            "Não foi possível ler a configuração do serviço {name}"
        )));
    }
    let mut config_buffer = vec![0u64; (required as usize).div_ceil(std::mem::size_of::<u64>())];
    let config = config_buffer.as_mut_ptr().cast::<QUERY_SERVICE_CONFIGW>();
    if unsafe { QueryServiceConfigW(service.0, config, required, &mut required) } == 0 {
        return Err(service_api_error(&format!(
            "Não foi possível ler a configuração do serviço {name}"
        )));
    }

    let mut status = SERVICE_STATUS_PROCESS::default();
    let mut status_bytes = 0u32;
    if unsafe {
        QueryServiceStatusEx(
            service.0,
            SC_STATUS_PROCESS_INFO,
            (&mut status as *mut SERVICE_STATUS_PROCESS).cast(),
            std::mem::size_of::<SERVICE_STATUS_PROCESS>() as u32,
            &mut status_bytes,
        )
    } == 0
    {
        return Err(service_api_error(&format!(
            "Não foi possível ler o estado do serviço {name}"
        )));
    }
    let start_type = unsafe { (*config).dwStartType };
    Ok(ServiceBackup {
        name: name.into(),
        start_type,
        was_running: status.dwCurrentState == windows_sys::Win32::System::Services::SERVICE_RUNNING,
    })
}

#[cfg(windows)]
fn set_service_start_type(name: &str, start_type: u32) -> AppResult<()> {
    use windows_sys::Win32::System::Services::{
        ChangeServiceConfigW, SERVICE_CHANGE_CONFIG, SERVICE_NO_CHANGE,
    };
    let (_manager, service) = open_service(name, SERVICE_CHANGE_CONFIG)?;
    if unsafe {
        ChangeServiceConfigW(
            service.0,
            SERVICE_NO_CHANGE,
            start_type,
            SERVICE_NO_CHANGE,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
        )
    } == 0
    {
        return Err(service_api_error(&format!(
            "Não foi possível alterar a inicialização do serviço {name}"
        )));
    }
    Ok(())
}

#[cfg(windows)]
fn query_service_status(name: &str) -> AppResult<u32> {
    use windows_sys::Win32::System::Services::{
        QueryServiceStatusEx, SC_STATUS_PROCESS_INFO, SERVICE_QUERY_STATUS, SERVICE_STATUS_PROCESS,
    };
    let (_manager, service) = open_service(name, SERVICE_QUERY_STATUS)?;
    let mut status = SERVICE_STATUS_PROCESS::default();
    let mut bytes_needed = 0u32;
    if unsafe {
        QueryServiceStatusEx(
            service.0,
            SC_STATUS_PROCESS_INFO,
            (&mut status as *mut SERVICE_STATUS_PROCESS).cast(),
            std::mem::size_of::<SERVICE_STATUS_PROCESS>() as u32,
            &mut bytes_needed,
        )
    } == 0
    {
        return Err(service_api_error(&format!(
            "Não foi possível ler o estado do serviço {name}"
        )));
    }
    Ok(status.dwCurrentState)
}

#[cfg(windows)]
fn wait_for_service_state(name: &str, target: u32) -> AppResult<()> {
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if query_service_status(name)? == target {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(format!("O serviço {name} não concluiu a transição de estado.").into());
        }
        thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(windows)]
fn stop_service(name: &str) -> AppResult<()> {
    use windows_sys::Win32::System::Services::{
        ControlService, SERVICE_CONTROL_STOP, SERVICE_QUERY_STATUS, SERVICE_STATUS, SERVICE_STOP,
        SERVICE_STOPPED,
    };
    if query_service_status(name)? == SERVICE_STOPPED {
        return Ok(());
    }
    let (_manager, service) = open_service(name, SERVICE_STOP | SERVICE_QUERY_STATUS)?;
    let mut status: SERVICE_STATUS = unsafe { std::mem::zeroed() };
    if unsafe { ControlService(service.0, SERVICE_CONTROL_STOP, &mut status) } == 0 {
        return Err(service_api_error(&format!(
            "Não foi possível parar o serviço {name}"
        )));
    }
    wait_for_service_state(name, SERVICE_STOPPED)
}

#[cfg(windows)]
fn start_service(name: &str) -> AppResult<()> {
    use windows_sys::Win32::System::Services::{
        StartServiceW, SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_START,
    };
    if query_service_status(name)? == SERVICE_RUNNING {
        return Ok(());
    }
    let (_manager, service) = open_service(name, SERVICE_START | SERVICE_QUERY_STATUS)?;
    if unsafe { StartServiceW(service.0, 0, std::ptr::null()) } == 0 {
        return Err(service_api_error(&format!(
            "Não foi possível iniciar o serviço {name}"
        )));
    }
    wait_for_service_state(name, SERVICE_RUNNING)
}

#[cfg(windows)]
fn disable_service(name: &str) -> AppResult<()> {
    use windows_sys::Win32::System::Services::SERVICE_DISABLED;
    stop_service(name)?;
    set_service_start_type(name, SERVICE_DISABLED)
}

#[cfg(not(windows))]
fn capture_service(_name: &str) -> AppResult<ServiceBackup> {
    Err("A configuração de serviços está disponível somente no Windows.".into())
}

#[cfg(not(windows))]
fn disable_service(_name: &str) -> AppResult<()> {
    Err("A configuração de serviços está disponível somente no Windows.".into())
}

fn restore_service(backup: &ServiceBackup) -> AppResult<()> {
    #[cfg(windows)]
    {
        set_service_start_type(&backup.name, backup.start_type)?;
        if backup.was_running {
            start_service(&backup.name)?;
        } else {
            stop_service(&backup.name)?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = backup;
        Err("A configuração de serviços está disponível somente no Windows.".into())
    }
}

fn enable_power_profile(path: &Path, ledger: &mut TweakLedger) -> AppResult<()> {
    let active = run_powercfg(&["/getactivescheme"])?;
    let original_scheme =
        extract_guid(&active).ok_or("Não foi possível detectar o plano de energia ativo.")?;
    let mut backup = PowerBackup {
        original_scheme,
        duplicated_scheme: None,
        hibernation_was_enabled: Path::new(r"C:\hiberfil.sys").exists(),
    };
    ledger.power = Some(backup.clone());
    ledger.enabled.insert("power_profile".into());
    save_tweak_ledger(path, ledger)?;

    let duplicate = run_powercfg(&["-duplicatescheme", ULTIMATE_PERFORMANCE_GUID])?;
    let generated = extract_guid(&duplicate)
        .ok_or("Não foi possível identificar o GUID do plano duplicado.")?;
    backup.duplicated_scheme = Some(generated.clone());
    ledger.power = Some(backup);
    save_tweak_ledger(path, ledger)?;

    run_powercfg(&["/setactive", &generated])?;
    run_powercfg(&[
        "/setacvalueindex",
        "SCHEME_CURRENT",
        USB_SUBGROUP_GUID,
        USB_SELECTIVE_SUSPEND_GUID,
        "0",
    ])?;
    run_powercfg(&[
        "/setdcvalueindex",
        "SCHEME_CURRENT",
        USB_SUBGROUP_GUID,
        USB_SELECTIVE_SUSPEND_GUID,
        "0",
    ])?;
    run_powercfg(&["/setactive", "SCHEME_CURRENT"])?;
    run_powercfg(&["-h", "off"])?;
    save_tweak_ledger(path, ledger)
}

fn restore_power_profile(ledger: &mut TweakLedger) -> AppResult<()> {
    let Some(backup) = ledger.power.clone() else {
        return Ok(());
    };
    run_powercfg(&["/setactive", &backup.original_scheme])?;
    if let Some(duplicated) = backup.duplicated_scheme {
        run_powercfg(&["-delete", &duplicated])?;
    }
    if backup.hibernation_was_enabled {
        run_powercfg(&["-h", "on"])?;
    }
    ledger.power = None;
    Ok(())
}

pub fn audit_health() -> AppResult<Vec<HealthCheck>> {
    #[cfg(windows)]
    {
        let active_plan = run_powercfg(&["/getactivescheme"])?.to_ascii_lowercase();
        let maximum_performance = active_plan.contains("ultimate performance")
            || active_plan.contains("desempenho máximo");
        let game_mode =
            registry_dword_is("Software\\Microsoft\\GameBar", "AutoGameModeEnabled", 1)?;
        let game_dvr = registry_dword_is("System\\GameConfigStore", "GameDVR_Enabled", 0)?
            && registry_dword_is(
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\GameDVR",
                "AppCaptureEnabled",
                0,
            )?;
        let menu_delay = registry_string_is("Control Panel\\Desktop", "MenuShowDelay", "0")?;
        let update_cache_empty = match std::fs::read_dir(update_cache_path()) {
            Ok(entries) => entries.count() == 0,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => true,
            Err(error) => return Err(error.into()),
        };

        return Ok(vec![
            HealthCheck {
                id: "mouse",
                label: "Mouse 1:1 (escala e aceleração)",
                passed: crate::sens::inspect_mouse()?.is_one_to_one,
            },
            HealthCheck {
                id: "power",
                label: "Plano Desempenho Máximo ativo",
                passed: maximum_performance,
            },
            HealthCheck {
                id: "game-mode",
                label: "Modo de Jogo ativo",
                passed: game_mode,
            },
            HealthCheck {
                id: "game-dvr",
                label: "Game DVR desativado",
                passed: game_dvr,
            },
            HealthCheck {
                id: "hibernation",
                label: "Hibernação desativada",
                passed: !Path::new(r"C:\hiberfil.sys").exists(),
            },
            HealthCheck {
                id: "menu-delay",
                label: "Atraso de menu zerado",
                passed: menu_delay,
            },
            HealthCheck {
                id: "update-cache",
                label: "Cache de atualização vazio",
                passed: update_cache_empty,
            },
        ]);
    }
    #[cfg(not(windows))]
    Err("A auditoria de integridade está disponível somente no Windows.".into())
}

#[cfg(windows)]
fn registry_dword_is(path: &str, name: &str, expected: u32) -> AppResult<bool> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let key = match root.open_subkey(path) {
        Ok(key) => key,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.into()),
    };
    match key.get_value::<u32, _>(name) {
        Ok(value) => Ok(value == expected),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

#[cfg(windows)]
fn registry_string_is(path: &str, name: &str, expected: &str) -> AppResult<bool> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let key = match root.open_subkey(path) {
        Ok(key) => key,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.into()),
    };
    match key.get_value::<String, _>(name) {
        Ok(value) => Ok(value == expected),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

pub fn confirm_apply(prompt: &str) -> AppResult<bool> {
    print!("{} [s/N] ", format!("{prompt}").yellow().bold());
    io::stdout().flush()?;
    let mut answer = String::new();
    io::stdin().read_line(&mut answer)?;
    Ok(answer.trim().eq_ignore_ascii_case("s"))
}

#[cfg(windows)]
pub fn is_administrator() -> bool {
    #[link(name = "shell32")]
    extern "system" {
        fn IsUserAnAdmin() -> i32;
    }
    unsafe { IsUserAnAdmin() != 0 }
}

#[cfg(not(windows))]
pub fn is_administrator() -> bool {
    false
}

fn configure_power() -> AppResult<()> {
    let output = run_powercfg(&["-duplicatescheme", ULTIMATE_PERFORMANCE_GUID])?;
    let generated_guid =
        extract_guid(&output).ok_or("Não foi possível identificar o GUID do plano duplicado.")?;

    run_powercfg(&["/setactive", &generated_guid])?;
    run_powercfg(&[
        "/setacvalueindex",
        "SCHEME_CURRENT",
        USB_SUBGROUP_GUID,
        USB_SELECTIVE_SUSPEND_GUID,
        "0",
    ])?;
    run_powercfg(&[
        "/setdcvalueindex",
        "SCHEME_CURRENT",
        USB_SUBGROUP_GUID,
        USB_SELECTIVE_SUSPEND_GUID,
        "0",
    ])?;
    run_powercfg(&["/setactive", "SCHEME_CURRENT"])?;
    run_powercfg(&["-h", "off"])?;
    println!(
        "{}",
        "Plano de energia, USB e hibernação configurados.".green()
    );
    Ok(())
}

fn run_powercfg(arguments: &[&str]) -> AppResult<String> {
    let output = Command::new("powercfg").args(arguments).output()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !output.status.success() {
        return Err(format!(
            "powercfg {} falhou ({}): {} {}",
            arguments.join(" "),
            output.status,
            stdout.trim(),
            stderr.trim()
        )
        .into());
    }
    Ok(format!("{stdout}\n{stderr}"))
}

fn extract_guid(output: &str) -> Option<String> {
    output.split_whitespace().find_map(|word| {
        let candidate =
            word.trim_matches(|character: char| !character.is_ascii_hexdigit() && character != '-');
        let compact: String = candidate
            .chars()
            .filter(|character| *character != '-')
            .collect();
        (compact.len() == 32
            && compact
                .chars()
                .all(|character| character.is_ascii_hexdigit()))
        .then(|| candidate.to_string())
    })
}

#[derive(Clone, Copy)]
enum Hive {
    CurrentUser,
    LocalMachine,
}

enum RegistryValue {
    Dword(u32),
    String(&'static str),
}

fn apply_registry_set(
    label: &str,
    values: &[(Hive, &'static str, &'static str, RegistryValue)],
    apply: bool,
) -> AppResult<()> {
    println!("{}", format!("{label}:").bold());
    for (hive, path, name, value) in values {
        if apply {
            set_registry_value(*hive, path, name, value)?;
            println!("  {} {path}\\{name}", "OK".green());
        } else {
            println!("  {} {path}\\{name}", "Simulação:".yellow());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn set_registry_value(hive: Hive, path: &str, name: &str, value: &RegistryValue) -> AppResult<()> {
    use winreg::{enums::*, RegKey};
    let root = match hive {
        Hive::CurrentUser => RegKey::predef(HKEY_CURRENT_USER),
        Hive::LocalMachine => RegKey::predef(HKEY_LOCAL_MACHINE),
    };
    let (key, _) = root.create_subkey(path)?;
    match value {
        RegistryValue::Dword(number) => key.set_value(name, number)?,
        RegistryValue::String(text) => key.set_value(name, text)?,
    }
    Ok(())
}

#[cfg(not(windows))]
fn set_registry_value(
    _hive: Hive,
    _path: &str,
    _name: &str,
    _value: &RegistryValue,
) -> AppResult<()> {
    Err("As alterações do Registro só estão disponíveis no Windows.".into())
}

fn update_cache_path() -> PathBuf {
    Path::new(r"C:\Windows\SoftwareDistribution\Download").to_path_buf()
}

fn clean_update_cache() -> AppResult<()> {
    let target = update_cache_path();
    if !target.is_dir() {
        return Err(format!("A pasta de cache não existe: {}", target.display()).into());
    }

    let mut failures = 0usize;
    for entry in std::fs::read_dir(&target)? {
        let entry = entry?;
        let path = entry.path();
        let result = if entry.file_type()?.is_dir() {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
        match result {
            Ok(()) => println!("{} {}", "Removido:".green(), path.display()),
            Err(error) => {
                failures += 1;
                eprintln!(
                    "{} {}: {error}",
                    "Ignorado (em uso ou sem acesso):".yellow(),
                    path.display()
                );
            }
        }
    }
    if failures > 0 {
        return Err(format!(
            "{failures} item(ns) do cache não puderam ser removidos; veja as mensagens acima."
        )
        .into());
    }
    println!("{}", "Cache de atualização limpo.".green());
    Ok(())
}

fn print_manual_checklist() {
    println!("\n{}", "Checklist pós-formatação (manual):".bold());
    println!("  [ ] Instalar chipset diretamente da AMD/Intel.");
    println!("  [ ] Instalar driver de vídeo limpo, sem GeForce Experience/overlays.");
    println!("  [ ] Instalar o driver de áudio da placa-mãe.");
    println!("  [ ] Selecionar Preferência por desempenho máximo no painel da GPU.");
    println!("  [ ] Desativar o overlay do Discord.");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_generated_power_scheme_guid() {
        let output =
            "Power Scheme GUID: 12345678-1234-1234-1234-123456789abc  (Ultimate Performance)";
        let guid = extract_guid(output);
        assert_eq!(
            guid.as_deref(),
            Some("12345678-1234-1234-1234-123456789abc")
        );
    }

    #[test]
    fn service_tweaks_only_expose_the_requested_allowlist() {
        let names = service_definitions()
            .into_iter()
            .map(|definition| definition.name)
            .collect::<BTreeSet<_>>();
        assert_eq!(names.len(), 10);
        assert!(names.is_disjoint(&PROTECTED_SERVICES.into_iter().collect()));
        for id in ["BITS", "wuauserv", "XblAuthManager", "XboxNetApiSvc"] {
            assert!(service_definition(id).is_none());
        }
    }

    #[test]
    fn legacy_tweak_ledger_without_service_snapshots_deserializes() {
        let ledger: TweakLedger =
            serde_json::from_str(r#"{"registry":{},"enabled":[],"power":null}"#).unwrap();
        assert!(ledger.services.is_empty());
    }
}
