// A Cloudflare quick tunnel: a temporary public address that leads to this computer, so friends
// outside the network can join. Uses cloudflared.exe, installed beside the app.
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// Windows closes a job's processes when its owner goes away, even after a crash or "End task",
/// so the public address can never outlive the app.
#[cfg(windows)]
fn tie_to_app(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    static JOB: std::sync::OnceLock<Option<win32job::Job>> = std::sync::OnceLock::new();
    let job = JOB.get_or_init(|| {
        let mut limits = win32job::ExtendedLimitInfo::new();
        limits.limit_kill_on_job_close();
        win32job::Job::create_with_limit_info(&limits).ok()
    });
    if let Some(job) = job {
        let _ = job.assign_process(child.as_raw_handle() as _);
    }
}

pub fn open(port: u16) -> Result<(Child, String), String> {
    let program = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("cloudflared.exe");
    let mut command = Command::new(program);
    command
        .args(["tunnel", "--no-autoupdate", "--url", &format!("http://127.0.0.1:{port}")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // no console window
    let mut child = command.spawn().map_err(|e| format!("Could not start cloudflared: {e}"))?;

    #[cfg(windows)]
    tie_to_app(&child);

    let log = child.stderr.take().expect("piped");
    let (send, lines) = mpsc::channel();
    // keeps reading for as long as the tunnel lives, or cloudflared would stall on a full pipe
    std::thread::spawn(move || {
        for line in BufReader::new(log).lines().map_while(Result::ok) {
            let _ = send.send(line);
        }
    });

    let deadline = Instant::now() + Duration::from_secs(45);
    let mut url = None;
    while let Ok(line) = lines.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        if url.is_none() {
            url = line
                .split_whitespace()
                .find(|w| w.starts_with("https://") && w.ends_with(".trycloudflare.com") && *w != "https://api.trycloudflare.com")
                .map(str::to_owned);
        }
        if line.contains("Registered tunnel connection") {
            if let Some(url) = url.take() {
                return Ok((child, url));
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    Err("Could not get an online address. Check your internet connection and try again.".into())
}
