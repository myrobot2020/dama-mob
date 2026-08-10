#!/usr/bin/env python3
"""
buddha3 Golden Folder Sync Engine
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

try:
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter
except ImportError:
    raise SystemExit("Install openpyxl: pip install openpyxl")

ROOT = Path(__file__).resolve().parent
CONFIG_PATH, CENSUS = ROOT / "pipeline_config.json", ROOT / "project_census.xlsx"
FRONTEND_MAP = ROOT / "frontend_mapping.json"
FRONTEND_APP_MAP = ROOT / "frontend" / "public" / "frontend_mapping.json"
SUTTA_DATA_JS = ROOT / "suttaData.js"
SUTTA_DATA_APP_JS = ROOT / "frontend" / "src" / "lib" / "suttaData.js"
INDEX_HTML = ROOT / "index.html"
MAPPING, INVENTORY, ENRICHMENT = "Mapping", "Inventory", "Enrichment"

FFMPEG, FFPROBE, YTDLP = map(os.getenv, ("FFMPEG", "FFPROBE", "YTDLP"))
for k, v in {"FFMPEG": "ffmpeg", "FFPROBE": "ffprobe", "YTDLP": "yt-dlp"}.items():
    if locals()[k] is None:
        locals()[k] = v

GEMINI_KEY = os.getenv("GEMINI_API_KEY") or ((ROOT / "gemini_api_key.txt").read_text(encoding="utf-8").strip() if (ROOT / "gemini_api_key.txt").exists() else None)
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.0-flash")

RE_SUTTA = re.compile(r"(?<!\d)(\d{1,3})[._-](\d{1,3})[._-](\d{1,3})(?!\d)")
RE_TIME = re.compile(r"(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})")
RE_TAG, RE_NOISE = re.compile(r"<[^>]+>"), re.compile(r"\s*\[(?:Music|Laughter|Applause|Noise|Silence)\]\s*", re.I)

log = logging.getLogger("golden-sync")

@dataclass(frozen=True)
class MappingRow:
    sutta_id, video_id, nikaya: str
    @property
    def sid(self) -> str: return normalize_id(self.sutta_id)
    @property
    def folder(self) -> Path: return ROOT / safe_name(self.nikaya) / self.sid

@dataclass(frozen=True)
class Paths:
    folder, json, mp4, srt: Path

def safe_name(v: str) -> str:
    v = re.sub(r'[<>:"/\\|?*]', "_", v.strip()).rstrip(". ")
    if not v: raise ValueError("Empty path")
    return v

def normalize_id(v: Any) -> str:
    s = str(v).strip()
    m = RE_SUTTA.search(s)
    if m: return "_".join(m.groups())
    m2 = re.search(r"(\d+)\.(\d+)", s)
    if m2: return f"{m2.group(1)}_{m2.group(2)}"
    raise ValueError(f"Invalid Sutta ID: {v!r}")

def atomic_write(path: Path, content: str | dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(content, ensure_ascii=False, indent=2) + "\n" if isinstance(content, dict) else content)
            f.flush(); os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def sha256(path: Path) -> str:
    import hashlib
    if not path.exists(): return ""
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024*1024): h.update(chunk)
    return h.hexdigest()

def run(cmd: list[str]) -> subprocess.CompletedProcess:
    log.debug("$ %s", " ".join(map(str, cmd)))
    return subprocess.run(cmd, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

def require_commands():
    missing = [x for x in (YTDLP, FFMPEG, FFPROBE) if not shutil.which(x)]
    if missing: raise RuntimeError(f"Missing: {', '.join(missing)}")

def paths_for(row: MappingRow) -> Paths:
    f = row.folder
    return Paths(f, f / f"{row.sid}.json", f / f"{row.sid}.mp4", f / f"{row.sid}.en.srt")

def load_config() -> dict:
    if not CONFIG_PATH.exists(): return {"video_mappings": {"NORM_ROWS": []}}
    try: return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except: return {"video_mappings": {"NORM_ROWS": []}}
CONFIG = load_config()

def ensure_census():
    if CENSUS.exists(): return
    wb = Workbook()
    for name, headers in [(MAPPING, ["Sutta ID", "Video ID", "Nikaya Folder"]),
                          (INVENTORY, ["Sutta ID", "Nikaya Folder", "JSON", "MP4", "SRT", "Status", "JSON SHA256", "MP4 SHA256", "SRT SHA256"]),
                          (ENRICHMENT, ["Sutta ID", "Official Name", "Pali Name", "Teacher Name", "Simile Name", "Buddha Words", "Bhante Commentary", "MCQ", "Doctrinal Chains"])]:
        ws = wb.create_sheet(name) if name != MAPPING else wb.active
        ws.title = name
        ws.append(headers)
        ws.freeze_panes, ws[1][0].font = "A2", Font(bold=True)
    wb.save(CENSUS)

def read_mapping() -> list[MappingRow]:
    ensure_census()
    wb = load_workbook(CENSUS, read_only=True, data_only=True)
    ws = wb[MAPPING]
    rows = list(ws.iter_rows(values_only=True))
    if len(rows) <= 1: return []
    h = {str(v).strip(): i for i, v in enumerate(rows[0]) if v}
    out = {}
    for r in rows[1:]:
        if not r or not any(r): continue
        try:
            sid, vid, nik = str(r[h["Sutta ID"]]), str(r[h["Video ID"]]).strip(), str(r[h["Nikaya Folder"]]).strip()
            if sid and vid and nik:
                item = MappingRow(sid, vid, nik)
                out[item.sid] = item
        except: pass
    return sorted(out.values(), key=lambda x: (x.nikaya.lower(), x.sid))

def rebuild_inventory(mapping: list[MappingRow]):
    wb = load_workbook(CENSUS)
    if INVENTORY in wb.sheetnames: del wb[INVENTORY]
    ws = wb.create_sheet(INVENTORY)
    ws.append(["Sutta ID", "Nikaya Folder", "JSON", "MP4", "SRT", "Status", "JSON SHA256", "MP4 SHA256", "SRT SHA256"])
    for row in mapping:
        p = paths_for(row)
        exists = [x.exists() and x.stat().st_size > 0 for x in (p.json, p.mp4, p.srt)]
        ws.append([row.sid, row.nikaya] + [f'=HYPERLINK("{x.resolve().as_uri()}","{x.name}")' if e else "" for x, e in zip((p.json, p.mp4, p.srt), exists)] + ["COMPLETE" if all(exists) else "MISSING_TRINITY"] + [sha256(x) if e else "" for x, e in zip((p.json, p.mp4, p.srt), exists)])
    ws.freeze_panes, ws[1][0].font = "A2", Font(bold=True)
    for c in range(1, ws.max_column + 1):
        ws.column_dimensions[get_column_letter(c)].width = min(80, max(12, max((len(str(ws.cell(r, c).value or "")) for r in range(1, min(ws.max_row, 1000)+1)), default=12) + 2))
    wb.save(CENSUS)

def acquire(row: MappingRow) -> tuple[Path, Path]:
    temp = Path(tempfile.mkdtemp(prefix="buddha3_sync_"))
    url = f"https://www.youtube.com/watch?v={urllib.parse.quote(row.video_id, safe='')}"
    try:
        run([YTDLP, "--no-playlist", "--no-progress", "-f", "bv*+ba/b", "--merge-output-format", "mp4", "-o", str(temp/"source.%(ext)s"), url])
        video = next((p for p in sorted(temp.glob("source.*")) if p.suffix.lower() in {".mp4",".mkv",".webm",".mov"}), None)
        if not video: raise RuntimeError(f"No video for {row.sid}")
        for lang in ["en,en.*", "en"]:
            run([YTDLP, "--no-playlist", "--skip-download", "--write-auto-subs", "--sub-langs", lang, "--sub-format", "srt", "-o", str(temp/"subs"), url], check=False)
            subs = sorted(temp.glob("*.srt"))
            if subs: return video, subs[0]
        raise RuntimeError(f"No subtitle for {row.sid}")
    except Exception:
        shutil.rmtree(temp, ignore_errors=True); raise

def parse_srt(path: Path) -> list[tuple[float, float, str]]:
    for enc in ("utf-8", "windows-1252", "latin-1"):
        try:
            raw = path.read_text(encoding=enc).replace("\r\n", "\n")
            break
        except: continue
    else:
        raw = path.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
    out = []
    for block in re.split(r"\n\s*\n", raw):
        m = RE_TIME.search(block)
        if m:
            text = RE_NOISE.sub(" ", RE_TAG.sub("", block[m.end():].strip()))
            text = re.sub(r"\s+", " ", text).strip()
            if text:
                t = m.group(1).replace(",", ".").split(":"); h1, m1, s1 = map(float, t)
                t2 = m.group(2).replace(",", ".").split(":"); h2, m2, s2 = map(float, t2)
                out.append((h1*3600 + m1*60 + s1, h2*3600 + m2*60 + s2, text))
    return out

def find_segment(cues: list, target: str) -> tuple[float, float, str]:
    for i, (_, _, t) in enumerate(cues):
        if re.search(target.replace("_", "[._]"), t): break
        if " . ".join(target.split("_")) in t: break
    else: raise RuntimeError(f"Cannot locate {target}")
    start, end = cues[i][0], cues[i][1]
    for j in range(i+1, len(cues)):
        if RE_SUTTA.search(cues[j][2]): end = cues[j][0]; break
        end = cues[j][1]
    return start, end, " ".join(c[2] for c in cues if c[1] > start and c[0] < end)

def write_segment(cues: list, start: float, end: float, dst: Path):
    lines = []
    for idx, (a, b, t) in enumerate([c for c in cues if c[1] > start and c[0] < end], 1):
        a2, b2 = max(0.0, a - start), max(0.0, b - start)
        ms = int(round(a2 * 1000)); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s, ms = divmod(ms, 1000)
        t1 = f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"
        ms2 = int(round(b2 * 1000)); h, ms2 = divmod(ms2, 3600000); m, ms2 = divmod(ms2, 60000); s, ms2 = divmod(ms2, 1000)
        lines.append(f"{idx}\n{t1} --> {h:02d}:{m:02d}:{s:02d},{ms2:03d}\n{t}\n")
    atomic_write(dst, "\n".join(lines))

class Librarian:
    def __init__(self): self.key, self.model = GEMINI_KEY, GEMINI_MODEL
    def enrich(self, sid: str, transcript: str) -> dict:
        transcript = transcript[:16000] + "\n... [truncated] ...\n" + transcript[-16000:] if len(transcript) > 32000 else transcript
        schema = '{"names":{"official":string|null,"pali":string|null,"teacher":string|null,"simile":string|null},"content":{"buddha_words":string,"bhante_commentary":string},"mcq":[{"question":string,"options":[string,string,string,string],"answer":string,"explanation":string}],"doctrinal_chains":[{"from":string,"relation":string,"to":string,"evidence":string}]}'
        payload = {"contents": [{"parts": [{"text": f"Librarian Agent. Sutta ID: {sid}. Return JSON only. Schema: {schema} TRANSCRIPT: {transcript}"}]}], "generationConfig": {"temperature": 0, "responseMimeType": "application/json"}}
        req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(self.model)}:generateContent?key={urllib.parse.quote(self.key)}", data=json.dumps(payload, ensure_ascii=False).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=180) as r:
            resp = json.loads(r.read().decode())["candidates"][0]["content"]["parts"][0]["text"]
        resp = resp[resp.find("{"):resp.rfind("}")+1] if "{" in resp else resp
        return json.loads(resp)

def split_mp4(src: Path, start: float, end: float, dst: Path):
    run([FFMPEG, "-y", "-ss", f"{start:.3f}", "-i", str(src), "-t", f"{max(0, end-start):.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-movflags", "+faststart", str(dst)])

def complete(p: Paths) -> bool: return all(x.exists() and x.stat().st_size > 0 for x in (p.json, p.mp4, p.srt))

def repair(row: MappingRow, librarian: Librarian | None, force: bool = False):
    p, video, srt = paths_for(row), *acquire(row)
    try:
        cues = parse_srt(srt); start, end, text = find_segment(cues, row.sid)
        if not p.srt.exists(): write_segment(cues, start, end, p.srt)
        if not p.mp4.exists(): split_mp4(video, start, end, p.mp4)
        if librarian and (not p.json.exists() or force):
            enr = librarian.enrich(row.sid, text)
            atomic_write(p.json, {"schema_version":"2.0","sutta_id":row.sid,"video_id":row.video_id,"nikaya":row.nikaya,"transcript":text,**enr})
        else: atomic_write(p.json, {"schema_version":"2.0","sutta_id":row.sid,"video_id":row.video_id,"nikaya":row.nikaya,"transcript":text})
    finally: shutil.rmtree(video.parent, ignore_errors=True)

def write_frontend(mapping: list[MappingRow]):
    entries = {}
    for row in mapping:
        p = paths_for(row)
        if complete(p):
            entries[row.sid] = {"sutta_id": row.sid, "video_id": row.video_id, "nikaya": row.nikaya, "path": p.folder.relative_to(ROOT).as_posix(), "json": p.json.relative_to(ROOT).as_posix(), "mp4": p.mp4.relative_to(ROOT).as_posix(), "srt": p.srt.relative_to(ROOT).as_posix()}
    for dest in [FRONTEND_MAP, FRONTEND_APP_MAP]:
        if dest and dest.parent.exists(): atomic_write(dest, {"schema_version": "2.0", "entries": entries})
    if SUTTA_DATA_JS.exists() and SUTTA_DATA_APP_JS.parent.exists(): shutil.copy2(SUTTA_DATA_JS, SUTTA_DATA_APP_JS)

def update_index(mapping: list[MappingRow]):
    if not INDEX_HTML.exists(): return
    entries = {r.sid: {"video_id": r.video_id, "nikaya": r.nikaya, "path": paths_for(r).folder.relative_to(ROOT).as_posix()} for r in mapping if complete(paths_for(r))}
    atomic_write(INDEX_HTML, re.sub(r"const\s+SUTTA_MAPPINGS\s*=\s*\{.*?\};", f"const SUTTA_MAPPINGS = {json.dumps(entries, ensure_ascii=False)};", INDEX_HTML.read_text(encoding="utf-8"), flags=re.S))

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--enrich", action="store_true"); ap.add_argument("--inventory", action="store_true")
    ap.add_argument("--verbose", action="store_true"); ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(); logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s | %(message)s")
    ensure_census(); mapping = read_mapping(); log.info("Mapping: %d", len(mapping))
    if args.inventory: rebuild_inventory(mapping); return 0
    if args.dry_run: log.info("[DRY-RUN] %d/%d complete", sum(1 for r in mapping if complete(paths_for(r))), len(mapping)); return 0
    require_commands(); librarian = Librarian() if (GEMINI_KEY and (args.enrich or any(not complete(paths_for(r)) for r in mapping))) else None
    failed = []
    for row in mapping:
        try:
            if complete(paths_for(row)) and not args.enrich: continue
            log.info("[%s] REPAIRING", row.sid); repair(row, librarian, args.enrich)
        except Exception: log.exception("[%s] FAILED", row.sid); failed.append(row.sid)
    rebuild_inventory(mapping); update_index(mapping); write_frontend(mapping)
    return 1 if failed else 0

if __name__ == "__main__": sys.exit(main())
