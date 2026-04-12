#!/usr/bin/env python3
import subprocess
import json
import sys
import time
from typing import Optional
from pathlib import Path

try:
    from .base import (
        ProviderOutput,
        UsageWindow,
        AccountInfo,
        LimitsExceeded,
        WaitingForReset,
        calculate_percent_left,
        detect_limits_exceeded,
        create_waiting_for_reset,
        create_error_output,
        format_time_left,
        unix_to_iso,
    )
except ImportError:
    from base import (
        ProviderOutput,
        UsageWindow,
        AccountInfo,
        LimitsExceeded,
        WaitingForReset,
        calculate_percent_left,
        detect_limits_exceeded,
        create_waiting_for_reset,
        create_error_output,
        format_time_left,
        unix_to_iso,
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
        UsageWindow,
        AccountInfo,
        LimitsExceeded,
        WaitingForReset,
        calculate_percent_left,
        detect_limits_exceeded,
        create_waiting_for_reset,
        create_error_output,
        format_time_left,
        unix_to_iso,
    )
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).parent.parent))
    from token_tracker import fetch_model_usage_from_tokscale


class CodexRPCClient:
    def __init__(self, timeout: int = 15):
        self.timeout = timeout
        self.next_id = 1
        self.proc = None

    def start(self):
        self.proc = subprocess.Popen(
            ["codex", "--dangerously-bypass-approvals-and-sandbox", "app-server"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=False,
            bufsize=0,
        )
        time.sleep(0.5)

        if self.proc.poll() is not None:
            stderr_output = self.proc.stderr.read().decode()
            if "node" in stderr_output and "No such file or directory" in stderr_output:
                raise FileNotFoundError("Node.js runtime not found")
            raise RuntimeError(f"Codex process exited immediately: {stderr_output}")

    def send_request(self, method: str, params: dict = None) -> dict:
        if not self.proc:
            raise RuntimeError("Process not started")

        request = {
            "id": self.next_id,
            "method": method,
            "params": params or {},
        }
        self.next_id += 1

        message = json.dumps(request) + "\n"
        self.proc.stdin.write(message.encode())
        self.proc.stdin.flush()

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
        response = self.send_request(
            "initialize", {"clientInfo": {"name": "agent-tracker", "version": "1.0.0"}}
        )
        self.proc.stdin.write(b'{"method":"initialized","params":{}}\n')
        self.proc.stdin.flush()
        return response

    def fetch_account(self) -> AccountInfo:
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
        response = self.send_request("account/rateLimits/read")
        return response.get("result", {})

    def shutdown(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()


def fetch_codex_usage(host: str = "local", timeout: int = 15) -> ProviderOutput:
    client = CodexRPCClient(timeout=timeout)

    try:
        client.start()
        client.initialize()

        account = client.fetch_account()
        rate_limits = client.fetch_rate_limits()

        limits = rate_limits.get("rateLimits", {})

        usage = {}

        primary = limits.get("primary")
        if primary:
            resets_at_ts = primary.get("resetsAt", 0)
            percent_left = calculate_percent_left(primary.get("usedPercent"))
            usage["session"] = {
                "percent_left": percent_left,
                "resets_at": unix_to_iso(resets_at_ts) if resets_at_ts else None,
                "resets_at_ts": resets_at_ts if resets_at_ts else None,
                "resets_in": format_time_left(resets_at_ts - int(time.time()))
                if resets_at_ts
                else None,
            }

        secondary = limits.get("secondary")
        if secondary:
            resets_at_ts = secondary.get("resetsAt", 0)
            percent_left = calculate_percent_left(secondary.get("usedPercent"))
            usage["weekly"] = {
                "percent_left": percent_left,
                "resets_at": unix_to_iso(resets_at_ts) if resets_at_ts else None,
                "resets_at_ts": resets_at_ts if resets_at_ts else None,
                "resets_in": format_time_left(resets_at_ts - int(time.time()))
                if resets_at_ts
                else None,
            }

        credits = limits.get("credits")
        if credits:
            usage["extra"] = {
                "credits": {
                    "has_credits": credits.get("hasCredits"),
                    "unlimited": credits.get("unlimited"),
                    "balance": credits.get("balance"),
                }
            }

        weekly_reset_ts = (
            usage.get("weekly", {}).get("resets_at_ts", 0) if usage.get("weekly") else 0
        )

        try:
            session_models = fetch_model_usage_from_tokscale("codex", "session")
            weekly_models = (
                fetch_model_usage_from_tokscale("codex", "weekly", weekly_reset_ts)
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
        waiting_for_reset = create_waiting_for_reset(usage, int(time.time()))

        return ProviderOutput(
            provider="codex",
            host=host,
            account=account,
            usage=usage,
            limits_exceeded=limits_exceeded,
            waiting_for_reset=waiting_for_reset,
            error=None,
        )

    except FileNotFoundError as e:
        if "Node.js" in str(e):
            return create_error_output(
                "codex",
                host,
                "runtime_not_found",
                "Node.js runtime not found (required by codex CLI)",
                False,
            )
        return create_error_output(
            "codex", host, "process_not_found", "codex CLI not found", True
        )
    except Exception as e:
        return create_error_output("codex", host, "connection_failed", str(e), False)
    finally:
        client.shutdown()


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Fetch Codex usage")
    parser.add_argument("--json", action="store_true", help="Output as JSON")
    parser.add_argument("--timeout", type=int, default=15, help="Timeout in seconds")
    args = parser.parse_args()

    output = fetch_codex_usage()

    if args.json:
        print(json.dumps(output.to_dict(), indent=2))
    else:
        if output.error:
            print(f"Error: {output.error['message']}", file=sys.stderr)
            sys.exit(1)

        print("=== Codex Usage ===")

        if output.account and output.account.email:
            print(f"Account: {output.account.email}")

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


if __name__ == "__main__":
    main()
