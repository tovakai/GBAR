#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Native shell. File access is confined to the project folder the user opened
//! and the application's own folder for templates and pieces;
//! all game logic lives in the shared TypeScript core.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct Root(Mutex<Option<PathBuf>>);

/// Folder of the user's templates and pieces.
struct Library(PathBuf);

/// Joins a project-relative path, refusing anything that could leave the root.
fn confine(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let rel = Path::new(relative);
    if !rel.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(format!("Path escapes the project: {relative}"));
    }
    let full = root.join(rel);
    // A symbolic link inside the project must not lead outside either.
    let mut probe = full.as_path();
    while !probe.exists() {
        match probe.parent() {
            Some(p) => probe = p,
            None => break,
        }
    }
    let real = probe.canonicalize().map_err(|e| e.to_string())?;
    if !real.starts_with(root) {
        return Err(format!("Path escapes the project: {relative}"));
    }
    Ok(full)
}

fn resolve(state: &State<Root>, library: Option<&Library>, relative: &str) -> Result<PathBuf, String> {
    if let Some(Library(dir)) = library {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        return confine(&dir.canonicalize().map_err(|e| e.to_string())?, relative);
    }
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    confine(guard.as_deref().ok_or("No project is open")?, relative)
}

fn percent_decode(s: &str) -> Result<String, String> {
    let mut out = Vec::with_capacity(s.len());
    let mut bytes = s.bytes();
    while let Some(b) = bytes.next() {
        if b != b'%' {
            out.push(b);
            continue;
        }
        let hex = [bytes.next(), bytes.next()];
        let digit = |b: Option<u8>| b.and_then(|b| (b as char).to_digit(16)).ok_or("Bad path encoding");
        out.push((digit(hex[0])? * 16 + digit(hex[1])?) as u8);
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

/// Project folder given on the command line, and whether to run the self-test.
#[tauri::command]
fn startup() -> (Option<String>, bool) {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let project = args.iter().find(|a| !a.starts_with("--")).cloned();
    (project, args.iter().any(|a| a == "--smoke-test"))
}

/// Ends `--smoke-test`: reports the outcome and exits with a matching status.
#[tauri::command]
fn smoke_done(ok: bool, message: String, app: tauri::AppHandle) {
    println!("smoke test {}: {message}", if ok { "passed" } else { "FAILED" });
    app.exit(if ok { 0 } else { 1 });
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    let path = app.dialog().file().blocking_pick_folder()?.into_path().ok()?;
    Some(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_root(path: String, state: State<Root>) -> Result<(), String> {
    let root = Path::new(&path).canonicalize().map_err(|e| format!("{path}: {e}"))?;
    if !root.is_dir() {
        return Err(format!("{path} is not a folder"));
    }
    *state.0.lock().map_err(|e| e.to_string())? = Some(root);
    Ok(())
}

#[tauri::command]
fn list_dir(path: String, library: bool, state: State<Root>, own: State<Library>) -> Result<Vec<String>, String> {
    let dir = resolve(&state, library.then(|| own.inner()), &path)?;
    if !dir.exists() {
        return Ok(vec![]);
    }
    let entries = fs::read_dir(dir).map_err(|e| format!("{path}: {e}"))?;
    Ok(entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect())
}

#[tauri::command]
fn read_file(path: String, library: bool, state: State<Root>, own: State<Library>) -> Result<Response, String> {
    fs::read(resolve(&state, library.then(|| own.inner()), &path)?).map(Response::new).map_err(|e| format!("{path}: {e}"))
}

/// Raw body = file contents, `path` header = percent-encoded relative path,
/// `library` header = 1 for a file of the library.
#[tauri::command]
fn write_file(request: Request, state: State<Root>, own: State<Library>) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("write_file expects a binary body".into());
    };
    let header = request.headers().get("path").and_then(|h| h.to_str().ok()).ok_or("Missing path")?;
    let path = percent_decode(header)?;
    let library = request.headers().get("library").is_some_and(|h| h == "1");
    let file = resolve(&state, library.then(|| own.inner()), &path)?;
    let fail = |e: std::io::Error| format!("{path}: {e}");
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(fail)?;
    }
    // Write beside the target, then rename: a crash never truncates a project file.
    let mut name = file.file_name().ok_or("Missing file name")?.to_os_string();
    name.push(".tmp");
    let tmp = file.with_file_name(name);
    fs::write(&tmp, data).map_err(fail)?;
    fs::rename(&tmp, &file).map_err(fail)
}

#[tauri::command]
fn remove_file(path: String, library: bool, state: State<Root>, own: State<Library>) -> Result<(), String> {
    match fs::remove_file(resolve(&state, library.then(|| own.inner()), &path)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("{path}: {e}")),
        _ => Ok(()),
    }
}

#[tauri::command]
fn launch_mgba(state: State<Root>) -> Result<(), String> {
    let rom = resolve(&state, None, "build/game.gba")?;
    let program = std::env::var("MGBA").unwrap_or_else(|_| "mgba-qt".into());
    let mut child = Command::new(&program)
        .arg(rom)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not start {program}: {e}. Install it with: sudo pacman -S mgba-qt"))?;
    std::thread::spawn(move || child.wait()); // reap the process when it closes
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Root::default())
        .setup(|app| {
            app.manage(Library(app.path().app_data_dir()?.join("library")));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![startup, smoke_done, pick_folder, open_root, list_dir, read_file, write_file, remove_file, launch_mgba])
        .run(tauri::generate_context!())
        .expect("failed to start Reverie Engine");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_project() {
        let root = std::env::temp_dir().canonicalize().unwrap().join(format!("reverie-test-{}", std::process::id()));
        fs::create_dir_all(root.join("scenes")).unwrap();
        std::os::unix::fs::symlink("/etc", root.join("link")).unwrap();
        assert!(confine(&root, "scenes/new/a.json").is_ok());
        assert!(confine(&root, ".").is_ok());
        for bad in ["../x", "/etc/passwd", "scenes/../../x", "link/passwd"] {
            assert!(confine(&root, bad).is_err(), "{bad}");
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn decodes_paths() {
        assert_eq!(percent_decode("a%2F%C3%A5.png").unwrap(), "a/å.png");
        assert!(percent_decode("%4").is_err());
    }
}
