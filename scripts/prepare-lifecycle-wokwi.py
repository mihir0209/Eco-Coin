"""Prepare an isolated, reproducible Wokwi Pico 2 virtual hardware bench.

The output directory is intentionally separate from the repository because it
contains a downloaded UF2 and generated WASM custom-chip binaries. The bench
models register transactions and firmware integration only. It is not physical
hardware, an isolation test, a calibration reference, or a capacity result.
"""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / "device" / "lifecycle_monitor"
WOKWI_SOURCE_DIR = SOURCE_DIR / "wokwi"
FIRMWARE_NAME = "RPI_PICO2-20260824-v1.29.0.uf2"
FIRMWARE_URL = (
    "https://raw.githubusercontent.com/wokwi/wokwi-vscode-micropython/"
    "b03004b2cc00859c20f8d077bf4acbced8ad46dd/"
    "pi-pico-2/RPI_PICO2-20260824-v1.29.0.uf2"
)
FIRMWARE_SHA256 = "6bfc5d110f293870f60150468dfeec8aec5323b57415a0b9a86e6c334e876e93"
CHIP_SOURCES = ("virtual-ina228", "virtual-tmp117")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def copy_sources(output: Path) -> None:
    for name in ("monitor_core.py",):
        shutil.copy2(SOURCE_DIR / name, output / name)
    for name in ("wokwi.toml", "diagram.json"):
        shutil.copy2(WOKWI_SOURCE_DIR / name, output / name)
    shutil.copy2(WOKWI_SOURCE_DIR / "wokwi_register_probe.py", output / "wokwi_register_probe.py")
    (output / "chips").mkdir()
    for name in CHIP_SOURCES:
        shutil.copy2(WOKWI_SOURCE_DIR / "chips" / f"{name}.chip.c", output / "chips" / f"{name}.chip.c")
        shutil.copy2(WOKWI_SOURCE_DIR / "chips" / f"{name}.chip.json", output / "chips" / f"{name}.chip.json")


def download_firmware(output: Path) -> Path:
    destination = output / FIRMWARE_NAME
    with urllib.request.urlopen(FIRMWARE_URL, timeout=120) as response, destination.open("wb") as target:
        shutil.copyfileobj(response, target)
    if sha256(destination) != FIRMWARE_SHA256:
        destination.unlink(missing_ok=True)
        raise RuntimeError("Pinned Pico 2 MicroPython UF2 SHA-256 mismatch.")
    return destination


def compile_chips(output: Path, wokwi_cli: str) -> None:
    for name in CHIP_SOURCES:
        source = output / "chips" / f"{name}.chip.c"
        wasm = output / "chips" / f"{name}.chip.wasm"
        subprocess.run([wokwi_cli, "chip", "compile", str(source), "-o", str(wasm)], check=True, cwd=ROOT)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="new output directory outside the repository")
    parser.add_argument("--wokwi-cli", default="wokwi-cli", help="Wokwi CLI executable, version 0.29.1 or compatible")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output directory already exists; choose a new path: {output}")
    if output.is_relative_to(ROOT):
        raise SystemExit("Keep generated Wokwi output outside the repository.")
    output.mkdir(parents=True)
    try:
        copy_sources(output)
        download_firmware(output)
        compile_chips(output, args.wokwi_cli)
    except Exception:
        shutil.rmtree(output, ignore_errors=True)
        raise
    print(f"Prepared software-only Wokwi bench at {output}")
    print("This bench does not verify physical cell absence, isolation, calibration, or safety.")
    print(
        "Run the raw-REPL register probe with: py -3.12 scripts/run-lifecycle-wokwi.py "
        f"--project {output} --wokwi-cli {args.wokwi_cli} --output <new-outside-repo-path>"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
