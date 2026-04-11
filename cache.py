import json
import time
from datetime import datetime
from pathlib import Path
from typing import Dict, Optional, Tuple

CACHE_DIR = Path.home() / ".agent-usage"
CACHE_FILE = CACHE_DIR / "cache.json"
API_LOG_FILE = CACHE_DIR / "api_calls.log"


def ensure_cache_dir():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)


def log_api_call(
    host: str,
    provider: str,
    reason: str,
    success: bool = True,
    error: Optional[str] = None,
):
    ensure_cache_dir()

    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    status = "OK" if success else "FAIL"
    log_entry = f"{timestamp} | {provider}@{host} | {reason} | {status}"
    if error:
        log_entry += f" | {error}"
    log_entry += "\n"

    with open(API_LOG_FILE, "a") as f:
        f.write(log_entry)


def get_api_log_lines(limit: int = 50) -> list:
    ensure_cache_dir()

    if not API_LOG_FILE.exists():
        return []

    try:
        with open(API_LOG_FILE) as f:
            lines = f.readlines()
        return lines[-limit:] if limit else lines
    except Exception:
        return []


def load_cache() -> Dict:
    ensure_cache_dir()

    if not CACHE_FILE.exists():
        return {"hosts": {}}

    try:
        with open(CACHE_FILE) as f:
            cache = json.load(f)

        if "hosts" not in cache:
            cache["hosts"] = {}

        return cache
    except Exception:
        return {"hosts": {}}


def save_cache(cache: Dict):
    ensure_cache_dir()

    with open(CACHE_FILE, "w") as f:
        json.dump(cache, f, indent=2)


def get_host_cache(cache: Dict, host: str) -> Dict:
    if host not in cache["hosts"]:
        cache["hosts"][host] = {"providers": {}}
    return cache["hosts"][host]


def get_provider_cache(cache: Dict, host: str, provider: str) -> Optional[Dict]:
    host_cache = get_host_cache(cache, host)
    return host_cache["providers"].get(provider)


def set_provider_cache(
    cache: Dict,
    host: str,
    provider: str,
    last_checked: int,
    cached_usage: Dict,
    session_state: Optional[Dict] = None,
):
    host_cache = get_host_cache(cache, host)
    host_cache["providers"][provider] = {
        "last_checked": last_checked,
        "cached_usage": cached_usage,
        "session_state": session_state,
    }


def should_call_api(
    cache_entry: Optional[Dict],
    ttl_seconds: int,
    now_ts: int,
    is_remote: bool,
    current_session_ts: Optional[int],
    min_api_interval: int = 60,
) -> Tuple[bool, bool, str]:
    if not cache_entry:
        return True, False, "no_cache"

    cached_usage = cache_entry.get("cached_usage")
    if not cached_usage:
        return True, False, "no_cached_usage"

    last_checked = cache_entry.get("last_checked", 0)
    time_since_last = now_ts - last_checked

    if time_since_last < min_api_interval:
        return False, True, "min_interval_hard_limit"

    limits_exceeded = cached_usage.get("limits_exceeded")
    if limits_exceeded:
        waiting = cached_usage.get("waiting_for_reset")
        if waiting:
            reset_ts = waiting.get("resets_at_ts", 0)
            if reset_ts > now_ts:
                return False, True, "waiting_for_reset"

    if time_since_last > ttl_seconds:
        return True, False, "ttl_expired"

    if is_remote:
        return False, True, "ttl_valid"

    cached_session_ts = None
    session_state = cache_entry.get("session_state")
    if session_state:
        cached_session_ts = session_state.get("newest_ts")

    if current_session_ts is None:
        return False, True, "ttl_valid"

    if cached_session_ts is None:
        return True, False, "no_cached_session_state"

    if current_session_ts > cached_session_ts:
        return True, False, "new_session_activity"

    return False, True, "ttl_valid"


def get_all_cached_usage(cache: Dict) -> Dict[str, Dict]:
    all_usage = {}

    for host, host_data in cache.get("hosts", {}).items():
        for provider, provider_data in host_data.get("providers", {}).items():
            key = f"{provider}@{host}"
            all_usage[key] = provider_data.get("cached_usage")

    return all_usage
