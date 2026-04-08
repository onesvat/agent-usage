#!/usr/bin/env python3
import argparse
import json
import sys
import time
from typing import List, Dict

from config import (
    load_config,
    get_hosts,
    get_providers_for_host,
    get_ttl,
    get_min_api_interval,
    get_ssh_alias,
    is_remote_host,
    create_default_config,
)
from cache import (
    load_cache,
    save_cache,
    get_provider_cache,
    set_provider_cache,
    should_call_api,
)
from session_monitor import get_session_newest_ts
from remote import fetch_remote_provider
from providers import (
    fetch_codex_usage,
    fetch_claude_usage,
    fetch_gemini_usage,
    fetch_antigravity_usage,
)
from providers.base import compute_status, LimitsExceeded

PROVIDER_FETCHERS = {
    "codex": fetch_codex_usage,
    "claude": fetch_claude_usage,
    "gemini": fetch_gemini_usage,
    "antigravity": fetch_antigravity_usage,
}


def check_provider(
    config: Dict, cache: Dict, host: str, provider: str, force_refresh: bool = False
) -> Dict:
    if provider not in PROVIDER_FETCHERS:
        return {
            "provider": provider,
            "host": host,
            "status": "error",
            "cache_hit": False,
            "cache_reason": "unknown_provider",
            "account": None,
            "usage": None,
            "limits_exceeded": None,
            "waiting_for_reset": None,
            "error": {
                "type": "unknown",
                "message": f"Unknown provider: {provider}",
                "recoverable": False,
            },
        }

    is_remote = is_remote_host(config, host)
    ttl_seconds = get_ttl(config)
    min_api_interval = get_min_api_interval(config)
    now_ts = int(time.time())

    current_session_ts = None
    if not is_remote:
        current_session_ts = get_session_newest_ts(provider)

    cache_entry = get_provider_cache(cache, host, provider)

    if not force_refresh:
        should_call, cache_hit, cache_reason = should_call_api(
            cache_entry,
            ttl_seconds,
            now_ts,
            is_remote,
            current_session_ts,
            min_api_interval,
        )

        if not should_call:
            cached_output = cache_entry["cached_usage"].copy()
            cached_output.pop("source", None)
            cached_output.pop("status", None)
            cached_output.pop("cache_hit", None)
            cached_output.pop("cache_reason", None)
            cached_output["host"] = host
            cached_output["cache_hit"] = cache_hit
            cached_output["cache_reason"] = cache_reason

            limits_exceeded = cached_output.get("limits_exceeded")
            if limits_exceeded:
                limits_obj = LimitsExceeded(
                    daily=limits_exceeded.get("daily", False),
                    weekly=limits_exceeded.get("weekly", False),
                )
            else:
                limits_obj = None

            cached_output["status"] = compute_status(
                cached_output.get("usage"), limits_obj, cached_output.get("error")
            )

            return cached_output

    if is_remote:
        ssh_alias = get_ssh_alias(config, host)
        output = fetch_remote_provider(host, ssh_alias, provider)
    else:
        fetcher = PROVIDER_FETCHERS[provider]
        output = fetcher(host=host).to_dict()

    output["status"] = compute_status(
        output.get("usage"),
        LimitsExceeded(
            daily=output.get("limits_exceeded", {}).get("daily", False),
            weekly=output.get("limits_exceeded", {}).get("weekly", False),
        )
        if output.get("limits_exceeded")
        else None,
        output.get("error"),
    )
    output["cache_hit"] = False
    output["cache_reason"] = "api_called"

    session_state = None
    if not is_remote and current_session_ts:
        session_state = {"newest_ts": current_session_ts}

    output_to_cache = output.copy()
    output_to_cache.pop("status", None)
    output_to_cache.pop("cache_hit", None)
    output_to_cache.pop("cache_reason", None)
    output_to_cache.pop("source", None)

    set_provider_cache(cache, host, provider, now_ts, output_to_cache, session_state)

    return output


def format_time_remaining(seconds: int) -> str:
    if seconds <= 0:
        return "now"

    days = int(seconds // 86400)
    hours = int((seconds % 86400) // 3600)
    minutes = int((seconds % 3600) // 60)

    parts = []
    if days > 0:
        parts.append(f"{days}d")
    if hours > 0:
        parts.append(f"{hours}h")
    if minutes > 0 and days == 0:
        parts.append(f"{minutes}m")

    return " ".join(parts) if parts else "now"


def format_datetime(ts: int) -> str:
    from datetime import datetime, timezone

    if not ts:
        return ""

    dt = datetime.fromtimestamp(ts, tz=timezone.utc)
    return dt.strftime("%Y-%m-%d %H:%M UTC")


def format_progress_bar(percent: float, width: int = 14) -> str:
    filled = int((percent / 100) * width)
    bar = "█" * filled + "░" * (width - filled)
    return bar


def format_limit_section(
    name: str, data: Optional[Dict], waiting: Optional[Dict], limit_type: str
) -> str:
    if not data:
        return ""

    percent = data.get("percent_left")
    if percent is None:
        return ""

    reset_ts = data.get("resets_at_ts", 0)
    now_ts = int(time.time())
    seconds_left = reset_ts - now_ts if reset_ts else 0

    lines = []

    bar = format_progress_bar(percent)
    lines.append(f"{name.ljust(8)} {bar} {percent:.0f}% left")

    if reset_ts:
        time_str = format_time_remaining(seconds_left)
        date_str = format_datetime(reset_ts)
        lines.append(f"         Resets in {time_str} ({date_str})")

    if percent <= 0:
        lines.append(f"         🛑 LIMIT HIT")
    elif waiting and waiting.get("type") == limit_type:
        if percent < 20:
            lines.append(f"         ⚠️  WARNING")

    return "\n".join(lines)


def format_human_output(result: Dict, is_last: bool = False) -> str:
    provider = result.get("provider", "unknown").upper()
    host = result.get("host", "local")

    status = result.get("status", "unknown")
    waiting = result.get("waiting_for_reset")

    status_icon = ""
    status_text = status

    if status == "rate_limited":
        status_icon = "⚠️ "
        status_text = "RATE LIMITED"
        if waiting:
            limit_type = waiting.get("type", "")
            status_text = f"RATE LIMITED ({limit_type})"
    elif status == "active":
        status_icon = "✓ "
    elif status == "error":
        status_icon = "❌ "
        error = result.get("error")
        if error:
            error_type = error.get("type", "")
            status_text = f"ERROR ({error_type})"
    elif status == "unknown":
        status_icon = "❓ "

    lines = []
    lines.append(f"{provider} ({host})".ljust(20) + status_icon + status_text)
    lines.append("")

    usage = result.get("usage")

    if usage:
        session = usage.get("session")
        if session:
            session_str = format_limit_section("Session", session, waiting, "daily")
            if session_str:
                lines.append(session_str)

        weekly = usage.get("weekly")
        if weekly:
            weekly_str = format_limit_section("Weekly", weekly, waiting, "weekly")
            if weekly_str:
                lines.append(weekly_str)

        extra = usage.get("extra", {})
        model_quotas = extra.get("model_quotas", [])
        if model_quotas and not usage.get("session") and not usage.get("weekly"):
            lowest = min(model_quotas, key=lambda q: q.get("percent_left", 100))
            percent = lowest.get("percent_left")
            if percent is not None:
                bar = format_progress_bar(percent)
                lines.append(f"Usage    {bar} {percent:.0f}% left")

    if status == "error" and result.get("error"):
        error = result.get("error")
        lines.append(
            f"         {status_icon}Error: {error.get('message', 'Unknown error')}"
        )

    if not is_last:
        lines.append("")
        lines.append("─" * 40)
        lines.append("")

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(
        description="agent-usage - Monitor AI agent usage across hosts"
    )
    parser.add_argument("provider", nargs="?", help="Specific provider to check")
    parser.add_argument("--host", help="Specific host to check")
    parser.add_argument("--json", action="store_true", help="JSON output")
    parser.add_argument(
        "--refresh", action="store_true", help="Force API calls (ignore cache)"
    )
    parser.add_argument("--hosts", action="store_true", help="List configured hosts")
    parser.add_argument("--init", action="store_true", help="Create default config")
    args = parser.parse_args()

    if args.init:
        config_path = create_default_config()
        print(f"Created default config at: {config_path}")
        return

    config = load_config()

    if args.hosts:
        hosts = get_hosts(config)
        for host in hosts:
            providers = get_providers_for_host(config, host)
            ssh_alias = get_ssh_alias(config, host)
            remote_marker = f" (ssh: {ssh_alias})" if ssh_alias else ""
            print(f"{host}{remote_marker}: {', '.join(providers)}")
        return

    cache = load_cache()

    hosts_to_check = [args.host] if args.host else get_hosts(config)

    providers_to_check = None
    if args.provider:
        providers_to_check = [args.provider.lower()]

    results = []

    for host in hosts_to_check:
        host_providers = get_providers_for_host(config, host)

        if providers_to_check:
            host_providers = [p for p in host_providers if p in providers_to_check]

        for provider in host_providers:
            result = check_provider(config, cache, host, provider, args.refresh)
            results.append(result)

    save_cache(cache)

    if args.json:
        print(json.dumps(results, indent=2))
    else:
        for i, result in enumerate(results):
            is_last = i == len(results) - 1
            print(format_human_output(result, is_last))


if __name__ == "__main__":
    main()
