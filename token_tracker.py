#!/usr/bin/env python3
import subprocess
import json
import sys
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Optional


def calculate_weekly_window_dates(reset_ts: int) -> tuple:
    if not reset_ts or reset_ts <= 0:
        return None, None

    reset_dt = datetime.fromtimestamp(reset_ts, tz=timezone.utc)
    start_dt = reset_dt - timedelta(days=7)
    today_dt = datetime.now(timezone.utc)

    start_date = start_dt.strftime("%Y-%m-%d")
    end_date = today_dt.strftime("%Y-%m-%d")

    return start_date, end_date


def fetch_model_usage_from_tokscale(
    provider: str, window_type: str, weekly_reset_ts: int = 0
) -> List[Dict]:
    cmd = ["npx", "tokscale@latest", "models", f"--{provider}", "--json"]

    if window_type == "session":
        cmd.append("--today")
    elif window_type == "weekly":
        if not weekly_reset_ts:
            return []
        start_date, end_date = calculate_weekly_window_dates(weekly_reset_ts)
        if not start_date:
            return []
        cmd.extend(["--since", start_date, "--until", end_date])
    else:
        return []

    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )

        if result.returncode != 0:
            return []

        data = json.loads(result.stdout)

        models = []
        for entry in data.get("entries", []):
            model_name = entry.get("model", "")

            if model_name in ("<synthetic>", "<empty>", ""):
                continue

            models.append(
                {
                    "model": model_name,
                    "input_tokens": entry.get("input", 0),
                    "output_tokens": entry.get("output", 0),
                    "cost_usd": round(entry.get("cost", 0.0), 2),
                }
            )

        return models

    except subprocess.TimeoutExpired:
        print(
            f"Warning: tokscale timeout for {provider} {window_type}",
            file=sys.stderr,
        )
        return []
    except json.JSONDecodeError as e:
        print(
            f"Warning: tokscale JSON parse error for {provider} {window_type}: {e}",
            file=sys.stderr,
        )
        return []
    except Exception as e:
        print(
            f"Warning: tokscale error for {provider} {window_type}: {e}",
            file=sys.stderr,
        )
        return []


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Test token tracker")
    parser.add_argument("provider", help="Provider name (claude, gemini, codex)")
    parser.add_argument("--window", choices=["session", "weekly"], default="session")
    parser.add_argument("--reset-ts", type=int, default=0)
    args = parser.parse_args()

    models = fetch_model_usage_from_tokscale(args.provider, args.window, args.reset_ts)

    print(json.dumps(models, indent=2))


if __name__ == "__main__":
    main()
