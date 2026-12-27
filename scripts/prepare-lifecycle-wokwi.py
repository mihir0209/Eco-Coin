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
import struct
import subprocess
import time
import urllib.error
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
COMPOSITE_FIRMWARE_NAME = "RPI_PICO2-20260824-v1.29.0-ecocoin-littlefs.uf2"
LITTLEFS_OFFSET = 0x10100000
LITTLEFS_SIZE = 3 * 1024 * 1024
UF2_MAGIC_START0 = 0x0A324655
UF2_MAGIC_START1 = 0x9E5D5157
UF2_MAGIC_END = 0x0AB16F30
UF2_FLAG_FAMILY_ID_PRESENT = 0x00002000
UF2_FAMILY_RP2XXX_DATA = 0xE48BFF58
UF2_BLOCK_SIZE = 512
UF2_PAYLOAD_SIZE = 256
CHIP_SOURCES = ("virtual-ina228", "virtual-tmp117")
UF2_FAMILY_RP2350_ABSOLUTE = 0xE48BFF57
UF2_FAMILY_RP2350_ARM_S = 0xE48BFF59


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def copy_sources(output: Path) -> None:
    for name in ("monitor_core.py", "device_logger.py", "logger_output.py", "main.py"):
        shutil.copy2(SOURCE_DIR / name, output / name)
    for name in ("wokwi.toml", "diagram.json"):
        shutil.copy2(WOKWI_SOURCE_DIR / name, output / name)
    (output / "chips").mkdir()
    for name in CHIP_SOURCES:
        shutil.copy2(WOKWI_SOURCE_DIR / "chips" / f"{name}.chip.c", output / "chips" / f"{name}.chip.c")
        shutil.copy2(WOKWI_SOURCE_DIR / "chips" / f"{name}.chip.json", output / "chips" / f"{name}.chip.json")


def download_firmware(output: Path) -> Path:
    destination = output / FIRMWARE_NAME
    temporary = destination.with_suffix(destination.suffix + ".download")
    last_error: Exception | None = None
    for attempt in range(5):
        try:
            request = urllib.request.Request(
                FIRMWARE_URL,
                headers={"Accept": "application/octet-stream", "User-Agent": "Eco-Coin-lifecycle-wokwi-preparer/1.0"},
            )
            with urllib.request.urlopen(request, timeout=120) as response, temporary.open("wb") as target:
                shutil.copyfileobj(response, target)
            if sha256(temporary) != FIRMWARE_SHA256:
                temporary.unlink(missing_ok=True)
                raise RuntimeError("Pinned Pico 2 MicroPython UF2 SHA-256 mismatch.")
            temporary.replace(destination)
            return destination
        except urllib.error.HTTPError as error:
            temporary.unlink(missing_ok=True)
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                raise
            last_error = error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            temporary.unlink(missing_ok=True)
            if attempt == 4:
                raise
            last_error = error
        time.sleep(min(2**attempt, 8))
    raise RuntimeError(f"Could not download the pinned Pico 2 firmware: {last_error}")


def build_littlefs_image(project: Path) -> bytes:
    try:
        from littlefs import LittleFS
    except ImportError as error:
        raise RuntimeError("Install the hash-pinned lifecycle Wokwi filesystem requirements before preparation.") from error

    filesystem = LittleFS(
        block_size=4096,
        block_count=LITTLEFS_SIZE // 4096,
        read_size=16,
        prog_size=256,
        lookahead_size=32,
    )
    for source in sorted(project.iterdir()):
        if source.is_file() and source.name in ("main.py", "device_logger.py", "logger_output.py", "monitor_core.py"):
            with filesystem.open(source.name, "wb") as target:
                target.write(source.read_bytes())
    return bytes(filesystem.context.buffer)


def encode_uf2_block(payload: bytes, address: int, number: int, total: int, family: int) -> bytes:
    if len(payload) != UF2_PAYLOAD_SIZE:
        raise ValueError("UF2 payload must be exactly 256 bytes.")
    header = struct.pack(
        "<8I",
        UF2_MAGIC_START0,
        UF2_MAGIC_START1,
        UF2_FLAG_FAMILY_ID_PRESENT,
        address,
        UF2_PAYLOAD_SIZE,
        number,
        total,
        family,
    )
    return header + payload + bytes(UF2_BLOCK_SIZE - len(header) - len(payload) - 4) + struct.pack("<I", UF2_MAGIC_END)


def build_preloaded_firmware(base_firmware: Path, project: Path) -> Path:
    image = build_littlefs_image(project)
    if len(image) != LITTLEFS_SIZE:
        raise RuntimeError("Generated Pico 2 LittleFS image does not match the reserved 3 MiB region.")
    raw_firmware = base_firmware.read_bytes()
    if len(raw_firmware) % UF2_BLOCK_SIZE:
        raise RuntimeError("Pinned Pico 2 UF2 length is not aligned to 512-byte blocks.")
    original_blocks = [raw_firmware[index:index + UF2_BLOCK_SIZE]
                       for index in range(0, len(raw_firmware), UF2_BLOCK_SIZE)]
    for block in original_blocks:
        first, second, _flags, address, payload_size, _number, _total, family = struct.unpack_from("<8I", block)
        end_magic = struct.unpack_from("<I", block, UF2_BLOCK_SIZE - 4)[0]
        if first != UF2_MAGIC_START0 or second != UF2_MAGIC_START1 or end_magic != UF2_MAGIC_END:
            raise RuntimeError("Pinned Pico 2 firmware contains an invalid UF2 block.")
        if payload_size != UF2_PAYLOAD_SIZE:
            raise RuntimeError("Pinned Pico 2 firmware contains a non-256-byte UF2 flash page.")
        if LITTLEFS_OFFSET <= address < LITTLEFS_OFFSET + LITTLEFS_SIZE:
            raise RuntimeError("Pinned Pico 2 firmware overlaps the reserved LittleFS region.")
        if family not in (UF2_FAMILY_RP2350_ARM_S, UF2_FAMILY_RP2350_ABSOLUTE):
            raise RuntimeError("Pinned Pico 2 firmware does not target the RP2350 secure ARM UF2 family.")

    filesystem_pages = []
    erased_page = bytes((0xFF,)) * UF2_PAYLOAD_SIZE
    for offset in range(0, len(image), UF2_PAYLOAD_SIZE):
        page = image[offset:offset + UF2_PAYLOAD_SIZE]
        if page != erased_page:
            filesystem_pages.append((LITTLEFS_OFFSET + offset, page))
    output_blocks = list(original_blocks)
    filesystem_blocks = len(filesystem_pages)
    for number, (address, page) in enumerate(filesystem_pages):
        output_blocks.append(encode_uf2_block(page, address, number, filesystem_blocks, UF2_FAMILY_RP2XXX_DATA))

    composite = project / COMPOSITE_FIRMWARE_NAME
    temporary = composite.with_suffix(composite.suffix + ".tmp")
    with temporary.open("wb") as target:
        for block in output_blocks:
            target.write(block)
    temporary.replace(composite)
    return composite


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
        base_firmware = download_firmware(output)
        composite_firmware = build_preloaded_firmware(base_firmware, output)
        compile_chips(output, args.wokwi_cli)
    except Exception:
        shutil.rmtree(output, ignore_errors=True)
        raise
    print(f"Prepared software-only Wokwi bench at {output}")
    print(f"Preformatted Pico 2 filesystem firmware: {composite_firmware.name} ({composite_firmware.stat().st_size} bytes)")
    print("This bench does not verify physical cell absence, isolation, calibration, or safety.")
    print(
        "Run the startup logger diagnostic with: py -3.12 scripts/run-lifecycle-wokwi.py "
        f"--project {output} --wokwi-cli {args.wokwi_cli} --output <new-outside-repo-path>"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
