#!/usr/bin/env python3
import json
import time
import urllib.request
import urllib.error
import base64
from pathlib import Path
from typing import Optional, List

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
    creds_path = Path.home() / ".gemini" / "oauth_creds.json"

    if not creds_path.exists():
        raise FileNotFoundError(f"No credentials found at {creds_path}")

    with open(creds_path) as f:
        return json.load(f)


def extract_email_from_id_token(id_token: str) -> Optional[str]:
    try:
        parts = id_token.split(".")
        if len(parts) < 2:
            return None

        payload = parts[1]
        padding = 4 - len(payload) % 4
        if padding != 4:
            payload += "=" * padding

        decoded = base64.urlsafe_b64decode(payload)
        data = json.loads(decoded)
        return data.get("email")
    except:
        return None


def fetch_gemini_usage(host: str = "local") -> ProviderOutput:
    now_ts = int(time.time())

    try:
        creds = load_credentials()
        access_token = creds.get("access_token")
        id_token = creds.get("id_token")

        if not access_token:
            return create_error_output(
                "gemini", host, "auth_error", "No access token in credentials", True
            )

        expiry = creds.get("expiry_date", 0)
        if expiry and expiry < time.time() * 1000:
            return create_error_output(
                "gemini",
                host,
                "token_expired",
                "Token expired - run 'gemini' to refresh",
                True,
            )

        account = AccountInfo(
            email=extract_email_from_id_token(id_token) if id_token else None, plan=None
        )

        code_assist_url = (
            "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist"
        )
        code_assist_body = json.dumps(
            {"metadata": {"ideType": "GEMINI_CLI", "pluginType": "GEMINI"}}
        ).encode()

        req = urllib.request.Request(
            code_assist_url,
            data=code_assist_body,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )

        project_id = None
        try:
            with urllib.request.urlopen(req, timeout=15) as response:
                ca_data = json.loads(response.read().decode())
                project_id = ca_data.get("cloudaicompanionProject")
                tier_id = (ca_data.get("currentTier") or {}).get("id", "")
                if tier_id == "standard-tier":
                    account.plan = "Paid"
                elif tier_id == "free-tier":
                    account.plan = "Free"
                elif tier_id == "legacy-tier":
                    account.plan = "Legacy"
        except:
            pass

        quota_url = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota"
        quota_body = json.dumps({"project": project_id} if project_id else {}).encode()

        req = urllib.request.Request(
            quota_url,
            data=quota_body,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )

        with urllib.request.urlopen(req, timeout=15) as response:
            data = json.loads(response.read().decode())

        buckets = data.get("buckets", [])
        model_quotas = []

        lowest_percent = None
        earliest_reset_ts = None

        for bucket in buckets:
            model_id = bucket.get("modelId")
            fraction = bucket.get("remainingFraction")
            reset_time = bucket.get("resetTime")

            if model_id and fraction is not None:
                percent_left = fraction * 100
                reset_ts = iso_to_unix(reset_time) if reset_time else None

                model_quotas.append(
                    {
                        "model_id": model_id,
                        "percent_left": percent_left,
                        "reset_description": format_time_left(reset_ts - now_ts)
                        if reset_ts
                        else None,
                    }
                )

                if lowest_percent is None or percent_left < lowest_percent:
                    lowest_percent = percent_left
                if reset_ts and (
                    earliest_reset_ts is None or reset_ts < earliest_reset_ts
                ):
                    earliest_reset_ts = reset_ts

        usage = {
            "session": None,
            "weekly": {
                "percent_left": lowest_percent if lowest_percent is not None else None,
                "resets_at": None,
                "resets_at_ts": earliest_reset_ts,
                "resets_in": format_time_left(earliest_reset_ts - now_ts)
                if earliest_reset_ts
                else None,
            },
            "extra": {
                "model_quotas": model_quotas,
                "project_id": project_id,
            },
        }

        earliest_reset_ts_val = earliest_reset_ts if earliest_reset_ts else 0

        try:
            session_models = fetch_model_usage_from_tokscale("gemini", "session")
            weekly_models = (
                fetch_model_usage_from_tokscale(
                    "gemini", "weekly", earliest_reset_ts_val
                )
                if earliest_reset_ts_val
                else []
            )

            if session_models or weekly_models:
                usage["extra"]["model_usage"] = {
                    "session": session_models,
                    "weekly": weekly_models,
                }
        except Exception:
            pass

        limits_exceeded = detect_limits_exceeded(usage)
        waiting_for_reset = create_waiting_for_reset(usage, now_ts)

        return ProviderOutput(
            provider="gemini",
            host=host,
            account=account,
            usage=usage,
            limits_exceeded=limits_exceeded,
            waiting_for_reset=waiting_for_reset,
            error=None,
        )

    except FileNotFoundError as e:
        return create_error_output("gemini", host, "auth_error", str(e), True)
    except urllib.error.HTTPError as e:
        if e.code == 401:
            return create_error_output(
                "gemini",
                host,
                "token_expired",
                "Token expired - run 'gemini' to refresh",
                True,
            )
        return create_error_output(
            "gemini",
            host,
            "connection_failed",
            f"HTTP {e.code}: {e.read().decode()[:200]}",
            False,
        )
    except Exception as e:
        return create_error_output("gemini", host, "unknown", str(e), False)


def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Fetch Gemini usage")
    parser.add_argument("--json", action="store_true", help="Output as JSON")
    args = parser.parse_args()

    output = fetch_gemini_usage()

    if args.json:
        print(json.dumps(output.to_dict(), indent=2))
    else:
        if output.error:
            print(f"Error: {output.error['message']}", file=sys.stderr)
            sys.exit(1)

        print("=== Gemini Usage ===")

        if output.account:
            if output.account.email:
                print(f"Account: {output.account.email}")
            if output.account.plan:
                print(f"Plan:     {output.account.plan}")

        if output.usage:
            extra = output.usage.get("extra", {})
            model_quotas = extra.get("model_quotas", [])

            pro_quotas = [q for q in model_quotas if "pro" in q["model_id"].lower()]
            flash_quotas = [q for q in model_quotas if "flash" in q["model_id"].lower()]

            if pro_quotas:
                lowest = min(pro_quotas, key=lambda q: q["percent_left"])
                status = (
                    "LIMIT HIT"
                    if lowest["percent_left"] <= 0
                    else f"{lowest['percent_left']:.0f}% left"
                )
                print(f"Pro:      {status}")
                if lowest.get("reset_description"):
                    print(f"          {lowest['reset_description']}")

            if flash_quotas:
                lowest = min(flash_quotas, key=lambda q: q["percent_left"])
                status = (
                    "LIMIT HIT"
                    if lowest["percent_left"] <= 0
                    else f"{lowest['percent_left']:.0f}% left"
                )
                print(f"Flash:    {status}")
                if lowest.get("reset_description"):
                    print(f"          {lowest['reset_description']}")

            if not pro_quotas and not flash_quotas and model_quotas:
                lowest = min(model_quotas, key=lambda q: q["percent_left"])
                status = (
                    "LIMIT HIT"
                    if lowest["percent_left"] <= 0
                    else f"{lowest['percent_left']:.0f}% left"
                )
                print(f"Usage:    {status}")


if __name__ == "__main__":
    main()
