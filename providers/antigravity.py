#!/usr/bin/env python3
import json
import subprocess
import re
import urllib.request
import urllib.error
import ssl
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


def find_language_server() -> Optional[dict]:
    try:
        result = subprocess.run(
            ["ps", "-ax", "-o", "pid=,command="],
            capture_output=True,
            text=True,
            timeout=5,
        )

        for line in result.stdout.split("\n"):
            if "language_server" not in line.lower():
                continue
            if "antigravity" not in line.lower():
                continue

            parts = line.strip().split(None, 1)
            if len(parts) < 2:
                continue

            pid = int(parts[0])
            command = parts[1]

            csrf_match = re.search(r"--csrf_token\s+(\S+)", command)
            if not csrf_match:
                continue

            csrf_token = csrf_match.group(1)

            return {
                "pid": pid,
                "csrf_token": csrf_token,
            }

        return None
    except:
        return None


def find_listening_ports(pid: int) -> List[int]:
    try:
        result = subprocess.run(
            ["lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", str(pid)],
            capture_output=True,
            text=True,
            timeout=5,
        )

        ports = []
        for line in result.stdout.split("\n")[1:]:
            match = re.search(r":(\d+)\s+\(LISTEN\)", line)
            if match:
                ports.append(int(match.group(1)))

        return ports
    except:
        return []


def probe_port(port: int, csrf_token: str, timeout: int = 5) -> bool:
    try:
        url = f"https://127.0.0.1:{port}/exa.language_server_pb.LanguageServerService/GetUnleashData"
        body = json.dumps(
            {"context": {"properties": {"devMode": "false", "installationId": "test"}}}
        ).encode()

        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE

        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "X-Codeium-Csrf-Token": csrf_token,
                "Connect-Protocol-Version": "1",
            },
            method="POST",
        )

        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as response:
            return response.status == 200
    except:
        return False


def fetch_user_status(port: int, csrf_token: str, timeout: int = 10) -> dict:
    url = f"https://127.0.0.1:{port}/exa.language_server_pb.LanguageServerService/GetUserStatus"
    body = json.dumps(
        {
            "metadata": {
                "ideName": "antigravity",
                "extensionName": "antigravity",
                "locale": "en",
            }
        }
    ).encode()

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "X-Codeium-Csrf-Token": csrf_token,
            "Connect-Protocol-Version": "1",
        },
        method="POST",
    )

    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as response:
        return json.loads(response.read().decode())


def fetch_antigravity_usage(host: str = "local") -> ProviderOutput:
    import time

    now_ts = int(time.time())

    try:
        server_info = find_language_server()
        if not server_info:
            return create_error_output(
                "antigravity",
                host,
                "process_not_found",
                "Antigravity language server not found. Is Antigravity running?",
                True,
            )

        pid = server_info["pid"]
        csrf_token = server_info["csrf_token"]

        ports = find_listening_ports(pid)
        if not ports:
            return create_error_output(
                "antigravity",
                host,
                "connection_failed",
                "No listening ports found",
                True,
            )

        working_port = None
        for port in ports:
            if probe_port(port, csrf_token):
                working_port = port
                break

        if not working_port:
            return create_error_output(
                "antigravity",
                host,
                "connection_failed",
                "No responsive API port found",
                True,
            )

        data = fetch_user_status(working_port, csrf_token)

        user_status = data.get("userStatus", {})

        account = AccountInfo(
            email=user_status.get("email"),
            plan=(user_status.get("planStatus") or {})
            .get("planInfo", {})
            .get("planName"),
        )

        plan_status = user_status.get("planStatus", {})
        prompt_credits = plan_status.get("availablePromptCredits")
        flow_credits = plan_status.get("availableFlowCredits")

        model_configs = (user_status.get("cascadeModelConfigData") or {}).get(
            "clientModelConfigs", []
        )
        model_quotas = []

        lowest_percent = None
        earliest_reset_ts = None

        for config in model_configs:
            quota_info = config.get("quotaInfo")
            if not quota_info:
                continue

            remaining = quota_info.get("remainingFraction")
            reset_time = quota_info.get("resetTime")

            if remaining is not None:
                percent_left = remaining * 100
                reset_ts = iso_to_unix(reset_time) if reset_time else None

                model_quotas.append(
                    {
                        "label": config.get("label"),
                        "model_id": (config.get("modelOrAlias") or {}).get("model"),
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
                "percent_left": lowest_percent,
                "resets_at": None,
                "resets_at_ts": earliest_reset_ts,
                "resets_in": format_time_left(earliest_reset_ts - now_ts)
                if earliest_reset_ts
                else None,
            },
            "extra": {
                "model_quotas": model_quotas,
                "prompt_credits": prompt_credits,
                "flow_credits": flow_credits,
            },
        }

        limits_exceeded = detect_limits_exceeded(usage)
        waiting_for_reset = create_waiting_for_reset(usage, now_ts)

        return ProviderOutput(
            provider="antigravity",
            host=host,
            account=account,
            usage=usage,
            limits_exceeded=limits_exceeded,
            waiting_for_reset=waiting_for_reset,
            error=None,
        )

    except Exception as e:
        return create_error_output("antigravity", host, "unknown", str(e), False)


def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Fetch Antigravity usage")
    parser.add_argument("--json", action="store_true", help="Output as JSON")
    args = parser.parse_args()

    output = fetch_antigravity_usage()

    if args.json:
        print(json.dumps(output.to_dict(), indent=2))
    else:
        if output.error:
            print(f"Error: {output.error['message']}", file=sys.stderr)
            sys.exit(1)

        print("=== Antigravity Usage ===")

        if output.account:
            if output.account.email:
                print(f"Account: {output.account.email}")
            if output.account.plan:
                print(f"Plan:     {output.account.plan}")

        if output.usage:
            extra = output.usage.get("extra", {})

            prompt_credits = extra.get("prompt_credits")
            flow_credits = extra.get("flow_credits")
            if prompt_credits is not None:
                print(f"Credits:  {prompt_credits} prompt, {flow_credits} flow")

            model_quotas = extra.get("model_quotas", [])

            claude_quotas = [
                q for q in model_quotas if "claude" in (q.get("label") or "").lower()
            ]
            gemini_pro_quotas = [
                q
                for q in model_quotas
                if "gemini" in (q.get("label") or "").lower()
                and "pro" in (q.get("label") or "").lower()
            ]
            gemini_flash_quotas = [
                q
                for q in model_quotas
                if "gemini" in (q.get("label") or "").lower()
                and "flash" in (q.get("label") or "").lower()
            ]

            if claude_quotas:
                lowest = min(claude_quotas, key=lambda q: q.get("percent_left", 100))
                pct = lowest.get("percent_left")
                if pct is not None:
                    status = "LIMIT HIT" if pct <= 0 else f"{pct:.0f}% left"
                    print(f"Claude:   {status}")
                    if lowest.get("reset_description"):
                        print(f"          {lowest['reset_description']}")

            if gemini_pro_quotas:
                lowest = min(
                    gemini_pro_quotas, key=lambda q: q.get("percent_left", 100)
                )
                pct = lowest.get("percent_left")
                if pct is not None:
                    status = "LIMIT HIT" if pct <= 0 else f"{pct:.0f}% left"
                    print(f"Gemini Pro: {status}")
                    if lowest.get("reset_description"):
                        print(f"          {lowest['reset_description']}")

            if gemini_flash_quotas:
                lowest = min(
                    gemini_flash_quotas, key=lambda q: q.get("percent_left", 100)
                )
                pct = lowest.get("percent_left")
                if pct is not None:
                    status = "LIMIT HIT" if pct <= 0 else f"{pct:.0f}% left"
                    print(f"Gemini Flash: {status}")
                    if lowest.get("reset_description"):
                        print(f"          {lowest['reset_description']}")


if __name__ == "__main__":
    main()
