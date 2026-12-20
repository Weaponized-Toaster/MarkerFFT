"""Runs a job file from the GUI: {"input", "output", "preview", "settings": {...}}."""
import json
import os
import re
from dataclasses import fields

from .config import Config

HERE = os.path.dirname(os.path.abspath(__file__))


def load_settings():
    with open(os.path.join(HERE, "settings.json"), encoding="utf-8") as f:
        return json.load(f)


def _number(v, s):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
        raise ValueError("needs a number")
    if s["type"] != "float" and v != int(v):
        raise ValueError("needs a whole number")
    if not s["min"] <= v <= s["max"]:
        raise ValueError(f"must be from {s['min']} to {s['max']}")
    return float(v) if s["type"] == "float" else int(v)


def check(v, s):
    """Return a safe value for setting `s`, or raise ValueError."""
    kind = s["type"]
    if kind in ("int", "float"):
        return _number(v, s)
    if kind == "bool":
        if not isinstance(v, bool):
            raise ValueError("must be on or off")
        return v
    if kind == "choice":
        if v not in s["options"]:
            raise ValueError("must be one of " + ", ".join(s["options"]))
        return v
    if kind == "color":
        if not re.fullmatch(r"[0-9a-fA-F]{6}", str(v)):
            raise ValueError("needs six hex digits, like FF3B30")
        return v.upper()
    if kind == "ints":
        if not isinstance(v, (list, tuple)) or len(v) != s["count"]:
            raise ValueError(f"needs {s['count']} numbers")
        return tuple(_number(x, s) for x in v)
    if kind == "regions":
        if not isinstance(v, (list, tuple)) or not v or any(not isinstance(r, (list, tuple)) or len(r) != 2 for r in v):
            raise ValueError("needs pairs like 0:4096, 500:2048")
        rows = tuple((_number(hz, {"type": "float", "min": 0, "max": 19000}), _number(size, s)) for hz, size in v)
        if rows[0][0] != 0 or any(a[0] >= b[0] for a, b in zip(rows, rows[1:])):
            raise ValueError("must start at 0 Hz and go up")
        return rows
    raise ValueError("unknown kind of setting")


def make_config(values):
    known = {s["key"]: s for g in load_settings()["groups"] for s in g["settings"]}
    out = {}
    for key, v in values.items():
        if key not in known:
            raise ValueError(f"Unknown setting: {key}")
        try:
            out[key] = check(v, known[key])
        except ValueError as e:
            raise ValueError(f"{known[key]['label']}: {e}") from None
    return Config(**out)


def missing_settings():
    """Config fields the GUI doesn't offer. Only sr is meant to be fixed."""
    known = {s["key"] for g in load_settings()["groups"] for s in g["settings"]}
    return {f.name for f in fields(Config)} - known


def run_job(path):
    from .cli import run
    with open(path, encoding="utf-8-sig") as f:
        job = json.load(f)
    if job.get("pid_file"):                 # lets the GUI's Stop button end only this run
        with open(job["pid_file"], "w") as f:
            f.write(str(os.getpid()))
    try:
        cfg = make_config(job["settings"])
        if not os.path.isfile(job["input"]):
            raise ValueError("Song not found: " + job["input"])
        folder = os.path.dirname(os.path.abspath(job["output"]))
        if not os.path.isdir(folder):
            raise ValueError("Folder not found: " + folder)
        for out in (job["output"], job.get("preview")):
            if out and os.path.abspath(out).lower() == os.path.abspath(job["input"]).lower():
                raise ValueError("The output would overwrite the song itself. Choose another name.")
        from .audio import load_with_ffmpeg, opens_directly
        if not opens_directly(job["input"]):
            load_with_ffmpeg(job["input"], cfg.sr)      # complain now rather than halfway
    except ValueError as e:
        raise SystemExit("PROBLEM: " + str(e))
    run(job["input"], job["output"], job.get("preview"), cfg)
