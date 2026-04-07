import os
from pathlib import Path
from typing import Optional, Dict, Callable

SESSION_PATHS: Dict[str, Dict[str, any]] = {
    "codex": {
        "base": Path.home() / ".codex" / "sessions",
        "pattern": "**/*.jsonl",
    },
    "claude": {
        "base": Path.home() / ".claude" / "projects",
        "pattern": "**/*.jsonl",
    },
    "gemini": {
        "base": Path.home() / ".gemini" / "tmp",
        "pattern": "*/chats/*.json",
    },
}


def get_newest_file_ts(base_path: Path, pattern: str) -> Optional[int]:
    if not base_path.exists():
        return None

    try:
        files = list(base_path.glob(pattern))
        if not files:
            return None

        newest_file = max(files, key=lambda f: os.path.getmtime(f))
        newest_ts = int(os.path.getmtime(newest_file))

        return newest_ts
    except Exception:
        return None


def get_session_newest_ts(provider: str) -> Optional[int]:
    if provider not in SESSION_PATHS:
        return None

    config = SESSION_PATHS[provider]
    return get_newest_file_ts(config["base"], config["pattern"])


def get_all_session_states() -> Dict[str, Optional[int]]:
    states = {}
    for provider in SESSION_PATHS:
        states[provider] = get_session_newest_ts(provider)
    return states


def has_new_session_activity(
    cached_ts: Optional[int], current_ts: Optional[int]
) -> bool:
    if cached_ts is None and current_ts is not None:
        return True
    if cached_ts is not None and current_ts is not None:
        return current_ts > cached_ts
    return False
