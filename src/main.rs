mod crosshair;
mod export;
mod optimize;
mod res;
mod sens;

use std::error::Error;
use std::path::PathBuf;

use clap::{Args, Parser, Subcommand};
use colored::Colorize;

type AppResult<T> = Result<T, Box<dyn Error>>;

#[derive(Parser)]
#[command(
    name = "cs2_optimizer",
    version,
    about = "Calculadoras de CS2 e ajustes seguros para Windows"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Filtra resoluções pares e com proporções suportadas.
    Res(ResArgs),
    /// Gera comandos de mira centralizada.
    Crosshair(CrosshairArgs),
    /// Calcula eDPI e audita as configurações do mouse.
    Sens(SensArgs),
    /// Aplica ajustes opcionais do Windows; sem --apply, apenas simula.
    Optimize(OptimizeArgs),
    /// Gera Cfg.cfg e opcionalmente salva/carrega um perfil JSON.
    Export(ExportArgs),
    /// Exibe as calculadoras e a configuração completa sem alterar o Windows.
    All(AllArgs),
}

#[derive(Args, Clone)]
struct ApplyArgs {
    /// Confirma a execução após uma pergunta explícita no terminal.
    #[arg(long, conflicts_with = "dry_run")]
    apply: bool,
    /// Apenas simula as alterações (padrão quando --apply não é informado).
    #[arg(long, conflicts_with = "apply")]
    dry_run: bool,
}

#[derive(Args)]
struct ResArgs {
    #[arg(long, default_value_t = 1920)]
    native_width: u32,
    #[arg(long, default_value_t = 1080)]
    native_height: u32,
    #[arg(long, default_value_t = 144)]
    refresh_rate: u32,
}

#[derive(Args)]
struct CrosshairArgs {
    #[arg(long, default_value_t = 2)]
    thickness: u32,
    #[arg(long, default_value_t = 2)]
    sniper_width: u32,
    #[arg(long, default_value_t = 2.3)]
    gamma: f64,
    /// Usa contorno completo e simétrico; por padrão, não há contorno.
    #[arg(long)]
    outline: bool,
    /// Prefixa cada comando com // para preservar a mira atual do jogo.
    #[arg(long)]
    comment_crosshair: bool,
}

#[derive(Args)]
struct SensArgs {
    #[arg(long, default_value_t = 1600)]
    dpi: u32,
    #[arg(long, default_value_t = 0.5)]
    sensitivity: f64,
    #[arg(long)]
    target_edpi: Option<f64>,
    /// Audita e prepara a escala/aceleração do ponteiro para 1:1.
    #[arg(long)]
    fix_mouse: bool,
    #[command(flatten)]
    apply: ApplyArgs,
}

#[derive(Args)]
struct OptimizeArgs {
    /// Executa todas as categorias seguras (não inclui limpeza de cache).
    #[arg(long)]
    all_safe: bool,
    #[arg(long)]
    energy: bool,
    #[arg(long)]
    games: bool,
    #[arg(long)]
    audio_keyboard: bool,
    #[arg(long)]
    interface_telemetry: bool,
    /// Limpa apenas os itens dentro de SoftwareDistribution\\Download.
    #[arg(long)]
    clean_update_cache: bool,
    #[command(flatten)]
    apply: ApplyArgs,
}

#[derive(Args)]
struct ExportArgs {
    #[arg(long, default_value = "Cfg.cfg")]
    output: PathBuf,
    #[arg(long, default_value_t = 1600)]
    dpi: u32,
    #[arg(long, default_value_t = 0.5)]
    sensitivity: f64,
    #[arg(long, default_value_t = 2.3)]
    gamma: f64,
    #[arg(long, default_value_t = 2)]
    thickness: u32,
    #[arg(long, default_value_t = 2)]
    sniper_width: u32,
    #[arg(long)]
    outline: bool,
    #[arg(long)]
    comment_crosshair: bool,
    /// Carrega valores de um perfil JSON antes de gerar o cfg.
    #[arg(long)]
    load_profile: Option<PathBuf>,
    /// Salva os valores efetivamente usados em um perfil JSON.
    #[arg(long)]
    save_profile: Option<PathBuf>,
}

#[derive(Args)]
struct AllArgs {
    #[arg(long, default_value_t = 1920)]
    native_width: u32,
    #[arg(long, default_value_t = 1080)]
    native_height: u32,
    #[arg(long, default_value_t = 144)]
    refresh_rate: u32,
    #[arg(long, default_value_t = 1600)]
    dpi: u32,
    #[arg(long, default_value_t = 0.5)]
    sensitivity: f64,
    #[arg(long, default_value_t = 2.3)]
    gamma: f64,
    #[arg(long)]
    comment_crosshair: bool,
}

fn main() {
    if let Err(error) = run() {
        eprintln!("{} {error}", "Erro:".red().bold());
        std::process::exit(1);
    }
}

fn run() -> AppResult<()> {
    match Cli::parse().command {
        Commands::Res(args) => run_res(args),
        Commands::Crosshair(args) => run_crosshair(args),
        Commands::Sens(args) => run_sens(args),
        Commands::Optimize(args) => optimize::run(args),
        Commands::Export(args) => run_export(args),
        Commands::All(args) => run_all(args),
    }
}

fn run_res(args: ResArgs) -> AppResult<()> {
    if args.refresh_rate == 0 {
        return Err("A taxa de atualização deve ser maior que zero.".into());
    }
    let candidates = res::recommend(args.native_width, args.native_height)?;
    println!(
        "{} {}x{} @ {} Hz",
        "Monitor nativo:".bold(),
        args.native_width,
        args.native_height,
        args.refresh_rate
    );
    for candidate in &candidates {
        println!(
            "{}x{} ({}, modelo +{}%, FOV horizontal -{}°){}",
            candidate.width,
            candidate.height,
            candidate.aspect_label,
            candidate.enemy_stretch_percent,
            candidate.horizontal_fov_loss,
            if candidate.native_height {
                " — altura nativa"
            } else {
                ""
            }
        );
    }
    if candidates.is_empty() {
        println!(
            "{}",
            "Nenhuma resolução atende aos filtros para essa altura nativa.".yellow()
        );
    }
    println!(
        "\n{}",
        format!(
            "Para manter a altura nativa, crie a resolução desejada no painel NVIDIA/AMD e selecione a taxa exata de {} Hz do monitor.",
            args.refresh_rate
        )
        .yellow()
    );
    Ok(())
}

fn run_crosshair(args: CrosshairArgs) -> AppResult<()> {
    let config = crosshair::CrosshairConfig {
        thickness: args.thickness,
        sniper_width: args.sniper_width,
        gamma: args.gamma,
        outline: args.outline,
        commented: args.comment_crosshair,
    };
    print!("{}", crosshair::generate(&config)?);
    Ok(())
}

fn run_sens(args: SensArgs) -> AppResult<()> {
    let sensitivity = args
        .target_edpi
        .map(|target| sens::sensitivity_for_edpi(target, args.dpi))
        .transpose()?
        .unwrap_or(args.sensitivity);
    let edpi = sens::calculate_edpi(args.dpi, sensitivity)?;
    println!(
        "DPI: {} | sensitivity: {:.4} | eDPI: {:.1}",
        args.dpi, sensitivity, edpi
    );
    println!("Referência competitiva: mediana 800 eDPI; faixa 700–960 eDPI.");
    println!("m_yaw \"0.022\" e m_pitch \"0.022\" permanecem inalterados.");

    if args.fix_mouse {
        if args.apply.apply {
            if !optimize::confirm_apply("Aplicar os valores 1:1 em HKCU\\Control Panel\\Mouse?")? {
                println!("{}", "Operação cancelada.".yellow());
                return Ok(());
            }
            sens::fix_mouse()?;
        } else {
            println!(
                "{}",
                "Simulação: definir MouseSensitivity=10, MouseSpeed=0 e MouseThreshold1/2=0."
                    .yellow()
            );
        }
        sens::audit_mouse()?;
    } else {
        sens::audit_mouse()?;
    }
    Ok(())
}

fn run_export(args: ExportArgs) -> AppResult<()> {
    let mut profile = export::Profile {
        dpi: args.dpi,
        sensitivity: args.sensitivity,
        gamma: args.gamma,
        thickness: args.thickness,
        sniper_width: args.sniper_width,
        outline: args.outline,
        comment_crosshair: args.comment_crosshair,
    };
    if let Some(path) = args.load_profile.as_deref() {
        profile = export::load_profile(path)?;
        println!("Perfil carregado: {}", path.display());
    }
    let cfg = export::generate_cfg(&profile)?;
    std::fs::write(&args.output, cfg)?;
    println!("{} {}", "Cfg gerado:".green().bold(), args.output.display());
    if let Some(path) = args.save_profile.as_deref() {
        export::save_profile(path, &profile)?;
        println!("Perfil salvo: {}", path.display());
    }
    Ok(())
}

fn run_all(args: AllArgs) -> AppResult<()> {
    println!("{}", "=== Resoluções ===".bold());
    run_res(ResArgs {
        native_width: args.native_width,
        native_height: args.native_height,
        refresh_rate: args.refresh_rate,
    })?;
    println!("\n{}", "=== Sensibilidade ===".bold());
    println!(
        "DPI: {} | sensitivity: {:.4} | eDPI: {:.1}",
        args.dpi,
        args.sensitivity,
        sens::calculate_edpi(args.dpi, args.sensitivity)?
    );
    println!("\n{}", "=== Crosshair ===".bold());
    print!(
        "{}",
        crosshair::generate(&crosshair::CrosshairConfig {
            thickness: 2,
            sniper_width: 2,
            gamma: args.gamma,
            outline: false,
            commented: args.comment_crosshair,
        })?
    );
    println!("\n{}", "=== Cfg.cfg ===".bold());
    let profile = export::Profile {
        dpi: args.dpi,
        sensitivity: args.sensitivity,
        gamma: args.gamma,
        comment_crosshair: args.comment_crosshair,
        ..export::Profile::default()
    };
    print!("{}", export::generate_cfg(&profile)?);
    Ok(())
}
