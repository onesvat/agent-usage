# AgentTracker CLI Implementation Plan

## Overview

Unified CLI tool to track AI agent usage (Codex, Claude, Gemini, Antigravity) across multiple hosts with smart caching and session monitoring.

---

## Architecture

```
agent_tracker.py          # Main CLI entry point
├── config.py             # TOML config parsing
├── cache.py              # Multi-host cache + TTL logic
├── session_monitor.py    # Newest file timestamp monitoring
├── remote.py             # SSH execution (scp to /tmp)
└── providers/
    ├── base.py           # Unified output + reset time standardization
    ├── codex.py          # Codex provider
    ├── claude.py         # Claude provider
    ├── gemini.py         # Gemini provider
    └── antigravity.py    # Antigravity provider
```

---

## Unified JSON Output Format

### Single Provider Output

```json
{
  "provider": "codex",
  "host": "local",
  "source": "fresh|cached|waiting|null",
  "account": {
    "email": "user@example.com",
    "plan": "pro"
  },
  "usage": {
    "session": {
      "percent_left": 75,
      "resets_at": "2026-04-07T22:00:00Z",
      "resets_at_ts": 1712512800,
      "resets_in": "4h 30m"
    },
    "weekly": {
      "percent_left": 60,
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

### Multi-Provider Output

Array of provider objects when checking multiple providers/hosts.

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
    "type": "token_expired|connection_failed|auth_error|unknown",
    "message": "Token expired - run 'gemini' to refresh",
    "recoverable": true
  }
}
```

### Waiting for Reset Output

```json
{
  "provider": "codex",
  "host": "htpc",
  "source": "waiting",
  "waiting_for_reset": {
    "type": "daily|weekly",
    "resets_at_ts": 1712512800,
    "time_left_seconds": 16200,
    "time_left_human": "4h 30m"
  }
}
```

---

## Config File Format (TOML)

Location: `~/.agenttracker/config.toml`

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

[defaults]
providers = ["codex", "claude", "gemini"]
```

---

## Cache File Structure

Location: `~/.agenttracker/cache.json`

```json
{
  "hosts": {
    "local": {
      "providers": {
        "codex": {
          "last_checked": 1712476800,
          "cached_usage": {},
          "session_state": {
            "newest_file": "rollout-2026-04-07T18-45.jsonl",
            "newest_ts": 1712476700
          }
        }
      }
    },
    "htpc": {
      "providers": {
        "codex": {
          "last_checked": 1712475500,
          "cached_usage": {},
          "session_state": null
        }
      }
    }
  }
}
```

---

## Smart Lookup Logic

### Decision Flow

```
1. No cache → CALL API

2. Limits exceeded → Check reset time:
   - now < resets_at_ts → SKIP (waiting for reset)
   - now >= resets_at_ts → CALL API

3. TTL expired → CALL API

4. Remote host → No session monitoring, return cached if TTL ok

5. Local host → Check newest session file timestamp:
   - newest_ts > cached newest_ts → CALL API
   - newest_ts <= cached newest_ts → RETURN CACHED
```

### Session File Monitoring

**Codex**: 
- Path: `~/.codex/sessions/`
- Pattern: `**/*.jsonl`
- Get newest by mtime

**Claude**:
- Path: `~/.claude/projects/`
- Pattern: `**/*.jsonl`
- Get newest by mtime

**Gemini**:
- Path: `~/.gemini/tmp/`
- Pattern: `**/chats/*.json`
- Get newest by mtime

---

## SSH Remote Execution

### Process

1. SCP provider scripts to remote `/tmp/agent_tracker/`
2. SSH execute: `python3 /tmp/agent_tracker/providers/{provider}.py --json`
3. Parse JSON stdout
4. Save to LOCAL cache (no remote writes)

### Implementation

```python
def fetch_remote(host_config, provider):
    ssh_alias = host_config["ssh_alias"]
    script_path = f"providers/{provider}.py"
    
    # SCP script to remote
    subprocess.run([
        "scp", "-o", "ConnectTimeout=10",
        script_path, f"{ssh_alias}:/tmp/agent_tracker/"
    ])
    
    # Execute and capture output
    result = subprocess.run([
        "ssh", "-o", "ConnectTimeout=10", ssh_alias,
        "python3", f"/tmp/agent_tracker/{provider}.py", "--json"
    ], capture_output=True, text=True)
    
    return json.loads(result.stdout)
```

---

## Implementation Tasks

### Phase 1: Core Infrastructure

| Task | File | Description |
|------|------|-------------|
| 1.1 | `providers/base.py` | Unified output dataclass + helper functions |
| 1.2 | `config.py` | TOML config parsing with defaults |
| 1.3 | `cache.py` | Cache read/write + TTL logic |
| 1.4 | `session_monitor.py` | Newest file detection for each provider |

### Phase 2: Provider Refactoring

| Task | File | Description |
|------|------|-------------|
| 2.1 | `providers/codex.py` | Refactor codex_rpc.py to unified output |
| 2.2 | `providers/claude.py` | Refactor claude_oauth.py to unified output |
| 2.3 | `providers/gemini.py` | Refactor gemini_oauth.py to unified output |
| 2.4 | `providers/antigravity.py` | Refactor antigravity_lsp.py to unified output |

### Phase 3: CLI & Remote

| Task | File | Description |
|------|------|-------------|
| 3.1 | `remote.py` | SSH execution logic |
| 3.2 | `agent_tracker.py` | Main CLI orchestrator |

### Phase 4: Documentation

| Task | File | Description |
|------|------|-------------|
| 4.1 | `config.toml` | Example config file |
| 4.2 | `README.md` | Usage documentation |

---

## CLI Commands

```bash
agent-tracker                    # all hosts + all configured providers
agent-tracker --host local       # only local host
agent-tracker --host htpc        # only htpc host
agent-tracker codex              # only codex provider (all hosts)
agent-tracker codex --host local # codex on local only
agent-tracker --refresh          # force API calls (ignore cache)
agent-tracker --json             # JSON output
agent-tracker status             # show cache state
agent-tracker hosts              # list configured hosts
agent-tracker init               # create default config
```

---

## Human-Readable Output Format

```
CODEX (local)      Session: 85% left (3h 45m)    Weekly: 70% left (6d 8h)
CLAUDE (local)     Session: 92% left (2h 45m)    Weekly: 55% left (5d 11h)
CODEX (htpc)       Session: LIMIT HIT (4h 30m)   Weekly: 45% left (6d 12h)
GEMINI (local)     Error: Token expired - run 'gemini' to refresh
```

---

## Key Implementation Details

### Reset Time Standardization

All providers must output:
- `resets_at`: ISO 8601 UTC string
- `resets_at_ts`: Unix timestamp (int)
- `resets_in`: Human readable string

### Percent Left Calculation

```python
def calculate_percent_left(used_percent):
    """Convert used_percent to percent_left"""
    if used_percent is None:
        return None
    return max(0, 100 - used_percent)
```

### Limits Exceeded Detection

```python
def detect_limits_exceeded(usage):
    daily = usage.get("session", {}).get("percent_left", 100) == 0
    weekly = usage.get("weekly", {}).get("percent_left", 100) == 0
    return {"daily": daily, "weekly": weekly}
```

### Time Formatting

```python
def format_time_left(seconds):
    """Convert seconds to human readable string"""
    if seconds <= 0:
        return "now"
    
    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    
    if hours > 24:
        days = hours // 24
        return f"{days}d {hours % 24}h"
    elif hours > 0:
        return f"{hours}h {minutes}m"
    else:
        return f"{minutes}m"
```

---

## Dependencies

- Python 3.11+ (for tomllib)
- No external packages (stdlib only)
- SSH access for remote hosts

---

## Files to Create/Modify

### New Files
- `providers/__init__.py`
- `providers/base.py`
- `providers/codex.py`
- `providers/claude.py`
- `providers/gemini.py`
- `providers/antigravity.py`
- `config.py`
- `cache.py`
- `session_monitor.py`
- `remote.py`
- `agent_tracker.py`
- `config.toml`

### Files to Keep (Reference)
- `codex_rpc.py` - will be refactored into `providers/codex.py`
- `claude_oauth.py` - will be refactored into `providers/claude.py`
- `gemini_oauth.py` - will be refactored into `providers/gemini.py`
- `antigravity_lsp.py` - will be refactored into `providers/antigravity.py`

---

## Testing Strategy

1. Test each provider standalone: `python providers/codex.py --json`
2. Test cache logic: TTL, limits exceeded, session monitoring
3. Test remote execution: SSH to configured host
4. Test CLI: all command variations