#!/usr/bin/env python3
import json
import time
import urllib.request
import urllib.error
from pathlib import Path
from typing import Optional

try:
    from .base import (
        ProviderOutput,
        AccountInfo,
        LimitsExceeded,
        WaitingForReset,
        calculate_percent_left,
        detect_limits_exceeded,
        create_waiting_for_reset,
        create_error_output,
        format_time_left,
        iso_to_unix,
    )
except ImportError:
    from base import (
        ProviderOutput,
        AccountInfo,
        LimitsExceeded,
        WaitingForReset,
        calculate_percent_left,
        detect_limits_exceeded,
        create_waiting_for_reset,
        create_error_output,
        format_time_left,
        iso_to_unix,
    )

import sys
from pathlib import Path

try:
    from token_tracker import fetch_model_usage_from_tokscale
except ImportError:
    sys.path.insert(0, str(Path(__file__).parent.parent))
    from token_tracker import fetch_model_usage_from_tokscale
except ImportError:
    from base import (
        ProviderOutput,
        AccountInfo,
        LimitsExceeded,
        WaitingForReset,
        calculate_percent_left,
        detect_limits_exceeded,
        create_waiting_for_reset,
        create_error_output,
        format_time_left,
        iso_to_unix,
    )
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).parent.parent))
    from token_tracker import fetch_model_usage_from_tokscale


def load_credentials() -> dict:
    creds_path = Path.home() / ".claude" / ".credentials.json"

    if not creds_path.exists():
        raise FileNotFoundError(f"No credentials found at {creds_path}")

    with open(creds_path) as f:
        return json.load(f)


def parse_usage_window(data: dict, now_ts: int) -> dict:
    if not data:
        return None

    window = {}

    if "utilization" in data:
        window["percent_left"] = calculate_percent_left(data["utilization"])

    if "used" in data and "limit" in data and data["limit"] > 0:
        window["percent_left"] = calculate_percent_left(
            (data["used"] / data["limit"]) * 100
        )

    if "resets_at" in data:
        resets_at = data["resets_at"]
        window["resets_at"] = resets_at
        window["resets_at_ts"] = iso_to_unix(resets_at)
        if window["resets_at_ts"]:
            window["resets_in"] = format_time_left(window["resets_at_ts"] - now_ts)

    return window if window else None


def fetch_claude_usage(host: str = "local") -> ProviderOutput:
    now_ts = int(time.time())

    try:
        creds = load_credentials()
        oauth = creds.get("claudeAiOauth", {})
        access_token = oauth.get("accessToken")

        if not access_token:
            return create_error_output(
                "claude", host, "auth_error", "No access token in credentials", True
            )

        expires_at = oauth.get("expiresAt", 0)
        if expires_at and expires_at < time.time() * 1000:
            return create_error_output(
                "claude",
                host,
                "token_expired",
                "Token expired - run 'claude' to refresh",
                True,
            )

        account = AccountInfo(email=None, plan=oauth.get("subscriptionType"))

        url = "https://api.anthropic.com/api/oauth/usage"
        headers = {
            "Authorization": f"Bearer {access_token}",
            "anthropic-beta": "oauth-2025-04-20",
        }

        req = urllib.request.Request(url, headers=headers, method="GET")

        with urllib.request.urlopen(req, timeout=15) as response:
            data = json.loads(response.read().decode())

        usage = {}

        if "five_hour" in data:
            usage["session"] = parse_usage_window(data["five_hour"], now_ts)

        if "seven_day" in data:
            usage["weekly"] = parse_usage_window(data["seven_day"], now_ts)

        extra = {}

        if "seven_day_sonnet" in data:
            sonnet_window = parse_usage_window(data["seven_day_sonnet"], now_ts)
            if sonnet_window:
                extra["weekly_sonnet"] = {
                    "percent_left": sonnet_window.get("percent_left")
                }

        if "seven_day_opus" in data:
            opus_window = parse_usage_window(data["seven_day_opus"], now_ts)
            if opus_window:
                extra["weekly_opus"] = {"percent_left": opus_window.get("percent_left")}

        if "extra_usage" in data and data["extra_usage"]:
            eu = data["extra_usage"]
            extra["extra_usage"] = {
                "is_enabled": eu.get("is_enabled"),
                "monthly_limit": eu.get("monthly_limit"),
                "used_credits": eu.get("used_credits"),
            }

        if extra:
            usage["extra"] = extra

        weekly_reset_ts = (
            usage.get("weekly", {}).get("resets_at_ts", 0) if usage.get("weekly") else 0
        )

        try:
            session_models = fetch_model_usage_from_tokscale("claude", "session")
            weekly_models = (
                fetch_model_usage_from_tokscale("claude", "weekly", weekly_reset_ts)
                if weekly_reset_ts
                else []
            )

            if session_models or weekly_models:
                if "extra" not in usage:
                    usage["extra"] = {}
                usage["extra"]["model_usage"] = {
                    "session": session_models,
                    "weekly": weekly_models,
                }
        except Exception:
            pass

        limits_exceeded = detect_limits_exceeded(usage)
        waiting_for_reset = create_waiting_for_reset(usage, now_ts)

        return ProviderOutput(
            provider="claude",
            host=host,
            account=account,
            usage=usage,
            limits_exceeded=limits_exceeded,
            waiting_for_reset=waiting_for_reset,
            error=None,
        )

    except FileNotFoundError as e:
        return create_error_output("claude", host, "auth_error", str(e), True)
    except urllib.error.HTTPError as e:
        if e.code == 401:
            return create_error_output(
                "claude",
                host,
                "token_expired",
                "Token expired - run 'claude' to refresh",
                True,
            )
        return create_error_output(
            "claude",
            host,
            "connection_failed",
            f"HTTP {e.code}: {e.read().decode()[:200]}",
            False,
        )
    except Exception as e:
        return create_error_output("claude", host, "unknown", str(e), False)


def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Fetch Claude usage")
    parser.add_argument("--json", action="store_true", help="Output as JSON")
    args = parser.parse_args()

    output = fetch_claude_usage()

    if args.json:
        print(json.dumps(output.to_dict(), indent=2))
    else:
        if output.error:
            print(f"Error: {output.error['message']}", file=sys.stderr)
            sys.exit(1)

        print("=== Claude Usage ===")

        if output.account and output.account.plan:
            print(f"Plan: {output.account.plan}")

        if output.usage:
            session = output.usage.get("session")
            if session:
                pct = session.get("percent_left")
                if pct is not None:
                    status = "LIMIT HIT" if pct <= 0 else f"{pct:.0f}% left"
                    print(f"Session: {status}")
                    if session.get("resets_in"):
                        print(f"         Resets in {session['resets_in']}")

            weekly = output.usage.get("weekly")
            if weekly:
                pct = weekly.get("percent_left")
                if pct is not None:
                    print(f"Weekly:  {pct:.0f}% left")
                    if weekly.get("resets_in"):
                        print(f"         Resets in {weekly['resets_in']}")

            extra = output.usage.get("extra", {})
            if extra.get("weekly_sonnet"):
                pct = extra["weekly_sonnet"].get("percent_left")
                if pct is not None:
                    print(f"Sonnet:  {pct:.0f}% left")

            if extra.get("weekly_opus"):
                pct = extra["weekly_opus"].get("percent_left")
                if pct is not None:
                    print(f"Opus:    {pct:.0f}% left")

            if extra.get("extra_usage") and extra["extra_usage"].get("is_enabled"):
                eu = extra["extra_usage"]
                print(
                    f"Extra:   {eu.get('used_credits', 0)}/{eu.get('monthly_limit', 0)} credits used"
                )


if __name__ == "__main__":
    main()
