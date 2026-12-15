# Melancholy Boost

Melancholy Boost is an open-source Windows desktop application created by **Souza**. It brings together gaming tools, system diagnostics, and reversible Windows tweaks. The desktop interface is built with Tauri v2, and system operations and calculations are implemented in Rust.

## Download & Installation

Download the latest signed Windows installer from [GitHub Releases](https://github.com/SouzaaSZ/Melancholy-Boost/releases/latest).

See [DONATE.md](DONATE.md) for the project's donation keys and support details.

Run the NSIS installer and choose whether to install for the current user or for all users. It creates Start Menu and Desktop shortcuts. Windows asks for Administrator permission because supported system tweaks require elevated access.

To check for a newer release from inside the app, select **Check for updates** in the sidebar. Available updates are signature-verified before installation.

## Features

- Overview of CPU, GPU, memory, and storage usage. CPU usage is sampled twice; GPU usage uses native Windows counters with `nvidia-smi` as a fallback. If neither source provides a metric, the app displays `N/D`.
- Windows tweaks with local snapshots and rollback support.
- TCP latency diagnostics using ten samples per destination and at least eight successful responses. No files are downloaded or uploaded; close games, downloads, and browsers before measuring.
- DNS latency measurements and per-adapter DNS configuration.
- CS2 sensitivity, resolution/FPS, and crosshair tools.
- Windows cleanup and maintenance actions with confirmation.
- Portuguese, English, Russian, and Chinese UI; dark, light, and system themes.
- A support panel with copy-to-clipboard donation addresses.

The app does not disable UAC, Windows Defender, Windows Update, or Xbox services. DNS settings are per connection, so Wi-Fi and Ethernet can have different configurations.

## Build from source

Requirements: Windows 10 or 11 (64-bit), Rust stable, Node.js, npm, Tauri CLI v2, and WebView2 Runtime.

From the repository root:

```powershell
npm ci
cargo check --manifest-path .\src-tauri\Cargo.toml
cargo test --manifest-path .\src-tauri\Cargo.toml
cargo tauri build
```

The release executable is generated under `src-tauri\target\release\`; the NSIS installer is in `src-tauri\target\release\bundle\nsis\`.

## Publishing a release

Update the version in `src-tauri/tauri.conf.json`, then push a matching semantic-version tag such as `v1.0.1`. The GitHub Actions release workflow builds the signed NSIS installer and publishes the updater manifest. Configure the repository Actions secret `TAURI_SIGNING_PRIVATE_KEY` with the private key produced by `cargo tauri signer generate`; keep the private key out of source control.

## Project structure

- `src-tauri/src/main.rs`: Tauri commands, telemetry, network diagnostics, and Windows integration.
- `src-tauri/`: Tauri configuration, installer settings, and app manifest.
- `src/`: shared Rust modules for resolution, sensitivity, crosshair, export, and optimization.
- `ui/src/`: HTML, CSS, and JavaScript interface.

The latency test measures TCP connection time, not ICMP ping or download/upload speed. DNS changes apply only to the selected connection; Wi-Fi and Ethernet settings are independent.

Contributions are welcome through issues and pull requests. The project license has not yet been selected; until a `LICENSE` file is added, do not assume permission to redistribute or modify the code.
