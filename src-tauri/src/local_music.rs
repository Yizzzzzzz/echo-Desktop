use axum::{
    body::Body,
    http::{header, HeaderMap, Method, StatusCode},
    response::Response,
};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncSeekExt},
    sync::Mutex,
};
use tokio_util::io::ReaderStream;

pub type LocalAudioAllowlist = Mutex<HashSet<PathBuf>>;

const MAX_SCAN_DEPTH: usize = 16;
const MAX_SCAN_FILES: usize = 10_000;
const METADATA_READ_CAP: usize = 512 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedLocalAudio {
    pub path: String,
    pub file_name: String,
    pub file_size: u64,
    pub extension: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_sec: Option<u64>,
    pub lyrics: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalScanResult {
    pub items: Vec<ScannedLocalAudio>,
    pub skipped: usize,
    pub errors: Vec<String>,
}

pub fn is_supported_audio_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp3" | "flac" | "m4a" | "aac" | "ogg" | "wav" | "opus" | "webm"
    )
}

fn ordinary_meta(path: &Path) -> Result<std::fs::Metadata, String> {
    let meta = path
        .symlink_metadata()
        .map_err(|e| format!("无法读取路径信息：{e}"))?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("安全策略禁止访问符号链接或重解析点".into());
        }
    }
    if meta.is_symlink() {
        return Err("安全策略禁止访问符号链接".into());
    }
    Ok(meta)
}

pub fn validated_audio_path(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("本地音频必须为绝对路径".into());
    }
    let meta = ordinary_meta(path)?;
    if !meta.is_file() {
        return Err("目标路径不是普通音频文件".into());
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .ok_or("音频文件缺少扩展名")?;
    if !is_supported_audio_ext(ext) {
        return Err(format!("不支持的音频格式 (.{ext})"));
    }
    path.canonicalize()
        .map_err(|e| format!("规范化音频路径失败：{e}"))
}

#[derive(Default)]
struct ParsedMeta {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    duration_sec: Option<u64>,
    lyrics: Option<String>,
}

fn parse_filename_fallback(file_name: &str) -> (String, String) {
    let stem = file_name
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(file_name)
        .trim();
    if stem.is_empty() {
        return ("未知曲目".into(), "未知歌手".into());
    }
    if let Some((left, right)) = stem.split_once(" - ") {
        let a = left.trim();
        let t = right.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_owned(), a.to_owned());
        }
    }
    (stem.to_owned(), "未知歌手".into())
}

fn synchsafe(b: &[u8]) -> usize {
    (((b[0] & 0x7f) as usize) << 21)
        | (((b[1] & 0x7f) as usize) << 14)
        | (((b[2] & 0x7f) as usize) << 7)
        | ((b[3] & 0x7f) as usize)
}

fn decode_id3_text(bytes: &[u8], enc: u8) -> String {
    let cleaned = match enc {
        1 | 2 => {
            let (be, data) = if bytes.len() >= 2 && bytes[0] == 0xfe && bytes[1] == 0xff {
                (true, &bytes[2..])
            } else if bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe {
                (false, &bytes[2..])
            } else {
                (enc == 2, bytes)
            };
            let units: Vec<u16> = data
                .chunks_exact(2)
                .map(|c| {
                    if be {
                        u16::from_be_bytes([c[0], c[1]])
                    } else {
                        u16::from_le_bytes([c[0], c[1]])
                    }
                })
                .take_while(|&u| u != 0)
                .collect();
            String::from_utf16_lossy(&units)
        }
        3 => String::from_utf8_lossy(bytes).into_owned(),
        _ => bytes.iter().take_while(|&&b| b != 0).map(|&b| b as char).collect(),
    };
    cleaned.trim_matches('\0').trim().to_owned()
}

fn parse_id3v2(buf: &[u8]) -> ParsedMeta {
    let mut out = ParsedMeta::default();
    if buf.len() < 10 || &buf[0..3] != b"ID3" {
        return out;
    }
    let ver = buf[3];
    if ver != 3 && ver != 4 {
        return out;
    }
    let flags = buf[5];
    let tag_size = synchsafe(&buf[6..10]);
    let mut offset = 10usize;
    if (flags & 0x40) != 0 && offset + 4 <= buf.len() {
        let ext_size = if ver == 4 {
            synchsafe(&buf[offset..offset + 4])
        } else {
            u32::from_be_bytes(buf[offset..offset + 4].try_into().unwrap()) as usize + 4
        };
        offset = offset.saturating_add(ext_size);
    }
    let end = buf.len().min(10usize.saturating_add(tag_size));
    while offset + 10 <= end {
        let id = &buf[offset..offset + 4];
        if !id.iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()) {
            break;
        }
        let size = if ver == 4 {
            synchsafe(&buf[offset + 4..offset + 8])
        } else {
            u32::from_be_bytes(buf[offset + 4..offset + 8].try_into().unwrap()) as usize
        };
        offset += 10;
        if size == 0 || offset.saturating_add(size) > end {
            break;
        }
        let payload = &buf[offset..offset + size];
        offset += size;
        if payload.len() <= 1 {
            continue;
        }
        match id {
            b"TIT2" => {
                let s = decode_id3_text(&payload[1..], payload[0]);
                if !s.is_empty() {
                    out.title = Some(s);
                }
            }
            b"TPE1" => {
                let s = decode_id3_text(&payload[1..], payload[0]);
                if !s.is_empty() {
                    out.artist = Some(s);
                }
            }
            b"TALB" => {
                let s = decode_id3_text(&payload[1..], payload[0]);
                if !s.is_empty() {
                    out.album = Some(s);
                }
            }
            b"USLT" if payload.len() > 4 => {
                let enc = payload[0];
                let wide = enc == 1 || enc == 2;
                let mut pos = 4usize;
                while pos + usize::from(wide) < payload.len() {
                    if wide {
                        if payload[pos] == 0 && payload[pos + 1] == 0 {
                            pos += 2;
                            break;
                        }
                        pos += 2;
                    } else {
                        if payload[pos] == 0 {
                            pos += 1;
                            break;
                        }
                        pos += 1;
                    }
                }
                if pos < payload.len() {
                    let s = decode_id3_text(&payload[pos..], enc);
                    if !s.is_empty() {
                        out.lyrics = Some(s);
                    }
                }
            }
            _ => {}
        }
    }
    out
}

fn parse_flac(buf: &[u8]) -> ParsedMeta {
    let mut out = ParsedMeta::default();
    if buf.len() < 8 || &buf[0..4] != b"fLaC" {
        return out;
    }
    let mut offset = 4usize;
    while offset + 4 <= buf.len() {
        let header = buf[offset];
        let is_last = (header & 0x80) != 0;
        let block_type = header & 0x7f;
        let len = ((buf[offset + 1] as usize) << 16)
            | ((buf[offset + 2] as usize) << 8)
            | (buf[offset + 3] as usize);
        offset += 4;
        if offset.saturating_add(len) > buf.len() {
            break;
        }
        let block = &buf[offset..offset + len];
        offset += len;

        if block_type == 0 && block.len() >= 18 {
            let sample_rate = ((block[10] as u64) << 12)
                | ((block[11] as u64) << 4)
                | ((block[12] as u64) >> 4);
            let total_samples = (((block[13] & 0x0f) as u64) << 32)
                | (u32::from_be_bytes(block[14..18].try_into().unwrap()) as u64);
            if sample_rate > 0 && total_samples > 0 {
                out.duration_sec = Some((total_samples + sample_rate / 2) / sample_rate);
            }
        } else if block_type == 4 && block.len() >= 8 {
            let mut pos = 0usize;
            let vendor_len = u32::from_le_bytes(block[pos..pos + 4].try_into().unwrap()) as usize;
            pos = pos.saturating_add(4).saturating_add(vendor_len);
            if pos + 4 <= block.len() {
                let count = u32::from_le_bytes(block[pos..pos + 4].try_into().unwrap()) as usize;
                pos += 4;
                for _ in 0..count {
                    if pos + 4 > block.len() {
                        break;
                    }
                    let item_len =
                        u32::from_le_bytes(block[pos..pos + 4].try_into().unwrap()) as usize;
                    pos += 4;
                    if pos.saturating_add(item_len) > block.len() {
                        break;
                    }
                    if let Ok(entry) = std::str::from_utf8(&block[pos..pos + item_len]) {
                        if let Some((k, v)) = entry.split_once('=') {
                            let val = v.trim();
                            if !val.is_empty() {
                                match k.to_ascii_uppercase().as_str() {
                                    "TITLE" => out.title = Some(val.to_owned()),
                                    "ARTIST" => out.artist = Some(val.to_owned()),
                                    "ALBUM" => out.album = Some(val.to_owned()),
                                    "LYRICS" | "UNSYNCEDLYRICS" => {
                                        out.lyrics = Some(val.to_owned())
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }
                    pos += item_len;
                }
            }
        }
        if is_last {
            break;
        }
    }
    out
}

fn parse_wav(buf: &[u8]) -> ParsedMeta {
    let mut out = ParsedMeta::default();
    if buf.len() < 12 || &buf[0..4] != b"RIFF" || &buf[8..12] != b"WAVE" {
        return out;
    }
    let mut offset = 12usize;
    let mut byte_rate = 0u64;
    let mut data_size = 0u64;
    while offset + 8 <= buf.len() {
        let id = &buf[offset..offset + 4];
        let size = u32::from_le_bytes(buf[offset + 4..offset + 8].try_into().unwrap()) as usize;
        offset += 8;
        if offset.saturating_add(size) > buf.len() {
            if id == b"data" && byte_rate > 0 {
                data_size = size as u64;
            }
            break;
        }
        let body = &buf[offset..offset + size];
        if id == b"fmt " && body.len() >= 16 {
            byte_rate = u32::from_le_bytes(body[8..12].try_into().unwrap()) as u64;
        } else if id == b"data" {
            data_size = size as u64;
        } else if id == b"LIST" && body.len() >= 4 && &body[0..4] == b"INFO" {
            let mut pos = 4usize;
            while pos + 8 <= body.len() {
                let tag = &body[pos..pos + 4];
                let tag_len =
                    u32::from_le_bytes(body[pos + 4..pos + 8].try_into().unwrap()) as usize;
                pos += 8;
                if pos.saturating_add(tag_len) > body.len() {
                    break;
                }
                let val = String::from_utf8_lossy(&body[pos..pos + tag_len])
                    .trim_matches('\0')
                    .trim()
                    .to_owned();
                pos = pos.saturating_add(tag_len).saturating_add(tag_len % 2);
                if val.is_empty() {
                    continue;
                }
                match tag {
                    b"INAM" => out.title = Some(val),
                    b"IART" => out.artist = Some(val),
                    b"IPRD" => out.album = Some(val),
                    _ => {}
                }
            }
        }
        offset = offset.saturating_add(size).saturating_add(size % 2);
    }
    if byte_rate > 0 && data_size > 0 {
        out.duration_sec = Some((data_size + byte_rate / 2) / byte_rate);
    }
    out
}

fn parse_mp4_atoms(buf: &[u8], start: usize, end: usize, out: &mut ParsedMeta, depth: usize) {
    if depth > 8 {
        return;
    }
    let mut offset = start;
    while offset + 8 <= end {
        let size = u32::from_be_bytes(buf[offset..offset + 4].try_into().unwrap()) as usize;
        if size < 8 || offset.saturating_add(size) > end {
            break;
        }
        let kind = &buf[offset + 4..offset + 8];
        let body_start = offset + 8;
        let body_end = offset + size;

        if matches!(kind, b"moov" | b"udta" | b"ilst") {
            parse_mp4_atoms(buf, body_start, body_end, out, depth + 1);
        } else if kind == b"meta" && body_start + 4 <= body_end {
            parse_mp4_atoms(buf, body_start + 4, body_end, out, depth + 1);
        } else if kind == b"mvhd" && body_start + 20 <= body_end {
            let ver = buf[body_start];
            if ver == 0 {
                let timescale =
                    u32::from_be_bytes(buf[body_start + 12..body_start + 16].try_into().unwrap())
                        as u64;
                let duration =
                    u32::from_be_bytes(buf[body_start + 16..body_start + 20].try_into().unwrap())
                        as u64;
                if timescale > 0 && duration > 0 {
                    out.duration_sec = Some((duration + timescale / 2) / timescale);
                }
            }
        } else if matches!(kind, b"\xa9nam" | b"\xa9ART" | b"\xa9alb" | b"\xa9lyr") {
            let mut inner = body_start;
            while inner + 16 <= body_end {
                let d_size =
                    u32::from_be_bytes(buf[inner..inner + 4].try_into().unwrap()) as usize;
                let d_kind = &buf[inner + 4..inner + 8];
                if d_size < 16 || inner.saturating_add(d_size) > body_end {
                    break;
                }
                if d_kind == b"data" {
                    let val = String::from_utf8_lossy(&buf[inner + 16..inner + d_size])
                        .trim()
                        .to_owned();
                    if !val.is_empty() {
                        match kind {
                            b"\xa9nam" => out.title = Some(val),
                            b"\xa9ART" => out.artist = Some(val),
                            b"\xa9alb" => out.album = Some(val),
                            b"\xa9lyr" => out.lyrics = Some(val),
                            _ => {}
                        }
                    }
                    break;
                }
                inner += d_size;
            }
        }
        offset = body_end;
    }
}

fn read_sidecar_lrc(audio_path: &Path) -> Option<String> {
    for ext in ["lrc", "LRC"] {
        let candidate = audio_path.with_extension(ext);
        if candidate.is_file() {
            if let Ok(meta) = ordinary_meta(&candidate) {
                if meta.is_file() && meta.len() > 0 && meta.len() <= 512 * 1024 {
                    if let Ok(text) = std::fs::read_to_string(&candidate) {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() {
                            return Some(trimmed.to_owned());
                        }
                    }
                }
            }
        }
    }
    None
}

fn inspect_audio_file(path: &Path) -> Result<ScannedLocalAudio, String> {
    let canonical = validated_audio_path(path)?;
    let meta = std::fs::metadata(&canonical).map_err(|e| e.to_string())?;
    let file_size = meta.len();
    let file_name = canonical
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("文件名无效")?
        .to_owned();
    let extension = canonical
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut file = File::open(&canonical).map_err(|e| format!("打开音频文件失败：{e}"))?;
    let read_len = (file_size as usize).min(METADATA_READ_CAP);
    let mut buf = vec![0u8; read_len];
    let n = file.read(&mut buf).map_err(|e| format!("读取音频文件头失败：{e}"))?;
    buf.truncate(n);

    let mut parsed = if buf.len() >= 10 && &buf[0..3] == b"ID3" {
        parse_id3v2(&buf)
    } else if buf.len() >= 4 && &buf[0..4] == b"fLaC" {
        parse_flac(&buf)
    } else if buf.len() >= 12 && &buf[0..4] == b"RIFF" {
        parse_wav(&buf)
    } else if extension == "m4a"
        || (buf.len() >= 8 && &buf[4..8] == b"ftyp")
    {
        let mut mp4 = ParsedMeta::default();
        parse_mp4_atoms(&buf, 0, buf.len(), &mut mp4, 0);
        mp4
    } else {
        ParsedMeta::default()
    };

    if parsed.lyrics.is_none() {
        parsed.lyrics = read_sidecar_lrc(&canonical);
    }

    let (fallback_title, fallback_artist) = parse_filename_fallback(&file_name);
    Ok(ScannedLocalAudio {
        path: canonical.to_string_lossy().into_owned(),
        file_name,
        file_size,
        extension,
        title: parsed.title.unwrap_or(fallback_title),
        artist: parsed.artist.unwrap_or(fallback_artist),
        album: parsed.album,
        duration_sec: parsed.duration_sec,
        lyrics: parsed.lyrics,
    })
}

fn collect_audio_files(
    dir: &Path,
    depth: usize,
    out: &mut Vec<PathBuf>,
    skipped: &mut usize,
    errors: &mut Vec<String>,
) {
    if depth > MAX_SCAN_DEPTH || out.len() >= MAX_SCAN_FILES {
        return;
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(it) => it,
        Err(err) => {
            errors.push(format!("无法读取目录 {}：{err}", dir.display()));
            return;
        }
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_SCAN_FILES {
            break;
        }
        let path = entry.path();
        if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
            if name.starts_with('.') {
                continue;
            }
        }
        let Ok(meta) = ordinary_meta(&path) else {
            *skipped += 1;
            continue;
        };
        if meta.is_dir() {
            collect_audio_files(&path, depth + 1, out, skipped, errors);
        } else if meta.is_file() {
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            if is_supported_audio_ext(ext) {
                out.push(path);
            } else {
                *skipped += 1;
            }
        }
    }
}

#[tauri::command]
pub async fn register_local_music_paths(
    allowlist: tauri::State<'_, LocalAudioAllowlist>,
    paths: Vec<String>,
) -> Result<usize, String> {
    let mut guard = allowlist.lock().await;
    let mut count = 0usize;
    for raw in paths {
        if let Ok(canon) = validated_audio_path(Path::new(&raw)) {
            guard.insert(canon);
            count += 1;
        }
    }
    Ok(count)
}

#[tauri::command]
pub async fn scan_local_music(
    allowlist: tauri::State<'_, LocalAudioAllowlist>,
    paths: Vec<String>,
) -> Result<LocalScanResult, String> {
    if paths.is_empty() {
        return Err("请先选择要导入的音频文件或文件夹".into());
    }

    let scan_result = tokio::task::spawn_blocking(move || {
        let mut files = Vec::new();
        let mut skipped = 0usize;
        let mut errors = Vec::new();

        for raw in paths {
            let p = PathBuf::from(raw.trim());
            match ordinary_meta(&p) {
                Ok(meta) if meta.is_dir() => {
                    collect_audio_files(&p, 0, &mut files, &mut skipped, &mut errors);
                }
                Ok(meta) if meta.is_file() => {
                    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
                    if is_supported_audio_ext(ext) {
                        files.push(p);
                    } else {
                        skipped += 1;
                    }
                }
                Ok(_) => skipped += 1,
                Err(err) => errors.push(format!("{}：{err}", p.display())),
            }
        }

        let mut items = Vec::with_capacity(files.len());
        let mut canonical_paths = Vec::with_capacity(files.len());
        for file in files {
            match inspect_audio_file(&file) {
                Ok(item) => {
                    canonical_paths.push(PathBuf::from(&item.path));
                    items.push(item);
                }
                Err(err) => errors.push(format!("{}：{err}", file.display())),
            }
        }

        (
            LocalScanResult {
                items,
                skipped,
                errors,
            },
            canonical_paths,
        )
    })
    .await
    .map_err(|e| format!("扫描本地音乐任务异常：{e}"))?;

    let mut guard = allowlist.lock().await;
    for path in scan_result.1 {
        guard.insert(path);
    }
    Ok(scan_result.0)
}

#[tauri::command]
pub async fn pick_local_audio_files() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(|| {
        #[cfg(windows)]
        {
            let script = r#"
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = '选择本地音乐文件'
$d.Filter = '音频文件 (*.mp3;*.flac;*.m4a;*.aac;*.ogg;*.wav;*.opus;*.webm)|*.mp3;*.flac;*.m4a;*.aac;*.ogg;*.wav;*.opus;*.webm'
$d.Multiselect = $true
if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  $d.FileNames | ForEach-Object { Write-Output $_ }
}
"#;
            let output = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", script])
                .output()
                .map_err(|e| format!("无法打开系统文件选择框：{e}"))?;
            if !output.status.success() {
                return Err("打开系统文件选择框失败".into());
            }
            let text = String::from_utf8_lossy(&output.stdout);
            Ok(text
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_owned)
                .collect())
        }

        #[cfg(target_os = "macos")]
        {
            let output = std::process::Command::new("osascript")
                .args([
                    "-e",
                    r#"set chosen to choose file of type {"mp3","flac","m4a","aac","ogg","wav","opus","webm"} with multiple selections allowed
set out to ""
repeat with f in chosen
  set out to out & (POSIX path of f) & linefeed
end repeat
return out"#,
                ])
                .output()
                .map_err(|e| format!("无法打开系统文件选择框：{e}"))?;
            let text = String::from_utf8_lossy(&output.stdout);
            Ok(text
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_owned)
                .collect())
        }

        #[cfg(target_os = "linux")]
        {
            let output = std::process::Command::new("zenity")
                .args([
                    "--file-selection",
                    "--multiple",
                    "--separator=\n",
                    "--title=选择本地音乐文件",
                    "--file-filter=音频文件 | *.mp3 *.flac *.m4a *.aac *.ogg *.wav *.opus *.webm",
                ])
                .output()
                .map_err(|_| "未检测到 zenity 文件选择框，可在下方直接输入路径扫描".to_owned())?;
            if !output.status.success() {
                return Ok(Vec::new());
            }
            let text = String::from_utf8_lossy(&output.stdout);
            Ok(text
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_owned)
                .collect())
        }
    })
    .await
    .map_err(|e| format!("文件选择任务异常：{e}"))?
}

#[tauri::command]
pub async fn pick_local_music_folder() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(|| {
        #[cfg(windows)]
        {
            let script = r#"
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = '选择要扫描的本地音乐文件夹'
$d.ShowNewFolderButton = $false
if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $d.SelectedPath
}
"#;
            let output = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", script])
                .output()
                .map_err(|e| format!("无法打开系统文件夹选择框：{e}"))?;
            if !output.status.success() {
                return Err("打开系统文件夹选择框失败".into());
            }
            let picked = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            Ok((!picked.is_empty()).then_some(picked))
        }

        #[cfg(target_os = "macos")]
        {
            let output = std::process::Command::new("osascript")
                .args(["-e", "POSIX path of (choose folder with prompt \"选择本地音乐文件夹\")"])
                .output()
                .map_err(|e| format!("无法打开系统文件夹选择框：{e}"))?;
            let picked = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            Ok((!picked.is_empty()).then_some(picked))
        }

        #[cfg(target_os = "linux")]
        {
            let output = std::process::Command::new("zenity")
                .args(["--file-selection", "--directory", "--title=选择本地音乐文件夹"])
                .output()
                .map_err(|_| "未检测到 zenity 文件夹选择框，可在下方直接输入路径扫描".to_owned())?;
            if !output.status.success() {
                return Ok(None);
            }
            let picked = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            Ok((!picked.is_empty()).then_some(picked))
        }
    })
    .await
    .map_err(|e| format!("文件夹选择任务异常：{e}"))?
}

fn byte_range(raw: &str, len: u64) -> Option<(u64, u64)> {
    let (lo, hi) = raw.strip_prefix("bytes=")?.split_once('-')?;
    let end = len.checked_sub(1)?;
    if lo.is_empty() {
        let n = hi.parse::<u64>().ok()?;
        return (n > 0).then(|| (len.saturating_sub(n), end));
    }
    let start = lo.parse::<u64>().ok()?;
    let last = if hi.is_empty() {
        end
    } else {
        end.min(hi.parse().ok()?)
    };
    (start <= last).then_some((start, last))
}

pub async fn serve(
    path: PathBuf,
    method: Method,
    incoming: HeaderMap,
) -> Result<Response, StatusCode> {
    let missing = StatusCode::NOT_FOUND;
    validated_audio_path(&path).map_err(|_| missing)?;
    let mut file = fs::File::open(&path).await.map_err(|_| missing)?;
    let len = file.metadata().await.map_err(|_| missing)?.len();
    if len == 0 {
        return Err(missing);
    }
    let mime = match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "flac" => "audio/flac",
        "mp4" | "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "aac" => "audio/aac",
        "ogg" | "opus" => "audio/ogg",
        "webm" => "audio/webm",
        _ => "audio/mpeg",
    };
    let mut reply = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff");
    let size = if let Some(raw) = incoming.get(header::RANGE) {
        let Some((lo, hi)) = raw.to_str().ok().and_then(|s| byte_range(s, len)) else {
            return reply
                .status(416)
                .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                .body(Body::empty())
                .map_err(|_| missing);
        };
        file.seek(std::io::SeekFrom::Start(lo))
            .await
            .map_err(|_| missing)?;
        reply = reply
            .status(206)
            .header(header::CONTENT_RANGE, format!("bytes {lo}-{hi}/{len}"));
        hi - lo + 1
    } else {
        len
    };
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from_stream(ReaderStream::new(file.take(size)))
    };
    reply
        .header(header::CONTENT_LENGTH, size)
        .body(body)
        .map_err(|_| missing)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filename_fallback_parses_artist_and_title() {
        assert_eq!(
            parse_filename_fallback("Jay Chou - Qilixiang.flac"),
            ("Qilixiang".to_owned(), "Jay Chou".to_owned())
        );
        assert_eq!(
            parse_filename_fallback("SoloTrack.mp3"),
            ("SoloTrack".to_owned(), "未知歌手".to_owned())
        );
    }

    #[test]
    fn parses_id3v2_utf8_frames() {
        let mut frame = Vec::new();
        let make_frame = |id: &[u8; 4], text: &str| {
            let mut body = vec![3u8]; // UTF-8
            body.extend_from_slice(text.as_bytes());
            let mut out = Vec::new();
            out.extend_from_slice(id);
            out.extend_from_slice(&(body.len() as u32).to_be_bytes());
            out.extend_from_slice(&[0, 0]);
            out.extend_from_slice(&body);
            out
        };
        frame.extend_from_slice(&make_frame(b"TIT2", "七里香"));
        frame.extend_from_slice(&make_frame(b"TPE1", "周杰伦"));
        frame.extend_from_slice(&make_frame(b"TALB", "七里香专辑"));

        let sz = frame.len();
        let mut buf = vec![
            b'I',
            b'D',
            b'3',
            3,
            0,
            0,
            ((sz >> 21) & 0x7f) as u8,
            ((sz >> 14) & 0x7f) as u8,
            ((sz >> 7) & 0x7f) as u8,
            (sz & 0x7f) as u8,
        ];
        buf.extend_from_slice(&frame);

        let parsed = parse_id3v2(&buf);
        assert_eq!(parsed.title.as_deref(), Some("七里香"));
        assert_eq!(parsed.artist.as_deref(), Some("周杰伦"));
        assert_eq!(parsed.album.as_deref(), Some("七里香专辑"));
    }

    #[test]
    fn parses_flac_streaminfo_and_vorbis_comments() {
        let mut streaminfo = vec![0u8; 34];
        // sample_rate = 44100 (0xAC44), total_samples = 44100 * 180 = 7938000
        let sr: u64 = 44100;
        let samples: u64 = 44100 * 180;
        streaminfo[10] = ((sr >> 12) & 0xff) as u8;
        streaminfo[11] = ((sr >> 4) & 0xff) as u8;
        streaminfo[12] = ((sr & 0x0f) << 4) as u8;
        streaminfo[13] = ((samples >> 32) & 0x0f) as u8;
        streaminfo[14..18].copy_from_slice(&(samples as u32).to_be_bytes());

        let mut vc = Vec::new();
        vc.extend_from_slice(&4u32.to_le_bytes());
        vc.extend_from_slice(b"test");
        vc.extend_from_slice(&2u32.to_le_bytes());
        for s in ["TITLE=夜曲", "ARTIST=周杰伦"] {
            vc.extend_from_slice(&(s.len() as u32).to_le_bytes());
            vc.extend_from_slice(s.as_bytes());
        }

        let mut buf = b"fLaC".to_vec();
        buf.push(0x00);
        buf.extend_from_slice(&(streaminfo.len() as u32).to_be_bytes()[1..4]);
        buf.extend_from_slice(&streaminfo);
        buf.push(0x84); // last + VORBIS_COMMENT
        buf.extend_from_slice(&(vc.len() as u32).to_be_bytes()[1..4]);
        buf.extend_from_slice(&vc);

        let parsed = parse_flac(&buf);
        assert_eq!(parsed.title.as_deref(), Some("夜曲"));
        assert_eq!(parsed.artist.as_deref(), Some("周杰伦"));
        assert_eq!(parsed.duration_sec, Some(180));
    }
}
