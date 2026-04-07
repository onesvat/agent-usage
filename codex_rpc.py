#!/usr/bin/env python3
"""
Codex RPC client - fetches usage via JSON-RPC API.

Protocol: Line-based JSON (newline-terminated)
- Send: {"id": 1, "method": "...", "params": {...}}\n
- Receive: {"id": 1, "result": {...}}\n
"""

import subprocess
import json
import sys
import time
from dataclasses import dataclass, asdict
from typing import Optional


@dataclass
class RateLimitWindow:
    used_percent: Optional[float] = None
    window_duration_mins: Optional[int] = None
    resets_at: Optional[int] = None  # Unix timestamp

    @property
    def percent_left(self) -> Optional[int]:
        if self.used_percent is not None:
            return max(0, int(100 - self.used_percent))
        return None


@dataclass
class CreditsSnapshot:
    has_credits: Optional[bool] = None
    unlimited: Optional[bool] = None
    balance: Optional[str] = None


@dataclass
class AccountInfo:
    email: Optional[str] = None
    plan_type: Optional[str] = None
    type: Optional[str] = None


@dataclass
class CodexRPCStatus:
    session: Optional[RateLimitWindow] = None
    weekly: Optional[RateLimitWindow] = None
    credits: Optional[CreditsSnapshot] = None
    account: Optional[AccountInfo] = None
    raw_response: Optional[dict] = None
    error: Optional[str] = None


class CodexRPCClient:
    def __init__(self, timeout: int = 15):
        self.timeout = timeout
        self.next_id = 1
        self.proc = None

    def start(self):
        """Start the codex app-server process."""
        self.proc = subprocess.Popen(
            ["codex", "-s", "read-only", "-a", "untrusted", "app-server"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=False,
            bufsize=0,
        )
        # Give it a moment to start
        time.sleep(0.5)

    def send_request(self, method: str, params: dict = None) -> dict:
        """Send a JSON-RPC request and wait for response."""
        if not self.proc:
            raise RuntimeError("Process not started")

        request = {
            "id": self.next_id,
            "method": method,
            "params": params or {},
        }
        self.next_id += 1

        # Send as JSON + newline
        message = json.dumps(request) + "\n"
        self.proc.stdin.write(message.encode())
        self.proc.stdin.flush()

        # Read response line
        response_line = b""
        while True:
            char = self.proc.stdout.read(1)
            if not char:
                break
            if char == b"\n":
                break
            response_line += char

        if not response_line:
            raise RuntimeError("Empty response from server")

        return json.loads(response_line.decode())

    def initialize(self):
        """Initialize the RPC connection."""
        response = self.send_request(
            "initialize", {"clientInfo": {"name": "agent-tracker", "version": "1.0.0"}}
        )

        # Send initialized notification
        self.proc.stdin.write(b'{"method":"initialized","params":{}}\n')
        self.proc.stdin.flush()

        return response

    def fetch_account(self) -> AccountInfo:
        """Fetch account information."""
        response = self.send_request("account/read")
        result = response.get("result", {})
        account = result.get("account", {})

        info = AccountInfo()
        if isinstance(account, dict):
            info.type = account.get("type")
            if account.get("type") == "chatgpt":
                info.email = account.get("email")
                info.plan_type = account.get("planType")

        return info

    def fetch_rate_limits(self) -> dict:
        """Fetch rate limits and credits."""
        response = self.send_request("account/rateLimits/read")
        return response.get("result", {})

    def shutdown(self):
        """Shutdown the RPC server."""
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()


def fetch_status_rpc(timeout: int = 15) -> CodexRPCStatus:
    """Fetch Codex status via JSON-RPC."""
    status = CodexRPCStatus()
    client = CodexRPCClient(timeout=timeout)

    try:
        client.start()

        # Initialize
        init_response = client.initialize()
        print(f"Init response: {json.dumps(init_response, indent=2)}", file=sys.stderr)

        # Fetch account
        account = client.fetch_account()
        status.account = account
        print(f"Account: {asdict(account)}", file=sys.stderr)

        # Fetch rate limits
        rate_limits = client.fetch_rate_limits()
        print(f"Rate limits: {json.dumps(rate_limits, indent=2)}", file=sys.stderr)

        # Parse rate limits
        limits = rate_limits.get("rateLimits", {})

        # Primary (session)
        primary = limits.get("primary")
        if primary:
            status.session = RateLimitWindow(
                used_percent=primary.get("usedPercent"),
                window_duration_mins=primary.get("windowDurationMins"),
                resets_at=primary.get("resetsAt"),
            )

        # Secondary (weekly)
        secondary = limits.get("secondary")
        if secondary:
            status.weekly = RateLimitWindow(
                used_percent=secondary.get("usedPercent"),
                window_duration_mins=secondary.get("windowDurationMins"),
                resets_at=secondary.get("resetsAt"),
            )

        # Credits
        credits = limits.get("credits")
        if credits:
            status.credits = CreditsSnapshot(
                has_credits=credits.get("hasCredits"),
                unlimited=credits.get("unlimited"),
                balance=credits.get("balance"),
            )

        status.raw_response = rate_limits

    except Exception as e:
        status.error = str(e)
        import traceback

        traceback.print_exc()
    finally:
        client.shutdown()

    return status


def format_reset_time(resets_at: Optional[int]) -> str:
    """Format reset timestamp as human-readable string."""
    if not resets_at:
        return "unknown"

    now = int(time.time())
    diff = resets_at - now

    if diff <= 0:
        return "now"

    hours = diff // 3600
    minutes = (diff % 3600) // 60

    if hours > 24:
        days = hours // 24
        return f"{days}d {hours % 24}h"
    elif hours > 0:
        return f"{hours}h {minutes}m"
    else:
        return f"{minutes}m"


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Fetch Codex usage via RPC")
    parser.add_argument("--json", action="store_true", help="Output as JSON")
    parser.add_argument("--debug", action="store_true", help="Show raw responses")
    parser.add_argument("--timeout", type=int, default=15, help="Timeout in seconds")
    args = parser.parse_args()

    status = fetch_status_rpc(timeout=args.timeout)

    if args.json or args.debug:
        output = asdict(status)
        # Format reset times
        if status.session and status.session.resets_at:
            output["session"]["resets_in"] = format_reset_time(status.session.resets_at)
        if status.weekly and status.weekly.resets_at:
            output["weekly"]["resets_in"] = format_reset_time(status.weekly.resets_at)
        print(json.dumps(output, indent=2, default=str))
    else:
        if status.error:
            print(f"Error: {status.error}", file=sys.stderr)
            sys.exit(1)

        print("=== Codex RPC Status ===")

        if status.session:
            print(f"Session (5h):  {status.session.percent_left}% left")
            if status.session.resets_at:
                print(
                    f"               Resets in {format_reset_time(status.session.resets_at)}"
                )

        if status.weekly:
            print(f"Weekly:        {status.weekly.percent_left}% left")
            if status.weekly.resets_at:
                print(
                    f"               Resets in {format_reset_time(status.weekly.resets_at)}"
                )

        if status.credits:
            if status.credits.unlimited:
                print(f"Credits:       Unlimited")
            elif status.credits.balance:
                print(f"Credits:       {status.credits.balance}")
            elif status.credits.has_credits:
                print(f"Credits:       Available")

        if status.account:
            if status.account.email:
                print(f"Account:       {status.account.email}")
            if status.account.plan_type:
                print(f"Plan:          {status.account.plan_type}")


if __name__ == "__main__":
    main()
