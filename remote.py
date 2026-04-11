import subprocess
import json
from pathlib import Path
from typing import Dict, Optional

REMOTE_DIR = "/tmp/agent_usage"
SCRIPT_DIR = Path(__file__).parent / "providers"

SSH_TIMEOUT = 10
SCP_TIMEOUT = 15
EXEC_TIMEOUT = 30


def fetch_remote_provider(host: str, ssh_alias: str, provider: str) -> Dict:
    script_path = SCRIPT_DIR / f"{provider}.py"

    if not script_path.exists():
        return {
            "provider": provider,
            "host": host,
            "source": None,
            "error": {
                "type": "config_error",
                "message": f"Provider script not found: {provider}",
                "recoverable": False,
            },
        }

    try:
        subprocess.run(
            [
                "ssh",
                "-o",
                f"ConnectTimeout={SSH_TIMEOUT}",
                ssh_alias,
                f"mkdir -p {REMOTE_DIR}",
            ],
            timeout=SSH_TIMEOUT,
            check=False,
        )

        base_path = SCRIPT_DIR / "base.py"
        token_tracker_path = Path(__file__).parent / "token_tracker.py"

        files_to_copy = [script_path, base_path, token_tracker_path]

        for file_path in files_to_copy:
            if file_path.exists():
                subprocess.run(
                    [
                        "scp",
                        "-o",
                        f"ConnectTimeout={SSH_TIMEOUT}",
                        str(file_path),
                        f"{ssh_alias}:{REMOTE_DIR}/",
                    ],
                    timeout=SCP_TIMEOUT,
                    check=True,
                )

        result = subprocess.run(
            [
                "ssh",
                "-o",
                f"ConnectTimeout={SSH_TIMEOUT}",
                ssh_alias,
                f"python3 {REMOTE_DIR}/{provider}.py --json",
            ],
            capture_output=True,
            text=True,
            timeout=EXEC_TIMEOUT,
        )

        if result.returncode != 0:
            return {
                "provider": provider,
                "host": host,
                "source": None,
                "error": {
                    "type": "connection_failed",
                    "message": result.stderr.strip() or "SSH execution failed",
                    "recoverable": True,
                },
            }

        output = json.loads(result.stdout.strip())
        output["host"] = host
        return output

    except subprocess.TimeoutExpired:
        return {
            "provider": provider,
            "host": host,
            "source": None,
            "error": {
                "type": "connection_failed",
                "message": "SSH timeout",
                "recoverable": True,
            },
        }
    except json.JSONDecodeError as e:
        return {
            "provider": provider,
            "host": host,
            "source": None,
            "error": {
                "type": "unknown",
                "message": f"Failed to parse JSON: {e}",
                "recoverable": False,
            },
        }
    except FileNotFoundError:
        return {
            "provider": provider,
            "host": host,
            "source": None,
            "error": {
                "type": "connection_failed",
                "message": f"SSH not found or host unreachable: {ssh_alias}",
                "recoverable": True,
            },
        }
    except Exception as e:
        return {
            "provider": provider,
            "host": host,
            "source": None,
            "error": {
                "type": "unknown",
                "message": str(e),
                "recoverable": False,
            },
        }
