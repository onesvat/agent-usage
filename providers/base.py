from dataclasses import dataclass, asdict, field
from typing import Optional, Dict, Any
import time
from datetime import datetime


@dataclass
class UsageWindow:
    percent_left: Optional[float] = None
    resets_at: Optional[str] = None
    resets_at_ts: Optional[int] = None
    resets_in: Optional[str] = None


@dataclass
class AccountInfo:
    email: Optional[str] = None
    plan: Optional[str] = None


@dataclass
class LimitsExceeded:
    daily: bool = False
    weekly: bool = False


@dataclass
class WaitingForReset:
    type: str = ""
    resets_at_ts: int = 0
    time_left_seconds: int = 0
    time_left_human: str = ""


@dataclass
class ProviderOutput:
    provider: str
    host: str = "local"
    account: Optional[AccountInfo] = None
    usage: Optional[Dict[str, Any]] = None
    limits_exceeded: Optional[LimitsExceeded] = None
    waiting_for_reset: Optional[WaitingForReset] = None
    error: Optional[Dict[str, Any]] = None

    def to_dict(self) -> Dict[str, Any]:
        result = {
            "provider": self.provider,
            "host": self.host,
        }

        if self.account:
            result["account"] = asdict(self.account)
        else:
            result["account"] = None

        result["usage"] = self.usage
        result["limits_exceeded"] = (
            asdict(self.limits_exceeded) if self.limits_exceeded else None
        )
        result["waiting_for_reset"] = (
            asdict(self.waiting_for_reset) if self.waiting_for_reset else None
        )
        result["error"] = self.error

        return result


def compute_status(
    usage: Optional[Dict[str, Any]],
    limits_exceeded: Optional[LimitsExceeded],
    error: Optional[Dict[str, Any]],
) -> str:
    if error:
        return "error"

    if limits_exceeded:
        if limits_exceeded.daily or limits_exceeded.weekly:
            return "rate_limited"

    if usage:
        return "active"

    return "unknown"


def format_time_left(seconds: int) -> str:
    if seconds <= 0:
        return "now"

    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)

    if hours > 24:
        days = hours // 24
        return f"{days}d {hours % 24}h"
    elif hours > 0:
        return f"{hours}h {minutes}m"
    else:
        return f"{minutes}m"


def iso_to_unix(iso_string: str) -> int:
    if not iso_string:
        return 0

    try:
        if iso_string.endswith("Z"):
            iso_string = iso_string[:-1] + "+00:00"
        dt = datetime.fromisoformat(iso_string)
        return int(dt.timestamp())
    except:
        return 0


def unix_to_iso(unix_ts: int) -> str:
    if not unix_ts:
        return ""
    dt = datetime.utcfromtimestamp(unix_ts)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def calculate_percent_left(used_percent: Optional[float]) -> Optional[float]:
    if used_percent is None:
        return None
    return max(0.0, 100.0 - used_percent)


def detect_limits_exceeded(usage: Optional[Dict[str, Any]]) -> LimitsExceeded:
    if not usage:
        return LimitsExceeded()

    daily = False
    weekly = False

    session = usage.get("session")
    if session:
        percent = session.get("percent_left")
        if percent is not None and percent <= 0:
            daily = True

    weekly_window = usage.get("weekly")
    if weekly_window:
        percent = weekly_window.get("percent_left")
        if percent is not None and percent <= 0:
            weekly = True

    return LimitsExceeded(daily=daily, weekly=weekly)


def create_waiting_for_reset(
    usage: Dict[str, Any], now_ts: int
) -> Optional[WaitingForReset]:
    limits = detect_limits_exceeded(usage)

    if limits.daily and usage.get("session"):
        reset_ts = usage["session"].get("resets_at_ts", 0)
        if reset_ts > now_ts:
            seconds_left = reset_ts - now_ts
            return WaitingForReset(
                type="daily",
                resets_at_ts=reset_ts,
                time_left_seconds=seconds_left,
                time_left_human=format_time_left(seconds_left),
            )

    if limits.weekly and usage.get("weekly"):
        reset_ts = usage["weekly"].get("resets_at_ts", 0)
        if reset_ts > now_ts:
            seconds_left = reset_ts - now_ts
            return WaitingForReset(
                type="weekly",
                resets_at_ts=reset_ts,
                time_left_seconds=seconds_left,
                time_left_human=format_time_left(seconds_left),
            )

    return None


def create_error_output(
    provider: str, host: str, error_type: str, message: str, recoverable: bool = True
) -> ProviderOutput:
    return ProviderOutput(
        provider=provider,
        host=host,
        account=None,
        usage=None,
        limits_exceeded=None,
        waiting_for_reset=None,
        error={"type": error_type, "message": message, "recoverable": recoverable},
    )
