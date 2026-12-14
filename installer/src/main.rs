// ReplayArena Setup: an animated window around the packaged (NSIS) installer, which it runs silently.
// The installer, price data included, is appended to this program by pack.py.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;
use std::process::Command;

use tauri::{AppHandle, Manager};

/// Copies the appended installer out of this program. The last 16 bytes are its length and a mark.
fn unpack(to: &Path) -> io::Result<()> {
    let mut own = File::open(std::env::current_exe()?)?;
    let mut tail = [0; 16];
    own.seek(SeekFrom::End(-16))?;
    own.read_exact(&mut tail)?;
    if &tail[8..] != b"NQPAYLD1" {
        return Err(io::Error::other("this setup file has no app inside it"));
    }
    let length = u64::from_le_bytes(tail[..8].try_into().expect("8 bytes"));
    own.seek(SeekFrom::End(-16 - length as i64))?;
    io::copy(&mut own.take(length), &mut File::create(to)?)?;
    Ok(())
}

#[tauri::command]
async fn install(app: AppHandle, desktop: bool) -> Result<(), String> {
    let shortcut = app.path().desktop_dir().map_err(|e| e.to_string())?.join("ReplayArena.lnk");
    let had_shortcut = shortcut.exists();
    tauri::async_runtime::spawn_blocking(move || {
        let file = std::env::temp_dir().join(format!("nq-replay-{}.exe", std::process::id()));
        unpack(&file).map_err(|e| format!("Could not unpack the app: {e}"))?;
        let status = Command::new(&file).arg("/S").status();
        let _ = std::fs::remove_file(&file);
        match status {
            Ok(s) if s.success() => {
                if !desktop && !had_shortcut {
                    let _ = std::fs::remove_file(&shortcut);
                }
                Ok(())
            }
            Ok(s) => Err(format!("The install stopped ({s}). Close ReplayArena if it is open, then try again.")),
            Err(e) => Err(format!("Could not start the install: {e}")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn launch(app: AppHandle) -> Result<(), String> {
    let program = app.path().local_data_dir().map_err(|e| e.to_string())?.join("ReplayArena").join("ReplayArena.exe");
    Command::new(program).spawn().map_err(|e| format!("Could not open ReplayArena: {e}. Find it in the Start menu."))?;
    app.exit(0);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![install, launch])
        .run(tauri::generate_context!())
        .expect("error while running setup");
}
