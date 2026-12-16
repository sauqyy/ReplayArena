// A temporary public address that leads to this computer, so friends outside the network can join.
// Cloudflare first (cloudflared.exe, installed beside the app). Its free addresses sometimes never get
// published, so when the address does not exist we use Pinggy instead, over Windows' own ssh. A free
// Pinggy link lasts 60 minutes; asking again after that opens a new one.
use std::io::{BufRead, BufReader, Read};
use std::net::ToSocketAddrs;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, Sender};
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
    cloudflare(port).or_else(|_| pinggy(port))
}

fn forward(from: Option<impl Read + Send + 'static>, to: Sender<String>) {
    // keeps reading for as long as the tunnel lives, or the program would stall on a full pipe
    if let Some(from) = from {
        std::thread::spawn(move || {
            for line in BufReader::new(from).lines().map_while(Result::ok) {
                let _ = to.send(line);
            }
        });
    }
}

/// Starts a tunnel program and hands back the lines it prints.
fn run(mut command: Command) -> Result<(Child, Receiver<String>), String> {
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // no console window
    let mut child = command.spawn().map_err(|e| format!("Could not start the online link: {e}"))?;

    #[cfg(windows)]
    tie_to_app(&child);

    let (send, lines) = mpsc::channel();
    forward(child.stdout.take(), send.clone());
    forward(child.stderr.take(), send);
    Ok((child, lines))
}

fn stop(mut child: Child) -> String {
    let _ = child.kill();
    let _ = child.wait();
    "Could not get an online address. Check your internet connection and try again.".into()
}

/// The first address `find` picks out of the lines, once a line also satisfies `ready`.
fn address(lines: &Receiver<String>, seconds: u64, find: fn(&str) -> Option<String>, ready: fn(&str) -> bool) -> Option<String> {
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut url = None;
    while let Ok(line) = lines.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        url = url.or_else(|| find(&line));
        if ready(&line) && url.is_some() {
            return url;
        }
    }
    None
}

/// Whether the address exists yet. Asked only after a pause: asking too early can make the
/// computer remember "no such address".
fn published(url: &str) -> bool {
    let host = url.trim_start_matches("https://");
    [10, 5].into_iter().any(|pause| {
        std::thread::sleep(Duration::from_secs(pause));
        (host, 443).to_socket_addrs().is_ok_and(|mut found| found.next().is_some())
    })
}

fn cloudflare(port: u16) -> Result<(Child, String), String> {
    let program = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("cloudflared.exe");
    let mut command = Command::new(program);
    command.args(["tunnel", "--no-autoupdate", "--url", &format!("http://127.0.0.1:{port}")]);
    let (child, lines) = run(command)?;
    let url = address(
        &lines,
        30,
        |line| {
            line.split_whitespace()
                .find(|w| w.starts_with("https://") && w.ends_with(".trycloudflare.com") && *w != "https://api.trycloudflare.com")
                .map(str::to_owned)
        },
        |line| line.contains("Registered tunnel connection"),
    );
    match url {
        Some(url) if published(&url) => Ok((child, url)),
        _ => Err(stop(child)),
    }
}

fn pinggy(port: u16) -> Result<(Child, String), String> {
    let openssh = std::env::var_os("SystemRoot").map(|root| std::path::Path::new(&root).join("System32").join("OpenSSH"));
    let tool = |name: &str| openssh.as_ref().map(|dir| dir.join(format!("{name}.exe"))).filter(|path| path.exists()).unwrap_or_else(|| name.into());
    // Pinggy wants a key, any key: the app makes one of its own, so nothing of the person's is sent
    let key = std::env::temp_dir().join("replayarena-link-key");
    if !key.exists() {
        let mut keygen = Command::new(tool("ssh-keygen"));
        keygen.args(["-q", "-t", "ed25519", "-N", "", "-C", "replayarena", "-f"]).arg(&key).stdin(Stdio::null());
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut keygen, 0x0800_0000);
        keygen.status().map_err(|e| format!("Could not start the online link: {e}"))?;
    }
    let known = std::env::temp_dir().join("replayarena-pinggy-hosts");
    let mut command = Command::new(tool("ssh"));
    command
        // none of the person's own ssh settings or keys, and never a password prompt
        .args(["-F", "NUL", "-T", "-p", "443"])
        .args(["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new"])
        .arg("-o")
        .arg(format!("UserKnownHostsFile=\"{}\"", known.display()))
        .args(["-o", "IdentitiesOnly=yes"])
        .arg("-i")
        .arg(&key)
        .args(["-o", "ServerAliveInterval=30", "-o", "ExitOnForwardFailure=yes"])
        .args([&format!("-R0:127.0.0.1:{port}"), "replayarena@free.pinggy.io"]);
    let (child, lines) = run(command)?;
    let url = address(
        &lines,
        30,
        |line| line.split_whitespace().find(|w| w.starts_with("https://") && w.ends_with(".pinggy-free.link")).map(str::to_owned),
        |_| true,
    );
    match url {
        Some(url) => Ok((child, url)),
        None => Err(stop(child)),
    }
}
