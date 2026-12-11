#!/usr/bin/env python3
"""Regenerate all pictures of the handbook below docs/images/.

The script starts the dev-server with the mock access points, prepares example layouts, takes the screenshots of the
admin with Playwright (once per admin language) and renders example tag pictures through the editor preview of the
adapter. It stops the dev-server again and puts the test data of the dev-server back the way it was.

Usage, from the root of the repository:

    OEPL_DEVSERVER_START=<start script> python3 -P scripts/doc-images.py [--lang de,en] [--only a,b] [--keep-running]

The start script is called as "<start> mock" and "<start> stop". It must start the dev-server of the profile
"default" (admin on 127.0.0.1:8081, adapter started by "dev-server watch") with the mock access points of
test/mock-ap on 127.0.0.1:18081 and 127.0.0.1:18082. The instance must never be started with the admin button.

Rules for the pictures: no MAC address is visible (every run of 16 hex digits is replaced by <MAC> before a
screenshot, and the visible text is checked afterwards), no host name of the dev-server, no API key.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DEV = ROOT / ".dev-server" / "default"
DATA = DEV / "iobroker-data"
FILES = DATA / "files"
BACKUP_ROOT = ROOT / ".dev-server" / "doc-images-backup"
IMAGES = ROOT / "docs" / "images"
ADMIN = "http://127.0.0.1:8081"
INSTANCE = "system.adapter.openepaperlink.0"
PORTS = (8081, 18081, 18082)
SAVED_FOLDERS = ("openepaperlink.0", "openepaperlink.0.layouts", "openepaperlink.0.images", "openepaperlink.0.previews")
SAVED_FILES = ("notifications.json",)
MAX_WIDTH = 1400


class Stop(Exception):
    """Raised by the signal handler so that cleanup runs on SIGTERM and SIGINT."""


def on_signal(signum, _frame):
    raise Stop(f"signal {signum}")


def log(text: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {text}", flush=True)


def iob(*args: str, check: bool = True, timeout: int = 120) -> str:
    env = dict(os.environ, IOB_NO_SETCAP="true")
    result = subprocess.run(
        [str(DEV / "iob"), *args], cwd=DEV, env=env, capture_output=True, text=True, timeout=timeout
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"iob {' '.join(args[:3])} failed: {result.stderr.strip()[:300]}")
    return result.stdout


def port_open(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(0.5)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def dev_server_running() -> list[str]:
    found = [f"port {port}" for port in PORTS if port_open(port)]
    watch = subprocess.run(["pgrep", "-f", "dev-server watch"], capture_output=True, text=True)
    if watch.stdout.strip():
        found.append("process 'dev-server watch'")
    return found


def tree_digest(path: Path) -> dict[str, str]:
    if path.is_file():
        return {path.name: hashlib.sha256(path.read_bytes()).hexdigest()}
    if not path.exists():
        return {}
    return {
        str(item.relative_to(path)): hashlib.sha256(item.read_bytes()).hexdigest()
        for item in sorted(path.rglob("*"))
        if item.is_file()
    }


def saved_items() -> list[Path]:
    return [FILES / name for name in SAVED_FOLDERS] + [DATA / name for name in SAVED_FILES]


def read_language() -> str:
    return json.loads(iob("object", "get", "system.config"))["common"].get("language") or "en"


def set_language(lang: str) -> None:
    iob("object", "set", "system.config", f"common.language={lang}")


def backup_test_data() -> Path:
    target = BACKUP_ROOT / time.strftime("%Y%m%d-%H%M%S")
    target.mkdir(parents=True)
    (target / "language.txt").write_text(read_language())
    digests = {}
    for item in saved_items():
        digests[item.name] = tree_digest(item)
        if item.exists():
            shutil.move(str(item), str(target / item.name))
    (target / "digests.json").write_text(json.dumps(digests, indent=1))
    if (target / "notifications.json").exists():
        (DATA / "notifications.json").write_text("{}")
    log(f"test data of the dev-server moved to {target.relative_to(ROOT)}")
    return target


def restore_test_data(backup: Path) -> None:
    digests = json.loads((backup / "digests.json").read_text()) if (backup / "digests.json").exists() else {}
    for item in saved_items():
        saved = backup / item.name
        if item.is_dir():
            shutil.rmtree(item)
        elif item.exists():
            item.unlink()
        if saved.exists():
            shutil.move(str(saved), str(item))
        if digests and tree_digest(item) != digests.get(item.name, {}):
            raise RuntimeError(f"restored {item.name} differs from the state before the run")
    language = (backup / "language.txt").read_text().strip() if (backup / "language.txt").exists() else ""
    if language:
        set_language(language)
    shutil.rmtree(backup)
    log(f"test data of the dev-server restored, admin language {language or 'unchanged'}")


def leftover_backups() -> list[Path]:
    return sorted(path for path in BACKUP_ROOT.glob("*") if path.is_dir()) if BACKUP_ROOT.exists() else []


def wait_for_admin(seconds: int = 300) -> None:
    end = time.time() + seconds
    while time.time() < end:
        try:
            with urllib.request.urlopen(ADMIN, timeout=5) as answer:
                if answer.status == 200:
                    return
        except OSError:
            pass
        time.sleep(3)
    raise RuntimeError("admin did not answer on 127.0.0.1:8081")


def start_dev_server(start: str) -> None:
    log("starting the dev-server (mock)")
    subprocess.run([start, "mock"], check=True, timeout=900)
    wait_for_admin()
    for name in ("ref-296x128.json", "ref-384x168.json", "probe.json"):
        iob("rm", f"/openepaperlink.0.layouts/{name}", check=False)


def stop_dev_server(start: str) -> None:
    log("stopping the dev-server")
    subprocess.run([start, "stop"], check=False, timeout=300)
    end = time.time() + 60
    while dev_server_running() and time.time() < end:
        time.sleep(2)


def clear_ai_keys() -> None:
    for field in ("aiGeminiKey", "aiOpenaiKey"):
        iob("object", "set", INSTANCE, f"native.{field}=")


def main() -> int:
    parser = argparse.ArgumentParser(description="Regenerate the pictures below docs/images/")
    parser.add_argument("--lang", default="de,en", help="admin languages, comma separated (default de,en)")
    parser.add_argument("--only", default="", help="only these motifs, comma separated")
    parser.add_argument("--keep-running", action="store_true", help="leave the dev-server running for manual work")
    parser.add_argument("--restore", action="store_true", help="only stop the dev-server and restore its test data")
    args = parser.parse_args()

    start = os.environ.get("OEPL_DEVSERVER_START", "")
    if not start or not os.access(start, os.X_OK):
        print("OEPL_DEVSERVER_START must name the executable start script of the dev-server", file=sys.stderr)
        return 2
    if args.restore:
        stop_dev_server(start)
        for old in leftover_backups():
            restore_test_data(old)
        return 0
    running = dev_server_running()
    if running:
        print(f"a dev-server is running already ({', '.join(running)}); stop it first: {start} stop", file=sys.stderr)
        return 1

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    for old in leftover_backups():
        log(f"restoring the leftover backup {old.name} of an earlier run")
        restore_test_data(old)

    import doc_images_motifs as motifs

    backup = backup_test_data()
    failures: list[str] = []
    try:
        clear_ai_keys()
        start_dev_server(start)
        failures = motifs.run(
            langs=[lang for lang in args.lang.split(",") if lang],
            only={name for name in args.only.split(",") if name},
            context=motifs.Context(iob=iob, set_language=set_language, log=log),
        )
    except Stop as stop:
        failures.append(f"stopped: {stop}")
    except Exception as error:
        failures.append(f"{type(error).__name__}: {error}")
    finally:
        if args.keep_running and not failures:
            log(f"dev-server keeps running; afterwards: {start} stop, or run this script with --restore")
        else:
            stop_dev_server(start)
            restore_test_data(backup)
    report()
    memory_peak()
    if failures:
        print("\n".join(f"FAILED {item}" for item in failures), file=sys.stderr)
        return 1
    return 0


def memory_peak() -> None:
    try:
        group = Path("/proc/self/cgroup").read_text().strip().split("::", 1)[1]
        peak = int(Path(f"/sys/fs/cgroup{group}/memory.peak").read_text())
        print(f"memory peak of this process group: {peak // (1024 * 1024)} MiB")
    except (OSError, IndexError, ValueError):
        pass


def report() -> None:
    total = 0
    for path in sorted(IMAGES.rglob("*.png")):
        size = path.stat().st_size
        total += size
        width = Image.open(path).width
        flag = "  TOO WIDE" if width > MAX_WIDTH else ""
        print(f"{size:>8}  {width:>5} px  {path.relative_to(ROOT)}{flag}")
    print(f"{total:>8}  bytes in docs/images")


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent / "doc-images"))
    sys.exit(main())
