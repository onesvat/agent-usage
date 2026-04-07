#!/usr/bin/env python3
"""
Claude usage fetcher via OAuth API.

Uses credentials from ~/.claude/.credentials.json to call the usage API.
Reports token expiry without auto-refresh - run `claude` manually to refresh.

API endpoint: GET https://api.anthropic.com/api/oauth/usage
Headers:
  - Authorization: Bearer <access_token>
  - anthropic-beta: oauth-2025-04-20
"""

import json
import time
import urllib.request
import urllib.error
from dataclasses import dataclass, asdict
from typing import Optional
from pathlib import Path


@dataclass
class UsageWindow:
    used_percent: Optional[float] = None
    limit: Optional[int] = None
    remaining: Optional[int] = None
    resets_at: Optional[str] = None


@dataclass
class ExtraUsage:
    is_enabled: Optional[bool] = None
    monthly_limit: Optional[int] = None
    used_credits: Optional[float] = None
    utilization: Optional[float] = None


@dataclass
class ClaudeUsage:
    session: Optional[UsageWindow] = None
    weekly: Optional[UsageWindow] = None
    weekly_sonnet: Optional[UsageWindow] = None
    weekly_opus: Optional[UsageWindow] = None
    extra_usage: Optional[ExtraUsage] = None
    plan: Optional[str] = None
    raw_response: Optional[dict] = None
    error: Optional[str] = None


def load_credentials() -> dict:
    """Load Claude credentials from file."""
    creds_path = Path.home() / ".claude" / ".credentials.json"

    if not creds_path.exists():
        raise FileNotFoundError(f"No credentials found at {creds_path}")

    with open(creds_path) as f:
        return json.load(f)


def parse_window(data: dict) -> UsageWindow:
    """Parse a usage window from API response."""
    window = UsageWindow()
    if data is None:
        return window
    if "utilization" in data:
        window.used_percent = data["utilization"]
    if "used" in data and "limit" in data:
        window.used_percent = (
            (data["used"] / data["limit"]) * 100 if data["limit"] > 0 else 0
        )
        window.limit = data.get("limit")
        window.remaining = data.get("limit", 0) - data.get("used", 0)
    if "resets_at" in data:
        window.resets_at = data["resets_at"]
    return window


def fetch_usage_api() -> ClaudeUsage:
    """Fetch Claude usage via OAuth API."""
    usage = ClaudeUsage()

    try:
        creds = load_credentials()
        oauth = creds.get("claudeAiOauth", {})
        access_token = oauth.get("accessToken")

        if not access_token:
            raise ValueError("No access token in credentials")

        # Check if token is expired - report without auto-refresh
        expires_at = oauth.get("expiresAt", 0)
        if expires_at and expires_at < time.time() * 1000:
            usage.error = "Token expired - run 'claude' to refresh"
            return usage

        # Get plan info
        usage.plan = oauth.get("subscriptionType")

        # Call usage API
        url = "https://api.anthropic.com/api/oauth/usage"
        headers = {
            "Authorization": f"Bearer {access_token}",
            "anthropic-beta": "oauth-2025-04-20",
        }

        req = urllib.request.Request(url, headers=headers, method="GET")

        with urllib.request.urlopen(req, timeout=15) as response:
            data = json.loads(response.read().decode())

        usage.raw_response = data

        # Parse usage windows
        if "five_hour" in data:
            usage.session = parse_window(data["five_hour"])

        if "seven_day" in data:
            usage.weekly = parse_window(data["seven_day"])

        if "seven_day_sonnet" in data:
            usage.weekly_sonnet = parse_window(data["seven_day_sonnet"])

        if "seven_day_opus" in data:
            usage.weekly_opus = parse_window(data["seven_day_opus"])

        # Parse extra usage
        if "extra_usage" in data and data["extra_usage"]:
            eu = data["extra_usage"]
            usage.extra_usage = ExtraUsage(
                is_enabled=eu.get("is_enabled"),
                monthly_limit=eu.get("monthly_limit"),
                used_credits=eu.get("used_credits"),
                utilization=eu.get("utilization"),
            )

    except urllib.error.HTTPError as e:
        usage.error = f"HTTP {e.code}: {e.read().decode()[:200]}"
    except Exception as e:
        usage.error = str(e)

    return usage


def format_reset_time(resets_at: Optional[str]) -> str:
    """Format reset time string."""
    if not resets_at:
        return "unknown"

    try:
        from datetime import datetime

        dt = datetime.fromisoformat(resets_at.replace("Z", "+00:00"))
        now = datetime.now(dt.tzinfo)
        diff = (dt - now).total_seconds()

        if diff <= 0:
            return "now"

        hours = int(diff // 3600)
        minutes = int((diff % 3600) // 60)

        if hours > 24:
            days = hours // 24
            return f"{days}d {hours % 24}h"
        elif hours > 0:
            return f"{hours}h {minutes}m"
        else:
            return f"{minutes}m"
    except:
        return resets_at


def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Fetch Claude usage via OAuth API")
    parser.add_argument("--json", action="store_true", help="Output as JSON")
    parser.add_argument("--debug", action="store_true", help="Show raw response")
    args = parser.parse_args()

    usage = fetch_usage_api()

    if args.json or args.debug:
        output = asdict(usage)
        if usage.session and usage.session.resets_at:
            output["session"]["resets_in"] = format_reset_time(usage.session.resets_at)
        if usage.weekly and usage.weekly.resets_at:
            output["weekly"]["resets_in"] = format_reset_time(usage.weekly.resets_at)
        print(json.dumps(output, indent=2, default=str))
    else:
        if usage.error:
            print(f"Error: {usage.error}", file=sys.stderr)
            sys.exit(1)

        print("=== Claude OAuth Usage ===")

        if usage.plan:
            print(f"Plan: {usage.plan}")

        if usage.session:
            pct_left = (
                max(0, 100 - usage.session.used_percent)
                if usage.session.used_percent
                else 0
            )
            print(f"Session: {pct_left:.0f}% left")
            if usage.session.resets_at:
                print(
                    f"         Resets in {format_reset_time(usage.session.resets_at)}"
                )

        if usage.weekly:
            pct_left = (
                max(0, 100 - usage.weekly.used_percent)
                if usage.weekly.used_percent
                else 0
            )
            print(f"Weekly:  {pct_left:.0f}% left")
            if usage.weekly.resets_at:
                print(f"         Resets in {format_reset_time(usage.weekly.resets_at)}")

        if usage.weekly_sonnet and usage.weekly_sonnet.used_percent is not None:
            pct_left = max(0, 100 - usage.weekly_sonnet.used_percent)
            print(f"Sonnet:  {pct_left:.0f}% left")

        if usage.weekly_opus and usage.weekly_opus.used_percent is not None:
            pct_left = max(0, 100 - usage.weekly_opus.used_percent)
            print(f"Opus:    {pct_left:.0f}% left")

        if usage.extra_usage and usage.extra_usage.is_enabled:
            print(
                f"Extra:   {usage.extra_usage.used_credits}/{usage.extra_usage.monthly_limit} credits used"
            )


if __name__ == "__main__":
    main()
