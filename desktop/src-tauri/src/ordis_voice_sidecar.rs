//! Managed lifecycle for the local `services/ordis-voice` sidecar (spawning with per-session
//! bearer token, health polling, clean shutdown) AND zero-config Windows built-in SAPI TTS
//! WAV synthesis (`ordis_sapi_tts_synthesize`).

use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::Manager;

const DEFAULT_VOICE_PORT: u16 = 8789;
const MAX_SAPI_TEXT_CHARS: usize = 2000;
const STDERR_RING_LIMIT: usize = 40;

static TOKEN_SEQ: AtomicU64 = AtomicU64::new(1);
static HTTP_CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
static SIDECAR_STATE: OnceLock<Mutex<SidecarRuntime>> = OnceLock::new();

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    pub running: bool,
    pub healthy: bool,
    pub url: String,
    pub base_url: String,
    pub port: u16,
    pub pid: Option<u32>,
    pub auth_enabled: bool,
    pub error: Option<String>,
}

struct SidecarRuntime {
    child: Option<Child>,
    port: u16,
    token: Option<String>,
    last_error: Option<String>,
    stderr_tail: VecDeque<String>,
}

impl Default for SidecarRuntime {
    fn default() -> Self {
        Self {
            child: None,
            port: DEFAULT_VOICE_PORT,
            token: None,
            last_error: None,
            stderr_tail: VecDeque::with_capacity(STDERR_RING_LIMIT),
        }
    }
}

fn sidecar_runtime() -> &'static Mutex<SidecarRuntime> {
    SIDECAR_STATE.get_or_init(|| Mutex::new(SidecarRuntime::default()))
}

fn health_client() -> Result<&'static reqwest::blocking::Client, String> {
    if let Some(client) = HTTP_CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(1500))
        .connect_timeout(Duration::from_millis(800))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let _ = HTTP_CLIENT.set(client);
    HTTP_CLIENT
        .get()
        .ok_or_else(|| "voice-sidecar-client-init-failed".into())
}

fn generate_session_token() -> String {
    #[cfg(windows)]
    {
        #[link(name = "bcrypt")]
        extern "system" {
            fn BCryptGenRandom(
                alg: *mut std::ffi::c_void,
                buf: *mut u8,
                len: u32,
                flags: u32,
            ) -> i32;
        }
        let mut bytes = [0u8; 32];
        // BCRYPT_USE_SYSTEM_PREFERRED_RNG = 0x00000002
        let status = unsafe { BCryptGenRandom(std::ptr::null_mut(), bytes.as_mut_ptr(), 32, 0x2) };
        if status >= 0 {
            return bytes.iter().map(|b| format!("{b:02x}")).collect();
        }
    }
    let seed = format!(
        "ordis-voice:{}:{}:{}",
        std::process::id(),
        TOKEN_SEQ.fetch_add(1, Ordering::Relaxed),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    );
    format!("{:x}", Sha256::digest(seed.as_bytes()))
}

fn sidecar_base_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

fn probe_health(port: u16) -> bool {
    let Ok(client) = health_client() else {
        return false;
    };
    let url = format!("{}/health", sidecar_base_url(port));
    client
        .get(&url)
        .send()
        .is_ok_and(|res| res.status().is_success())
}

enum SidecarLaunch {
    Binary(PathBuf),
    PythonModule {
        python: PathBuf,
        service_dir: PathBuf,
    },
}

fn resolve_sidecar_launch(exe: &Path, resource_dir: Option<&Path>) -> Option<SidecarLaunch> {
    // 1. Packaged standalone executable next to app or in Tauri resources
    for candidate in [
        exe.parent().map(|p| p.join("ordis-voice/ordis-voice.exe")),
        resource_dir.map(|p| p.join("ordis-voice/ordis-voice.exe")),
    ]
    .into_iter()
    .flatten()
    {
        if candidate.is_file() {
            return Some(SidecarLaunch::Binary(candidate));
        }
    }

    // 2. Development workspace Python runner for `services/ordis-voice`
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir.join("../..");
    let service_dir = repo_root.join("services/ordis-voice");
    if service_dir.join("src/ordis_voice/server.py").is_file() {
        let python = [
            service_dir.join(".venv/Scripts/python.exe"),
            repo_root.join(".venv/Scripts/python.exe"),
        ]
        .into_iter()
        .find(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("python"));
        return Some(SidecarLaunch::PythonModule {
            python,
            service_dir,
        });
    }

    None
}

fn build_status(rt: &mut SidecarRuntime) -> SidecarStatus {
    let mut running = false;
    let mut pid = None;
    if let Some(child) = rt.child.as_mut() {
        match child.try_wait() {
            Ok(None) => {
                running = true;
                pid = Some(child.id());
            }
            Ok(Some(code)) => {
                rt.last_error = Some(format!("sidecar exited with status {code}"));
                rt.child = None;
            }
            Err(err) => {
                rt.last_error = Some(err.to_string());
                rt.child = None;
            }
        }
    }
    let port = rt.port;
    let url = sidecar_base_url(port);
    let healthy = probe_health(port);
    if !running && healthy {
        // Externally launched local service is already serving on the port.
        running = true;
    }
    SidecarStatus {
        running,
        healthy,
        url: url.clone(),
        base_url: url,
        port,
        pid,
        auth_enabled: rt.token.is_some(),
        error: if healthy { None } else { rt.last_error.clone() },
    }
}

#[tauri::command]
pub fn ordis_voice_sidecar_auth_header() -> Option<String> {
    sidecar_runtime()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .token
        .as_ref()
        .map(|tok| format!("Bearer {tok}"))
}

pub fn shutdown() {
    let child = {
        let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.token = None;
        rt.child.take()
    };
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[tauri::command]
pub async fn ordis_voice_sidecar_status() -> Result<SidecarStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
        Ok(build_status(&mut rt))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_voice_sidecar_start(
    port: Option<u16>,
    app: tauri::AppHandle,
) -> Result<SidecarStatus, String> {
    let bind_port = port.unwrap_or(DEFAULT_VOICE_PORT);
    if bind_port < 1024 {
        return Err(crate::i18n_error::code("ORDIS_VOICE_PORT_INVALID"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        // Return immediately if already running and healthy on the requested port.
        {
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            if rt.port == bind_port {
                let st = build_status(&mut rt);
                if st.running && st.healthy {
                    return Ok(st);
                }
            }
            if let Some(mut prev) = rt.child.take() {
                let _ = prev.kill();
                let _ = prev.wait();
            }
            rt.port = bind_port;
            rt.last_error = None;
            rt.stderr_tail.clear();
        }

        // If an external instance is already healthy on this loopback port, attach without spawning a duplicate.
        if probe_health(bind_port) {
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            return Ok(build_status(&mut rt));
        }

        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let resource_dir = app.path().resource_dir().ok();
        let Some(launch) = resolve_sidecar_launch(&exe, resource_dir.as_deref()) else {
            let err = crate::i18n_error::code("ORDIS_VOICE_SIDECAR_MISSING");
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.last_error = Some(err.clone());
            return Err(err);
        };

        let token = generate_session_token();
        let mut cmd = match launch {
            SidecarLaunch::Binary(bin) => {
                let mut c = Command::new(bin);
                c.args(["serve", "--host", "127.0.0.1", "--port", &bind_port.to_string()]);
                c
            }
            SidecarLaunch::PythonModule {
                python,
                service_dir,
            } => {
                let mut c = Command::new(python);
                c.current_dir(&service_dir)
                    .env("PYTHONPATH", service_dir.join("src"))
                    .args([
                        "-m",
                        "uvicorn",
                        "ordis_voice.server:create_app",
                        "--factory",
                        "--host",
                        "127.0.0.1",
                        "--port",
                        &bind_port.to_string(),
                    ]);
                c
            }
        };

        cmd.env("ORDIS_VOICE_TOKEN", &token)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }

        let mut child = cmd.spawn().map_err(|e| {
            let msg = crate::i18n_error::with_detail("ORDIS_VOICE_SIDECAR_START_FAILED", e);
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.last_error = Some(msg.clone());
            msg
        })?;

        if let Some(stderr) = child.stderr.take() {
            let _ = std::thread::Builder::new()
                .name("ordis-voice-stderr".into())
                .spawn(move || {
                    let mut reader = BufReader::new(stderr);
                    let mut buf = Vec::new();
                    loop {
                        buf.clear();
                        let read = std::io::Read::take(&mut reader, 513).read_until(b'\n', &mut buf);
                        match read {
                            Ok(0) | Err(_) => break,
                            Ok(_) => {
                                let line: String = String::from_utf8_lossy(&buf)
                                    .trim()
                                    .chars()
                                    .take(240)
                                    .collect();
                                if !line.is_empty() {
                                    let mut rt = sidecar_runtime()
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner());
                                    if rt.stderr_tail.len() >= STDERR_RING_LIMIT {
                                        rt.stderr_tail.pop_front();
                                    }
                                    rt.stderr_tail.push_back(line);
                                }
                            }
                        }
                    }
                });
        }

        {
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.child = Some(child);
            rt.token = Some(token);
            rt.port = bind_port;
        }

        // Wait up to 8 seconds for /health to become responsive or process to exit.
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if probe_health(bind_port) {
                break;
            }
            {
                let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
                if let Some(child) = rt.child.as_mut() {
                    if let Ok(Some(exit)) = child.try_wait() {
                        let tail = rt.stderr_tail.back().cloned().unwrap_or_default();
                        rt.last_error = Some(if tail.is_empty() {
                            format!("sidecar exited early ({exit})")
                        } else {
                            format!("sidecar exited early ({exit}): {tail}")
                        });
                        rt.child = None;
                        break;
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(200));
        }

        let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
        Ok(build_status(&mut rt))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_voice_sidecar_stop() -> Result<SidecarStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        shutdown();
        let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.last_error = None;
        Ok(build_status(&mut rt))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Convert frontend playback speed (`0.5..=2.0`, default `1.0`) to SAPI integer rate (`-10..=10`).
pub fn map_rate_to_sapi(rate: f32) -> i32 {
    if !rate.is_finite() {
        return 0;
    }
    let clamped = rate.clamp(0.5, 2.0);
    ((clamped - 1.0) * 8.0).round().clamp(-10.0, 10.0) as i32
}

/// Clean user text for SAPI synthesis: strip control chars, cap length, require non-empty.
pub fn sanitize_sapi_text(raw: &str) -> Result<String, String> {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() && c != '\n' && c != '\t' { ' ' } else { c })
        .take(MAX_SAPI_TEXT_CHARS)
        .collect();
    let trimmed = cleaned.trim().to_string();
    if trimmed.is_empty() {
        return Err(crate::i18n_error::code("ORDIS_SAPI_TEXT_EMPTY"));
    }
    Ok(trimmed)
}

fn contains_cjk(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(
            c as u32,
            0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3000..=0x303F | 0xFF00..=0xFFEF
        )
    })
}

fn parse_wav_sample_rate(wav: &[u8]) -> Option<u32> {
    if wav.len() < 28 || &wav[0..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return None;
    }
    Some(u32::from_le_bytes(wav[24..28].try_into().ok()?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SapiWorkerRequest<'a> {
    text: &'a str,
    rate: i32,
    prefer_zh: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SapiWorkerResponse {
    ok: bool,
    audio_base64: Option<String>,
    error: Option<String>,
}

#[cfg(windows)]
struct PersistentSapiWorker {
    child: Child,
    stdin: Option<std::process::ChildStdin>,
    stdout: BufReader<std::process::ChildStdout>,
}

#[cfg(windows)]
impl Drop for PersistentSapiWorker {
    fn drop(&mut self) {
        let _ = self.stdin.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(windows)]
static SAPI_WORKER: OnceLock<Mutex<Option<PersistentSapiWorker>>> = OnceLock::new();

#[cfg(windows)]
fn sapi_worker_slot() -> &'static Mutex<Option<PersistentSapiWorker>> {
    SAPI_WORKER.get_or_init(|| Mutex::new(None))
}

#[cfg(windows)]
impl PersistentSapiWorker {
    fn spawn() -> Result<Self, String> {
        use std::os::windows::process::CommandExt;

        const WORKER_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$writer = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true
$synth = $null
try {
    Add-Type -AssemblyName System.Speech
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $synth.Volume = 100
    $voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled })
    $zhVoice = ($voices | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1)
    $enVoice = ($voices | Where-Object { $_.VoiceInfo.Culture.Name -like 'en*' } | Select-Object -First 1)
    $zhName = if ($zhVoice) { $zhVoice.VoiceInfo.Name } else { $null }
    $enName = if ($enVoice) { $enVoice.VoiceInfo.Name } else { $null }
    $currentVoice = $null

    while ($null -ne ($line = $reader.ReadLine())) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        try {
            $req = $line | ConvertFrom-Json
            $text = [string]$req.text
            $rate = [int]$req.rate
            if ($rate -lt -10) { $rate = -10 } elseif ($rate -gt 10) { $rate = 10 }
            $synth.Rate = $rate
            $targetVoice = if ([bool]$req.preferZh) { $zhName } else { $enName }
            if ($targetVoice -and $targetVoice -ne $currentVoice) {
                $synth.SelectVoice($targetVoice)
                $currentVoice = $targetVoice
            }
            $ms = New-Object System.IO.MemoryStream
            try {
                $synth.SetOutputToWaveStream($ms)
                $synth.Speak($text)
                $synth.SetOutputToNull()
                $b64 = [Convert]::ToBase64String($ms.ToArray())
            } finally {
                try { $synth.SetOutputToNull() } catch {}
                $ms.Dispose()
            }
            $writer.WriteLine('{"ok":true,"audioBase64":"' + $b64 + '"}')
        } catch {
            $errJson = ((@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress) -replace '[\r\n]+', ' ')
            $writer.WriteLine($errJson)
        }
    }
} catch {
    $errJson = ((@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress) -replace '[\r\n]+', ' ')
    try { $writer.WriteLine($errJson) } catch {}
    exit 1
} finally {
    if ($null -ne $synth) { $synth.Dispose() }
}
"#;

        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            WORKER_SCRIPT,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("spawn failed: {e}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "worker stdin unavailable".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "worker stdout unavailable".to_string())?;

        Ok(Self {
            child,
            stdin: Some(stdin),
            stdout: BufReader::new(stdout),
        })
    }

    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn synthesize(&mut self, text: &str, sapi_rate: i32, prefer_zh: bool) -> Result<Vec<u8>, String> {
        use std::io::Write;

        let payload = serde_json::to_string(&SapiWorkerRequest {
            text,
            rate: sapi_rate,
            prefer_zh,
        })
        .map_err(|e| format!("request serialize failed: {e}"))?;

        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| "worker stdin closed".to_string())?;
        stdin
            .write_all(payload.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("worker stdin write failed: {e}"))?;

        let mut line = String::new();
        let read = self
            .stdout
            .read_line(&mut line)
            .map_err(|e| format!("worker stdout read failed: {e}"))?;
        if read == 0 {
            return Err("worker closed stdout unexpectedly".into());
        }

        let resp: SapiWorkerResponse = serde_json::from_str(line.trim())
            .map_err(|e| format!("worker response parse failed: {e}"))?;
        if !resp.ok {
            let detail = resp
                .error
                .unwrap_or_else(|| "unknown synthesis error".into());
            return Err(detail.chars().take(240).collect());
        }
        let b64 = resp
            .audio_base64
            .ok_or_else(|| "worker response missing audioBase64".to_string())?;
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("worker base64 decode failed: {e}"))
    }
}

pub fn shutdown_sapi_worker() {
    #[cfg(windows)]
    {
        if let Some(lock) = SAPI_WORKER.get() {
            let mut slot = lock.lock().unwrap_or_else(|e| e.into_inner());
            let _ = slot.take();
        }
    }
}

#[cfg(windows)]
fn synthesize_sapi_wav_bytes(text: &str, sapi_rate: i32) -> Result<Vec<u8>, String> {
    let prefer_zh = contains_cjk(text);
    let mut slot = sapi_worker_slot().lock().unwrap_or_else(|e| e.into_inner());
    let mut last_err = String::new();

    for attempt in 0..2 {
        let needs_spawn = match slot.as_mut() {
            Some(worker) => !worker.is_alive(),
            None => true,
        };
        if needs_spawn {
            *slot = None;
            match PersistentSapiWorker::spawn() {
                Ok(worker) => *slot = Some(worker),
                Err(err) => {
                    last_err = err;
                    if attempt == 0 {
                        continue;
                    }
                    break;
                }
            }
        }

        let Some(worker) = slot.as_mut() else {
            last_err = "worker missing".into();
            continue;
        };

        match worker.synthesize(text, sapi_rate, prefer_zh) {
            Ok(wav) => {
                if parse_wav_sample_rate(&wav).is_none() || wav.len() < 44 {
                    return Err(crate::i18n_error::code("ORDIS_SAPI_INVALID_WAV"));
                }
                return Ok(wav);
            }
            Err(err) => {
                last_err = err;
                *slot = None;
            }
        }
    }

    Err(crate::i18n_error::with_detail(
        "ORDIS_SAPI_SYNTH_FAILED",
        if last_err.is_empty() {
            "worker unavailable".to_string()
        } else {
            last_err
        },
    ))
}

#[cfg(not(windows))]
fn synthesize_sapi_wav_bytes(_text: &str, _sapi_rate: i32) -> Result<Vec<u8>, String> {
    Err(crate::i18n_error::code("ORDIS_SAPI_UNSUPPORTED_PLATFORM"))
}

#[tauri::command]
pub async fn ordis_sapi_tts_synthesize(
    text: String,
    rate: Option<f32>,
) -> Result<serde_json::Value, String> {
    let cleaned = sanitize_sapi_text(&text)?;
    let sapi_rate = map_rate_to_sapi(rate.unwrap_or(1.0));
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_sapi_tts_synthesize");
        let wav = synthesize_sapi_wav_bytes(&cleaned, sapi_rate)?;
        let sample_rate = parse_wav_sample_rate(&wav).unwrap_or(22050);
        let audio_base64 = base64::engine::general_purpose::STANDARD.encode(&wav);
        Ok(serde_json::json!({
            "ok": true,
            "mime": "audio/wav",
            "audioBase64": audio_base64,
            "sampleRate": sample_rate,
            "provider": "windows_sapi",
        }))
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_SAPI_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sapi_rate_mapping_and_text_sanitization_are_bounded() {
        assert_eq!(map_rate_to_sapi(1.0), 0);
        assert_eq!(map_rate_to_sapi(0.5), -4);
        assert_eq!(map_rate_to_sapi(2.0), 8);
        assert_eq!(map_rate_to_sapi(f32::NAN), 0);
        assert_eq!(map_rate_to_sapi(99.0), 8);

        assert!(sanitize_sapi_text("   ").is_err());
        assert_eq!(sanitize_sapi_text("Operator\x07 ready").unwrap(), "Operator  ready");
        let long = "a".repeat(MAX_SAPI_TEXT_CHARS + 50);
        assert_eq!(sanitize_sapi_text(&long).unwrap().len(), MAX_SAPI_TEXT_CHARS);
        assert!(contains_cjk("指挥官，虚空裂缝已开启"));
        assert!(!contains_cjk("Operator, Void Fissure detected"));
    }

    #[test]
    fn token_generation_is_unique_and_hex() {
        let a = generate_session_token();
        let b = generate_session_token();
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn wav_header_parser_validates_riff_wave() {
        let mut wav = vec![0u8; 44];
        wav[0..4].copy_from_slice(b"RIFF");
        wav[8..12].copy_from_slice(b"WAVE");
        wav[24..28].copy_from_slice(&22050u32.to_le_bytes());
        assert_eq!(parse_wav_sample_rate(&wav), Some(22050));
        assert_eq!(parse_wav_sample_rate(b"not-a-wav"), None);
    }

    #[test]
    fn sapi_worker_protocol_round_trips_json_lines() {
        let req = serde_json::to_string(&SapiWorkerRequest {
            text: "Operator,\nready",
            rate: 2,
            prefer_zh: false,
        })
        .unwrap();
        assert!(!req.contains('\n'));
        assert!(req.contains("\"preferZh\":false"));

        let ok_resp: SapiWorkerResponse =
            serde_json::from_str(r#"{"ok":true,"audioBase64":"UklGRg=="}"#).unwrap();
        assert!(ok_resp.ok);
        assert_eq!(ok_resp.audio_base64.as_deref(), Some("UklGRg=="));
        assert!(ok_resp.error.is_none());

        let err_resp: SapiWorkerResponse =
            serde_json::from_str(r#"{"ok":false,"error":"voice unavailable"}"#).unwrap();
        assert!(!err_resp.ok);
        assert_eq!(err_resp.error.as_deref(), Some("voice unavailable"));
    }

    #[cfg(windows)]
    #[test]
    fn persistent_sapi_worker_synthesizes_two_sentences_and_shuts_down() {
        shutdown_sapi_worker();

        let cold_start = Instant::now();
        let wav1 = synthesize_sapi_wav_bytes("Operator, persistent voice online.", 0)
            .expect("first SAPI synthesis should succeed");
        let cold_ms = cold_start.elapsed().as_millis();

        let warm_start = Instant::now();
        let wav2 = synthesize_sapi_wav_bytes("指挥官，语音系统保持常驻就绪。", 0)
            .expect("second SAPI synthesis should succeed");
        let warm_ms = warm_start.elapsed().as_millis();

        eprintln!(
            "SAPI persistent worker latency: cold={cold_ms}ms (len={}), warm={warm_ms}ms (len={})",
            wav1.len(),
            wav2.len()
        );

        assert!(wav1.len() >= 44);
        assert!(wav2.len() >= 44);
        assert_eq!(&wav1[0..4], b"RIFF");
        assert_eq!(&wav1[8..12], b"WAVE");
        assert_eq!(&wav2[0..4], b"RIFF");
        assert_eq!(&wav2[8..12], b"WAVE");
        assert!(parse_wav_sample_rate(&wav1).is_some_and(|sr| sr >= 8000));
        assert!(parse_wav_sample_rate(&wav2).is_some_and(|sr| sr >= 8000));

        shutdown_sapi_worker();
    }
}
