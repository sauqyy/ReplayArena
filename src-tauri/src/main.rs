// ReplayArena as a desktop app: a Rust server for the price data, accounts, saves and race lobbies,
// and a window that shows the chart from it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod accounts;
mod lobbies;
mod server;
mod tunnel;
mod update;

use std::path::{Path, PathBuf};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

/// Where accounts, save files and settings live.
fn home_dir(app: &tauri::AppHandle) -> PathBuf {
    std::env::var_os("NQ_HOME").map(PathBuf::from).unwrap_or_else(|| app.path().app_data_dir().expect("no app data folder"))
}

fn has_data(dir: &Path) -> bool {
    let found = |prefix: &str| {
        std::fs::read_dir(dir).map(|files| {
            files.flatten().any(|f| {
                let name = f.file_name().to_string_lossy().into_owned();
                name.starts_with(prefix) && name.ends_with(".parquet")
            })
        })
    };
    matches!(found("nq_1m_"), Ok(true)) && matches!(found("nq_1s_"), Ok(true))
}

/// The folder with the Databento parquet files: installed next to the program, remembered, or asked for once.
fn data_dir(app: &tauri::AppHandle, home: &Path) -> Option<PathBuf> {
    let config = home.join("config.json");
    let saved = std::fs::read_to_string(&config)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v["data"].as_str().map(PathBuf::from));
    let beside = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("data")));
    let env = std::env::var_os("NQ_DATA").map(PathBuf::from);
    if let Some(found) = [env, beside, saved].into_iter().flatten().find(|d| has_data(d)) {
        return Some(found);
    }
    loop {
        let picked = app.dialog().file().set_title("Choose your price data folder (nq_1m_*.parquet and nq_1s_*.parquet)").blocking_pick_folder()?;
        let dir = picked.into_path().ok()?;
        if has_data(&dir) {
            let _ = std::fs::write(&config, serde_json::json!({ "data": dir }).to_string());
            return Some(dir);
        }
        app.dialog().message("That folder has no nq_1m_*.parquet and nq_1s_*.parquet files.").kind(MessageDialogKind::Warning).blocking_show();
    }
}

fn start(app: tauri::AppHandle) -> Result<(), String> {
    let home = home_dir(&app);
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let Some(data) = data_dir(&app, &home) else {
        app.exit(0);
        return Ok(());
    };
    let (url, state) = tauri::async_runtime::block_on(server::start(app.clone(), &data, &home))?;
    app.manage(state);
    let page = |name: &str| format!("{url}{name}").parse().map(WebviewUrl::External).map_err(|_| "bad address".to_string());
    // the app loads hidden while the launch animation plays over the bare desktop
    // 1400 x 900, or smaller where the screen is, so that centred it is all on screen
    let (width, height) = app.primary_monitor().ok().flatten().map_or((1400.0, 900.0), |m| {
        let screen = m.size().to_logical::<f64>(m.scale_factor());
        ((screen.width - 40.0).min(1400.0), (screen.height - 80.0).min(900.0))
    });
    let main = WebviewWindowBuilder::new(&app, "main", page("shell.html")?)
        .title("ReplayArena")
        .decorations(false) // shell.html draws its own title bar
        .background_color(tauri::window::Color(10, 12, 17, 255))
        .inner_size(width, height)
        .center()
        .min_inner_size(420.0, 600.0)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = main.set_zoom(server::UI_ZOOM);
    // closing the app's window closes a friend's game too
    let handle = app.clone();
    main.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            handle.exit(0);
        }
    });
    if splash(&app, page("splash.html")?).is_err() {
        let _ = main.show(); // no animation is better than no app
    }
    Ok(())
}

/// The see-through launch window. When it goes away, however that happens, the app is shown.
fn splash(app: &tauri::AppHandle, page: WebviewUrl) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, "splash", page)
        .title("ReplayArena")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .inner_size(1100.0, 720.0)
        .center()
        .build()?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            if let Some(main) = handle.get_webview_window("main") {
                let _ = main.show();
                let _ = main.set_focus();
            }
        }
    });
    // in case the animation page never gets to close itself
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(9));
        let _ = window.close();
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            // off the main thread, so the folder picker can block
            std::thread::spawn(move || {
                if let Err(error) = start(handle.clone()) {
                    handle.dialog().message(error).title("ReplayArena could not start").kind(MessageDialogKind::Error).blocking_show();
                    handle.exit(1);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running ReplayArena")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<server::Shared>() {
                    state.close_tunnel(); // or cloudflared would outlive the app
                }
            }
        });
}
