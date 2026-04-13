import tomllib
from pathlib import Path
from typing import Dict, List, Optional

CONFIG_DIR = Path.home() / ".agent-usage"
CONFIG_FILE = CONFIG_DIR / "config.toml"

DEFAULT_CONFIG = {
    "hosts": {"local": {"providers": ["codex", "claude", "gemini"]}},
    "cache": {"ttl_minutes": 30, "min_api_interval_seconds": 300},
    "defaults": {"providers": ["codex", "claude", "gemini"]},
    "extension": {
        "refresh_minutes": 10,
        "initials": {
            "claude": "CL",
            "gemini": "GE",
            "codex": "CO",
        }
    }
}


def ensure_config_dir():
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)


def load_config() -> Dict:
    ensure_config_dir()

    if not CONFIG_FILE.exists():
        return DEFAULT_CONFIG

    try:
        with open(CONFIG_FILE, "rb") as f:
            config = tomllib.load(f)

        # Merge with defaults
        if "hosts" not in config:
            config["hosts"] = DEFAULT_CONFIG["hosts"]
        if "cache" not in config:
            config["cache"] = DEFAULT_CONFIG["cache"]
        if "defaults" not in config:
            config["defaults"] = DEFAULT_CONFIG["defaults"]
        if "extension" not in config:
            config["extension"] = DEFAULT_CONFIG["extension"]
        else:
            if "refresh_minutes" not in config["extension"]:
                config["extension"]["refresh_minutes"] = DEFAULT_CONFIG["extension"]["refresh_minutes"]
            if "initials" not in config["extension"]:
                config["extension"]["initials"] = DEFAULT_CONFIG["extension"]["initials"]

        return config
    except Exception:
        return DEFAULT_CONFIG


def get_hosts(config: Dict) -> List[str]:
    return list(config.get("hosts", {}).keys())


def get_providers_for_host(config: Dict, host: str) -> List[str]:
    host_config = config.get("hosts", {}).get(host, {})
    return host_config.get("providers", config.get("defaults", {}).get("providers", []))


def get_ttl(config: Dict) -> int:
    ttl_minutes = config.get("cache", {}).get("ttl_minutes", 30)
    return ttl_minutes * 60


def get_min_api_interval(config: Dict) -> int:
    return config.get("cache", {}).get("min_api_interval_seconds", 60)


def get_ssh_alias(config: Dict, host: str) -> Optional[str]:
    host_config = config.get("hosts", {}).get(host, {})
    return host_config.get("ssh_alias")


def is_remote_host(config: Dict, host: str) -> bool:
    return get_ssh_alias(config, host) is not None


def create_default_config():
    ensure_config_dir()

    config_content = """# agent-usage Configuration

[hosts.local]
providers = ["codex", "claude", "gemini"]

# Example remote host configuration:
# [hosts.htpc]
# ssh_alias = "htpc"
# providers = ["codex", "claude"]

[cache]
ttl_minutes = 30
# Minimum seconds between API calls (prevents rate limits from frequent polls)
min_api_interval_seconds = 300

[defaults]
providers = ["codex", "claude", "gemini"]

[extension]
# GNOME Extension refresh interval in minutes
refresh_minutes = 10

# Initials for the taskbar (provider name to string)
# Host-specific overrides can use quoted "provider@host" keys.
[extension.initials]
claude = "CL"
gemini = "GE"
codex = "CO"
"""

    with open(CONFIG_FILE, "w") as f:
        f.write(config_content)

    return CONFIG_FILE
