#!/usr/bin/env python3
"""
Gemini usage fetcher via Cloud Code API.

Uses OAuth credentials from ~/.gemini/oauth_creds.json to call Google Cloud Code API.

API endpoints:
- POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota
- POST https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist
"""

import json
import time
import urllib.request
import urllib.error
import base64
from dataclasses import dataclass, asdict
from typing import Optional, List
from pathlib import Path


@dataclass
class ModelQuota:
    model_id: Optional[str] = None
    percent_left: Optional[float] = None
    reset_time: Optional[str] = None
    reset_description: Optional[str] = None


@dataclass
class GeminiUsage:
    model_quotas: Optional[List[ModelQuota]] = None
    account_email: Optional[str] = None
    plan: Optional[str] = None
    project_id: Optional[str] = None
    raw_response: Optional[dict] = None
    error: Optional[str] = None

    @property
    def lowest_percent_left(self) -> Optional[float]:
        if not self.model_quotas:
            return None
        return min(
            (q.percent_left for q in self.model_quotas if q.percent_left is not None),
            default=None,
        )


def load_credentials() -> dict:
    """Load Gemini OAuth credentials from file."""
    creds_path = Path.home() / ".gemini" / "oauth_creds.json"

    if not creds_path.exists():
        raise FileNotFoundError(f"No credentials found at {creds_path}")

    with open(creds_path) as f:
        return json.load(f)


def extract_email_from_id_token(id_token: str) -> Optional[str]:
    """Extract email from JWT id_token."""
    try:
        parts = id_token.split(".")
        if len(parts) < 2:
            return None

        payload = parts[1]
        # Add padding if needed
        padding = 4 - len(payload) % 4
        if padding != 4:
            payload += "=" * padding

        decoded = base64.urlsafe_b64decode(payload)
        data = json.loads(decoded)
        return data.get("email")
    except:
        return None


def fetch_usage_api() -> GeminiUsage:
    """Fetch Gemini usage via Cloud Code API."""
    usage = GeminiUsage()

    try:
        creds = load_credentials()
        access_token = creds.get("access_token")
        id_token = creds.get("id_token")

        if not access_token:
            raise ValueError("No access token in credentials")

        # Check if token is expired
        expiry = creds.get("expiry_date", 0)
        if expiry and expiry < time.time() * 1000:
            usage.error = "Token expired - needs refresh"
            return usage

        # Extract email from ID token
        usage.account_email = (
            extract_email_from_id_token(id_token) if id_token else None
        )

        # First, call loadCodeAssist to get project ID and tier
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
                    usage.plan = "Paid"
                elif tier_id == "free-tier":
                    usage.plan = "Free"
                elif tier_id == "legacy-tier":
                    usage.plan = "Legacy"
        except:
            pass

        # Call retrieveUserQuota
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

        usage.raw_response = data
        usage.project_id = project_id

        # Parse quota buckets
        buckets = data.get("buckets", [])
        model_quotas = []

        for bucket in buckets:
            model_id = bucket.get("modelId")
            fraction = bucket.get("remainingFraction")
            reset_time = bucket.get("resetTime")

            if model_id and fraction is not None:
                quota = ModelQuota(
                    model_id=model_id,
                    percent_left=fraction * 100,
                    reset_time=reset_time,
                )
                if reset_time:
                    quota.reset_description = format_reset_time(reset_time)
                model_quotas.append(quota)

        usage.model_quotas = model_quotas if model_quotas else None

    except urllib.error.HTTPError as e:
        usage.error = f"HTTP {e.code}: {e.read().decode()[:200]}"
    except Exception as e:
        usage.error = str(e)

    return usage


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


def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(
        description="Fetch Gemini usage via Cloud Code API"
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

        print("=== Gemini Usage ===")

        if usage.account_email:
            print(f"Account: {usage.account_email}")

        if usage.plan:
            print(f"Plan:     {usage.plan}")

        if usage.model_quotas:
            # Group by model family
            pro_quotas = [q for q in usage.model_quotas if "pro" in q.model_id.lower()]
            flash_quotas = [
                q for q in usage.model_quotas if "flash" in q.model_id.lower()
            ]

            if pro_quotas:
                lowest = min(pro_quotas, key=lambda q: q.percent_left or 100)
                print(f"Pro:      {lowest.percent_left:.0f}% left")
                if lowest.reset_description:
                    print(f"          {lowest.reset_description}")

            if flash_quotas:
                lowest = min(flash_quotas, key=lambda q: q.percent_left or 100)
                print(f"Flash:    {lowest.percent_left:.0f}% left")
                if lowest.reset_description:
                    print(f"          {lowest.reset_description}")

            # Show all if no grouping matched
            if not pro_quotas and not flash_quotas and usage.model_quotas:
                lowest = min(usage.model_quotas, key=lambda q: q.percent_left or 100)
                print(f"Usage:    {lowest.percent_left:.0f}% left")
                if lowest.reset_description:
                    print(f"          {lowest.reset_description}")


if __name__ == "__main__":
    main()
