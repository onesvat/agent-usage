#!/usr/bin/env python3
"""
Antigravity usage fetcher via LSP probe.

Detects running Antigravity language server, finds its port, and fetches quota data.

Process:
1. Find language_server process with Antigravity markers
2. Extract CSRF token from command line
3. Find listening ports via lsof
4. Probe ports to find working one
5. Fetch quota via GetUserStatus endpoint
"""

import json
import subprocess
import re
import urllib.request
import urllib.error
import ssl
from dataclasses import dataclass, asdict
from typing import Optional, List


@dataclass
class ModelQuota:
    label: Optional[str] = None
    model_id: Optional[str] = None
    percent_left: Optional[float] = None
    reset_time: Optional[str] = None
    reset_description: Optional[str] = None


@dataclass
class AntigravityUsage:
    model_quotas: Optional[List[ModelQuota]] = None
    account_email: Optional[str] = None
    plan: Optional[str] = None
    prompt_credits: Optional[int] = None
    flow_credits: Optional[int] = None
    raw_response: Optional[dict] = None
    error: Optional[str] = None


def find_language_server() -> Optional[dict]:
    """Find Antigravity language server process and extract info."""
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

            # Parse PID
            parts = line.strip().split(None, 1)
            if len(parts) < 2:
                continue

            pid = int(parts[0])
            command = parts[1]

            # Extract CSRF token
            csrf_match = re.search(r"--csrf_token\s+(\S+)", command)
            if not csrf_match:
                continue

            csrf_token = csrf_match.group(1)

            # Extract extension port (fallback)
            port_match = re.search(r"--extension_server_port\s+(\d+)", command)
            extension_port = int(port_match.group(1)) if port_match else None

            return {
                "pid": pid,
                "csrf_token": csrf_token,
                "extension_port": extension_port,
            }

        return None
    except Exception as e:
        return None


def find_listening_ports(pid: int) -> List[int]:
    """Find TCP listening ports for a process."""
    try:
        result = subprocess.run(
            ["lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", str(pid)],
            capture_output=True,
            text=True,
            timeout=5,
        )

        ports = []
        for line in result.stdout.split("\n")[1:]:  # Skip header
            match = re.search(r":(\d+)\s+\(LISTEN\)", line)
            if match:
                ports.append(int(match.group(1)))

        return ports
    except:
        return []


def probe_port(port: int, csrf_token: str, timeout: int = 5) -> bool:
    """Check if a port responds to the API."""
    try:
        url = f"https://127.0.0.1:{port}/exa.language_server_pb.LanguageServerService/GetUnleashData"
        body = json.dumps(
            {"context": {"properties": {"devMode": "false", "installationId": "test"}}}
        ).encode()

        # Create SSL context that ignores certificate errors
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
    """Fetch user status from Antigravity LSP."""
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


def format_reset_time(iso_string: str) -> str:
    """Format reset time from ISO string."""
    try:
        from datetime import datetime

        dt = datetime.fromisoformat(iso_string.replace("Z", "+00:00"))
        now = datetime.now(dt.tzinfo)
        diff = (dt - now).total_seconds()

        if diff <= 0:
            return "Resets soon"

        hours = int(diff // 3600)
        minutes = int((diff % 3600) // 60)

        if hours > 24:
            days = hours // 24
            return f"Resets in {days}d {hours % 24}h"
        elif hours > 0:
            return f"Resets in {hours}h {minutes}m"
        else:
            return f"Resets in {minutes}m"
    except:
        return f"Resets at {iso_string}"


def fetch_usage_api() -> AntigravityUsage:
    """Fetch Antigravity usage via LSP probe."""
    usage = AntigravityUsage()

    try:
        # Find language server
        server_info = find_language_server()
        if not server_info:
            usage.error = (
                "Antigravity language server not found. Is Antigravity running?"
            )
            return usage

        pid = server_info["pid"]
        csrf_token = server_info["csrf_token"]

        # Find listening ports
        ports = find_listening_ports(pid)
        if not ports:
            usage.error = "No listening ports found for language server"
            return usage

        # Find working port
        working_port = None
        for port in ports:
            if probe_port(port, csrf_token):
                working_port = port
                break

        if not working_port:
            usage.error = "No responsive API port found"
            return usage

        # Fetch user status
        data = fetch_user_status(working_port, csrf_token)
        usage.raw_response = data

        # Parse user status
        user_status = data.get("userStatus", {})

        usage.account_email = user_status.get("email")

        # Parse plan
        plan_info = (user_status.get("planStatus") or {}).get("planInfo", {})
        usage.plan = plan_info.get("planName")

        # Parse credits
        plan_status = user_status.get("planStatus", {})
        usage.prompt_credits = plan_status.get("availablePromptCredits")
        usage.flow_credits = plan_status.get("availableFlowCredits")

        # Parse model quotas
        model_configs = (user_status.get("cascadeModelConfigData") or {}).get(
            "clientModelConfigs", []
        )
        quotas = []

        for config in model_configs:
            quota_info = config.get("quotaInfo")
            if not quota_info:
                continue

            remaining = quota_info.get("remainingFraction")
            reset_time = quota_info.get("resetTime")

            if remaining is not None:
                quota = ModelQuota(
                    label=config.get("label"),
                    model_id=(config.get("modelOrAlias") or {}).get("model"),
                    percent_left=remaining * 100,
                    reset_time=reset_time,
                )
                if reset_time:
                    quota.reset_description = format_reset_time(reset_time)
                quotas.append(quota)

        usage.model_quotas = quotas if quotas else None

    except Exception as e:
        usage.error = str(e)

    return usage


def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(
        description="Fetch Antigravity usage via LSP probe"
    )
    parser.add_argument("--json", action="store_true", help="Output as JSON")
    parser.add_argument("--debug", action="store_true", help="Show raw response")
    args = parser.parse_args()

    usage = fetch_usage_api()

    if args.json or args.debug:
        output = asdict(usage)
        print(json.dumps(output, indent=2, default=str))
    else:
        if usage.error:
            print(f"Error: {usage.error}", file=sys.stderr)
            sys.exit(1)

        print("=== Antigravity Usage ===")

        if usage.account_email:
            print(f"Account: {usage.account_email}")

        if usage.plan:
            print(f"Plan:     {usage.plan}")

        if usage.prompt_credits is not None:
            print(f"Credits:  {usage.prompt_credits} prompt, {usage.flow_credits} flow")

        if usage.model_quotas:
            # Group by model family
            claude_quotas = [
                q for q in usage.model_quotas if "claude" in (q.label or "").lower()
            ]
            gemini_pro_quotas = [
                q
                for q in usage.model_quotas
                if "gemini" in (q.label or "").lower()
                and "pro" in (q.label or "").lower()
            ]
            gemini_flash_quotas = [
                q
                for q in usage.model_quotas
                if "gemini" in (q.label or "").lower()
                and "flash" in (q.label or "").lower()
            ]

            if claude_quotas:
                lowest = min(claude_quotas, key=lambda q: q.percent_left or 100)
                print(f"Claude:   {lowest.percent_left:.0f}% left")
                if lowest.reset_description:
                    print(f"          {lowest.reset_description}")

            if gemini_pro_quotas:
                lowest = min(gemini_pro_quotas, key=lambda q: q.percent_left or 100)
                print(f"Gemini Pro: {lowest.percent_left:.0f}% left")
                if lowest.reset_description:
                    print(f"          {lowest.reset_description}")

            if gemini_flash_quotas:
                lowest = min(gemini_flash_quotas, key=lambda q: q.percent_left or 100)
                print(f"Gemini Flash: {lowest.percent_left:.0f}% left")
                if lowest.reset_description:
                    print(f"          {lowest.reset_description}")


if __name__ == "__main__":
    main()
