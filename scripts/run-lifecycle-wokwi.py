"""Run the shared register diagnostic on Wokwi's Pico 2 through RFC2217."""

from __future__ import annotations

import argparse
import ast
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import tomllib
import time


ROOT = Path(__file__).resolve().parents[1]
EXPECTED_FIRMWARE_SHA256 = "6bfc5d110f293870f60150468dfeec8aec5323b57415a0b9a86e6c334e876e93"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, required=True, help="prepared Wokwi output directory")
    parser.add_argument("--wokwi-cli", required=True, help="pinned Wokwi CLI executable")
    parser.add_argument("--output", type=Path, required=True, help="new diagnostics JSON report outside the repository")
    parser.add_argument("--timeout-seconds", type=float, default=60.0)
    args = parser.parse_args()

    project = args.project.resolve()
    output_path = args.output.resolve()
    serial_log = output_path.with_name(f"{output_path.stem}.wokwi-serial.log")
    if (not args.timeout_seconds > 0 or not (project / "wokwi.toml").is_file() or
            output_path.exists() or serial_log.exists() or output_path.is_relative_to(ROOT) or
            output_path.is_relative_to(project) or serial_log.is_relative_to(project)):
        parser.error("project must be prepared; diagnostics output must be new and outside the project and repository")
    firmware = project / "RPI_PICO2-20260824-v1.29.0.uf2"
    required_project_files = (
        firmware,
        project / "monitor_core.py",
        project / "wokwi_register_probe.py",
        project / "chips" / "virtual-ina228.chip.wasm",
        project / "chips" / "virtual-tmp117.chip.wasm",
    )
    if any(not project_file.is_file() for project_file in required_project_files):
        parser.error("prepared Wokwi firmware, shared core, probe, or custom chips are missing")
    if sha256_file(firmware) != EXPECTED_FIRMWARE_SHA256:
        parser.error("prepared Pico 2 UF2 does not match its pinned SHA-256")
    if not os.environ.get("WOKWI_CLI_TOKEN"):
        parser.error("WOKWI_CLI_TOKEN is required for hosted Wokwi simulation")
    try:
        with (project / "wokwi.toml").open("rb") as config_file:
            config = tomllib.load(config_file)
        rfc2217_port = config["wokwi"]["rfc2217ServerPort"]
    except (KeyError, tomllib.TOMLDecodeError) as error:
        parser.error(f"prepared Wokwi project has an invalid RFC2217 configuration: {error}")
    if isinstance(rfc2217_port, bool) or not isinstance(rfc2217_port, int) or not 1 <= rfc2217_port <= 65535:
        parser.error("prepared Wokwi RFC2217 port must be an integer from 1 through 65535")

    wokwi_cli = shutil.which(args.wokwi_cli)
    if wokwi_cli is None:
        parser.error(f"Wokwi CLI executable was not found: {args.wokwi_cli}")
    cli_version = subprocess.run(
        [wokwi_cli, "--short-version"], capture_output=True, text=True, check=False, timeout=10
    )
    if cli_version.returncode != 0 or not cli_version.stdout.strip().startswith("0.29.1 "):
        parser.error("Wokwi CLI 0.29.1 is required for this prepared bench")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    command = [
        wokwi_cli,
        str(project),
        "--timeout",
        str(int((args.timeout_seconds + 10) * 1000)),
        "--serial-log-file",
        str(serial_log),
    ]
    simulation = subprocess.Popen(command, cwd=project)
    probe_script: Path | None = None
    try:
        wait_for_rfc2217(args.timeout_seconds, simulation, rfc2217_port)
        probe_source = compose_probe_source(project / "monitor_core.py", project / "wokwi_register_probe.py")
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="\n", suffix=".py", prefix="ecocoin-wokwi-probe-",
            dir=project, delete=False,
        ) as temporary_probe:
            probe_script = Path(temporary_probe.name)
            temporary_probe.write(probe_source)
        if probe_script.stat().st_size > 16_384:
            raise RuntimeError("Wokwi diagnostic REPL script unexpectedly exceeds its 16 KiB safety limit.")
        probe = subprocess.run(
            [
                sys.executable,
                "-m",
                "mpremote",
                "connect",
                f"port:rfc2217://127.0.0.1:{rfc2217_port}",
                "run",
                str(probe_script),
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
            timeout=args.timeout_seconds,
        )
        if probe.returncode != 0:
            sys.stderr.write(probe.stderr)
            sys.stderr.write(probe.stdout)
            raise RuntimeError("Wokwi Pico raw-REPL register probe failed.")
        response = None
        for line in probe.stdout.splitlines():
            try:
                candidate = json.loads(line)
            except json.JSONDecodeError:
                continue
            if (isinstance(candidate, dict) and
                    candidate.get("schema") == "ecocoin.lab-monitor-commissioning.v0.1"):
                response = candidate
        if response is None:
            raise RuntimeError("Wokwi Pico did not return a commissioning diagnostic response.")
        validate_wokwi_response(response)
        serial_output = serial_log.read_text(encoding="utf-8", errors="replace")
        response["virtualIntegration"] = {
            "classification": "software-only virtual-device integration; no physical or metrology result",
            "simulator": "Wokwi CLI",
            "simulatorVersion": cli_version.stdout.strip(),
            "firmware": firmware.name,
            "firmwareSha256": sha256_file(firmware),
            "sharedDiagnostic": "monitor_core.inspect_sensor_chain and monitor_core.validate_diagnostic_response",
            "bootFilesystemErrorObserved": "OSError: 28" in serial_output,
        }
        with output_path.open("x", encoding="utf-8", newline="\n") as report:
            json.dump(response, report, indent=2, sort_keys=True)
            report.write("\n")
        print(f"Wokwi virtual-register probe passed: {output_path}")
        print("Classification: virtual firmware/I2C integration only; not physical or metrology evidence.")
        return 0
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(f"Wokwi virtual integration failed: {error}", file=sys.stderr)
        return 1
    finally:
        if probe_script is not None:
            probe_script.unlink(missing_ok=True)
        if simulation.poll() is None:
            simulation.terminate()
            try:
                simulation.wait(timeout=5)
            except subprocess.TimeoutExpired:
                simulation.kill()
                simulation.wait()


def compose_probe_source(monitor_core_path: Path, probe_entrypoint_path: Path) -> str:
    tree = ast.parse(monitor_core_path.read_text(encoding="utf-8"), filename=str(monitor_core_path))
    constant_names = {
        "INA228_CONFIG_REGISTER",
        "INA228_ADC_CONFIG_REGISTER",
        "INA228_DIAG_ALRT_REGISTER",
        "INA228_DEVICE_ID_REGISTER",
        "INA228_EXPECTED_DEVICE_ID",
        "INA228_EXPECTED_CONFIG",
        "INA228_EXPECTED_ADC_CONFIG",
        "INA228_HEALTHY_MEMORY_MASK",
        "INA228_CONVERSION_READY_MASK",
        "INA228_DIAGNOSTIC_FAULT_MASK",
        "TMP117_ID_REGISTER",
        "TMP117_EXPECTED_ID",
    }
    function_names = {"inspect_sensor_chain", "validate_diagnostic_response"}
    shared_nodes = []
    found_constants: set[str] = set()
    found_functions: set[str] = set()
    for node in tree.body:
        if isinstance(node, ast.Assign):
            names = {target.id for target in node.targets if isinstance(target, ast.Name)}
            selected_names = names & constant_names
            if selected_names:
                shared_nodes.append(node)
                found_constants.update(selected_names)
        elif isinstance(node, ast.FunctionDef) and node.name in function_names:
            shared_nodes.append(node)
            found_functions.add(node.name)
    if found_constants != constant_names or found_functions != function_names:
        raise RuntimeError("Could not assemble the shared Wokwi register-diagnostic routines.")

    shared_source = ast.unparse(ast.Module(body=shared_nodes, type_ignores=[]))
    probe_entrypoint = probe_entrypoint_path.read_text(encoding="utf-8")
    return f"{shared_source}\n\n{probe_entrypoint}"


def sha256_file(file_path: Path) -> str:
    from hashlib import sha256

    return sha256(file_path.read_bytes()).hexdigest()


def wait_for_rfc2217(timeout_seconds: float, simulation: subprocess.Popen, port: int) -> None:
    deadline = time.monotonic() + timeout_seconds
    last_error = "no response"
    while time.monotonic() < deadline:
        if simulation.poll() is not None:
            raise RuntimeError(f"Wokwi CLI exited before RFC2217 was ready (exit {simulation.returncode}).")
        remaining = max(0.5, min(3.0, deadline - time.monotonic()))
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=remaining):
                return
        except OSError as error:
            last_error = str(error)
        time.sleep(0.25)
    raise TimeoutError(f"Wokwi RFC2217 MicroPython REPL did not become ready: {last_error}")


def validate_wokwi_response(response: dict) -> None:
    expected_schema = "ecocoin.lab-monitor-commissioning.v0.1"
    expected_classification = "no-cell commissioning; no measured current, voltage, temperature, or capacity result"
    if (response.get("schema") != expected_schema or response.get("fault") is not None or
            response.get("classification") != expected_classification or response.get("utc") is not None or
            response.get("stage") != "operator_marked" or
            isinstance(response.get("sequence"), bool) or not isinstance(response.get("sequence"), int) or response["sequence"] != 0 or
            isinstance(response.get("monotonicUs"), bool) or not isinstance(response.get("monotonicUs"), int) or response["monotonicUs"] != 0 or
            not isinstance(response.get("runId"), str) or not response["runId"]):
        raise RuntimeError("Wokwi diagnostic response has an unexpected schema or fault.")
    for field in ("measurementProduced", "procedureApproved", "isolationVerified", "cellConnectionVerified"):
        if response.get(field) is not False:
            raise RuntimeError(f"Wokwi diagnostic response falsely claims {field}.")
    result = response.get("result")
    if not isinstance(result, dict):
        raise RuntimeError("Wokwi diagnostic response does not contain a result object.")
    expected_values = {
        "mode": "register-diagnostics-only",
        "ina228DeviceId": 0x2281,
        "cellTmp117DeviceId": 0x0117,
        "ina228Configuration": 0,
        "ina228AdcConfiguration": 0x7B68,
        "conversionReadyObserved": True,
        "measurementProduced": False,
        "currentScaleConfigured": False,
        "isolationVerified": False,
        "cellConnectionVerified": False,
        "procedureApproved": False,
    }
    for field, expected in expected_values.items():
        if result.get(field) != expected:
            if expected is False:
                raise RuntimeError(f"Wokwi diagnostic response falsely claims {field}.")
            raise RuntimeError(f"Wokwi diagnostic field {field} did not match its expected register-only value.")
    addresses = result.get("i2cAddresses")
    if (not isinstance(addresses, list) or
            any(isinstance(address, bool) or not isinstance(address, int) for address in addresses) or
            addresses != [0x41, 0x48, 0x49]):
        raise RuntimeError("Wokwi diagnostic address scan does not match the three expected virtual devices.")
    status = result.get("ina228Status")
    if isinstance(status, bool) or not isinstance(status, int) or status != 0x0003:
        raise RuntimeError("Wokwi INA228 status did not match the healthy virtual-register value 0x0003.")
    if result.get("ambientTmp117DeviceId") != 0x0117:
        raise RuntimeError("Wokwi diagnostic result is missing the ambient TMP117 identity check.")


if __name__ == "__main__":
    raise SystemExit(main())
