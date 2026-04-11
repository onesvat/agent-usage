# agent-usage

Unified CLI tool to monitor AI agent usage (Codex, Claude, Gemini, Antigravity) across multiple hosts with smart caching and session monitoring.

## Installation

### Quick Install (Recommended)

```bash
# Install in development mode (editable)
pip install -e .

# Or use Makefile
make install

# CLI is now available globally
agent-usage --help
```

### Alternative Methods

```bash
# System-wide installation (production)
sudo pip install .
# or: make install-system

# Manual copy (no pip)
make install-manual

# Build distributable package
make build
```

See [INSTALL.md](INSTALL.md) for detailed installation options.

## Features

- **Multi-host support**: Check usage on local and remote hosts via SSH
- **Smart caching**: Avoid unnecessary API calls with TTL-based caching
- **Session monitoring**: Detect new usage activity without calling APIs
- **Limit tracking**: Know when you're at daily/weekly limits and when they reset
- **Unified output**: Consistent JSON format across all providers
- **Zero dependencies**: Python stdlib only

## Quick Start

```bash
# Check all configured providers
python agent_usage.py

# JSON output
python agent_usage.py --json

# Check specific provider
python agent_usage.py codex

# Force refresh (ignore cache)
python agent_usage.py --refresh
```

## Installation

```bash
# Clone repository
git clone <repo-url>
cd agent-usage

# Initialize config
python agent_usage.py --init
```

## Configuration

Config file: `~/.agent-usage/config.toml`

```toml
[hosts.local]
providers = ["codex", "claude", "gemini"]

[hosts.htpc]
ssh_alias = "htpc"
providers = ["codex", "claude"]

[hosts.workstation]
ssh_alias = "workstation"
providers = ["codex", "gemini", "antigravity"]

[cache]
ttl_minutes = 30
min_api_interval_seconds = 300  # Minimum 5 minutes between API calls

[defaults]
providers = ["codex", "claude", "gemini"]
```

## CLI Commands

```bash
agent-usage                    # All hosts + all configured providers
agent-usage --host local       # Only local host
agent-usage --host htpc        # Only htpc host
agent-usage codex              # Only codex provider (all hosts)
agent-usage codex --host local # Codex on local only
agent-usage --refresh          # Force API calls (ignore cache)
agent-usage --json             # JSON output
agent-usage --status           # Show cache state
agent-usage --hosts            # List configured hosts
agent-usage --init             # Create default config
agent-usage --log 50           # Show last 50 API calls from history
agent-usage --log-all          # Show all API call history
```

## Output Format

### Human-Readable

```
CODEX (local)   Session: 85% left (3h 45m) | Weekly: 70% left (6d 8h)
CLAUDE (local)  Session: LIMIT HIT (4h 30m) | Weekly: 55% left (5d 11h)
GEMINI (local)  Weekly: 85% left (14h 18m)
```

### JSON Output

Single provider object:

```json
{
  "provider": "codex",
  "host": "local",
  "source": "fresh",
  "account": {
    "email": "user@example.com",
    "plan": "pro"
  },
  "usage": {
    "session": {
      "percent_left": 75.0,
      "resets_at": "2026-04-07T22:00:00Z",
      "resets_at_ts": 1712512800,
      "resets_in": "4h 30m"
    },
    "weekly": {
      "percent_left": 60.0,
      "resets_at": "2026-04-14T00:00:00Z",
      "resets_at_ts": 1713158400,
      "resets_in": "6d 12h"
    },
    "extra": {}
  },
  "limits_exceeded": {
    "daily": false,
    "weekly": false
  },
  "waiting_for_reset": null,
  "error": null
}
```

Multi-provider output is an array of provider objects.

### Field Definitions

| Field | Type | Description |
|-------|------|-------------|
| `provider` | string | Provider name: `codex`, `claude`, `gemini`, `antigravity` |
| `host` | string | Host name from config: `local`, `htpc`, etc. |
| `source` | string\|null | Data source: `fresh`, `cached`, `waiting`, `null` |
| `account` | object\|null | Account information |
| `account.email` | string | User email address |
| `account.plan` | string | Plan type (`pro`, `free`, `claude-pro`, etc.) |
| `usage` | object\|null | Usage data |
| `usage.session` | object | Daily/session limit window |
| `usage.weekly` | object | Weekly limit window |
| `usage.session.percent_left` | float | Percent remaining (0-100) |
| `usage.session.resets_at` | string | ISO 8601 UTC timestamp when limit resets |
| `usage.session.resets_at_ts` | int | Unix timestamp (seconds since epoch) |
| `usage.session.resets_in` | string | Human-readable time until reset, derived from `resets_at_ts` at output time |
| `usage.weekly.*` | - | Same fields as session |
| `usage.extra` | object | Provider-specific data |
| `limits_exceeded` | object\|null | Limit status |
| `limits_exceeded.daily` | bool | True when session limit hit |
| `limits_exceeded.weekly` | bool | True when weekly limit hit |
| `waiting_for_reset` | object\|null | Present when waiting for reset |
| `waiting_for_reset.type` | string | `daily` or `weekly` |
| `waiting_for_reset.resets_at_ts` | int | Unix timestamp when resets |
| `waiting_for_reset.time_left_seconds` | int | Seconds until reset |
| `waiting_for_reset.time_left_human` | string | Human-readable time left, derived from `resets_at_ts` at output time |
| `error` | object\|null | Error details if failed |
| `error.type` | string | Error classification |
| `error.message` | string | Human-readable error |
| `error.recoverable` | bool | Can user fix manually? |

### Source Values

| Value | Meaning |
|-------|---------|
| `fresh` | Data from live API call |
| `cached` | Data from cache (TTL not expired, no new session activity) |
| `waiting` | Cached data, waiting for limit reset |
| `null` | No data available (error occurred) |

`resets_in` and `time_left_human` are always recomputed from timestamps when results are returned, including cached responses.

### Provider-Specific Extra Fields

**Codex:**
```json
"extra": {
  "credits": {
    "has_credits": true,
    "unlimited": false,
    "balance": "500"
  }
}
```

**Claude:**
```json
"extra": {
  "weekly_sonnet": {"percent_left": 65},
  "weekly_opus": {"percent_left": 40},
  "extra_usage": {
    "is_enabled": true,
    "monthly_limit": 1000,
    "used_credits": 250
  }
}
```

**Gemini:**
```json
"extra": {
  "model_quotas": [
    {"model_id": "gemini-2.5-pro", "percent_left": 80, "reset_description": "2h 30m"}
  ],
  "project_id": "my-project-123"
}
```

**Antigravity:**
```json
"extra": {
  "model_quotas": [
    {"label": "Claude 3.5 Sonnet", "model_id": "claude-3-5-sonnet", "percent_left": 75}
  ],
  "prompt_credits": 500,
  "flow_credits": 100
}
```

### Error Output

```json
{
  "provider": "gemini",
  "host": "local",
  "source": null,
  "account": null,
  "usage": null,
  "limits_exceeded": null,
  "waiting_for_reset": null,
  "error": {
    "type": "token_expired",
    "message": "Token expired - run 'gemini' to refresh",
    "recoverable": true
  }
}
```

**Error Types:**
- `token_expired` - OAuth token needs refresh
- `connection_failed` - Network/API connection issue
- `auth_error` - Authentication failed
- `process_not_found` - Antigravity LSP not running
- `config_missing` - Config file not found
- `unknown` - Uncategorized error

### Waiting for Reset Output

```json
{
  "provider": "codex",
  "host": "htpc",
  "source": "waiting",
  "waiting_for_reset": {
    "type": "daily",
    "resets_at_ts": 1712512800,
    "time_left_seconds": 16200,
    "time_left_human": "4h 30m"
  }
}
```

### Time Formatting

- `< 1 hour`: `Xm` (e.g., `45m`)
- `1-24 hours`: `Xh Xm` (e.g., `4h 30m`)
- `> 24 hours`: `Xd Xh` (e.g., `6d 8h`)

### Timestamp Standards

- `resets_at`: ISO 8601 UTC format (`YYYY-MM-DDTHH:MM:SSZ`)
- `resets_at_ts`: Unix timestamp (integer, seconds since epoch)

## Smart Caching

### Decision Logic

```
1. No cache → Call API

2. Limits exceeded → Check reset time:
   - now < resets_at_ts → Return cached with source: "waiting"
   - now >= resets_at_ts → Call API (reset happened)

3. TTL expired → Call API

4. Remote host → No session monitoring, return cached if TTL ok

5. Local host → Check newest session file timestamp:
   - New activity detected → Call API
   - No new activity → Return cached
```

### Session File Monitoring

Detects new usage by checking newest session file timestamp:

| Provider | Path |
|----------|------|
| Codex | `~/.codex/sessions/**/*.jsonl` |
| Claude | `~/.claude/projects/**/*.jsonl` |
| Gemini | `~/.gemini/tmp/*/chats/*.json` |

## Supported Providers

| Provider | Method | Requirements |
|----------|--------|--------------|
| Codex | JSON-RPC via `codex app-server` | Codex CLI installed |
| Claude | OAuth API | Claude CLI authenticated |
| Gemini | Cloud Code API | Gemini CLI authenticated |
| Antigravity | LSP probe | Antigravity app running |

### Codex

Spawns `codex -s read-only -a untrusted app-server` and sends JSON-RPC commands:
- `initialize` → handshake
- `account/rateLimits/read` → usage data

Returns: session/weekly usage windows, credits balance.

### Claude

Reads OAuth token from `~/.claude/.credentials.json`, calls:

```
GET https://api.anthropic.com/api/oauth/usage
Headers: Authorization: Bearer <token>, anthropic-beta: oauth-2025-04-20
```

Returns: session/weekly utilization, per-model quotas.

**Token expiry**: Run `claude` CLI to refresh.

### Gemini

Reads OAuth token from `~/.gemini/oauth_creds.json`, calls:

```
POST https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist
POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota
```

Returns: per-model quota buckets with remaining fraction.

**Token expiry**: Run `gemini` CLI to refresh.

### Antigravity

Finds running Antigravity LSP process, extracts CSRF token from CLI args, probes HTTPS endpoints:

```
POST https://localhost:<port>/GetUserStatus
Headers: X-CSRF-Token: <token>
SSL: CERT_NONE (self-signed cert)
```

**Requires**: Antigravity app must be running.

## SSH Remote Execution

For remote hosts, the CLI:

1. Copies provider script to `/tmp/agent_usage/` on remote
2. Executes via SSH
3. Parses JSON output
4. Saves to local cache (no remote writes)

## File Structure

```
agent-usage/
├── agent_usage.py          # Main CLI
├── providers/
│   ├── __init__.py
│   ├── base.py               # Unified output dataclass
│   ├── codex.py              # Codex provider
│   ├── claude.py             # Claude provider
│   ├── gemini.py             # Gemini provider
│   └── antigravity.py        # Antigravity provider
├── cache.py                  # Cache management
├── session_monitor.py        # Session file monitoring
├── remote.py                 # SSH execution
├── config.py                 # TOML config parsing
├── config.toml               # Example config
└── README.md                 # This file
```

## Standalone Provider Scripts

Individual provider scripts can be run directly:

```bash
cd providers
python codex.py --json
python claude.py --json
python gemini.py --json
python antigravity.py --json
```

## Cache Location

- Config: `~/.agent-usage/config.toml`
- Cache: `~/.agent-usage/cache.json`
- API Log: `~/.agent-usage/api_calls.log`

## API Call Logging

All API calls are logged to `~/.agent-usage/api_calls.log` for monitoring frequency and debugging.

Log format: `TIMESTAMP | PROVIDER@HOST | REASON | STATUS | ERROR`

Example log entries:
```
2026-04-10 10:22:08 | codex@local | api_called | OK
2026-04-10 10:22:09 | claude@local | api_called | OK
2026-04-10 10:22:13 | gemini@local | api_called | FAIL | Token expired
```

Use `--log N` to view last N calls or `--log-all` for complete history.

## Requirements

- Python 3.11+ (for tomllib)
- No external packages (stdlib only)
- SSH access for remote hosts

## Risks

All methods use internal/reverse-engineered APIs:
- **No stability guarantees** - could break with provider updates
- **No official documentation** - protocols discovered empirically
- **Potential ToS concerns** - using internal endpoints

| Risk | Codex | Claude | Gemini | Antigravity |
|------|-------|--------|--------|-------------|
| Internal API | Yes | Yes | Yes (v1internal) | Yes |
| Token refresh needed | No | Yes | Yes | No |
| Requires app running | No | No | No | Yes |
| SSL verification | Yes | Yes | Yes | No |

## License

MIT
