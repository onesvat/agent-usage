# AgentTracker Output Format Specification

## Overview

All outputs from AgentTracker CLI follow a standardized JSON format for consistency across providers and hosts.

---

## Base Output Structure

Every provider output contains these fields:

```json
{
  "provider": "string",
  "host": "string",
  "source": "string|null",
  "account": "object|null",
  "usage": "object|null",
  "limits_exceeded": "object|null",
  "waiting_for_reset": "object|null",
  "error": "object|null"
}
```

---

## Field Definitions

### Required Fields

| Field | Type | Description | Values |
|-------|------|-------------|--------|
| `provider` | string | AI agent provider name | `codex`, `claude`, `gemini`, `antigravity` |
| `host` | string | Host name from config | `local`, `htpc`, `workstation`, etc. |
| `source` | string\|null | Data source type | `fresh`, `cached`, `waiting`, `null` |

---

### Account Object

```json
{
  "email": "user@example.com",
  "plan": "pro"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | No | User email address |
| `plan` | string | No | Plan type (`pro`, `free`, `claude-pro`, etc.) |

---

### Usage Object

```json
{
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
}
```

#### Session/Weekly Window Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `percent_left` | float | No | Percent remaining (0-100) |
| `resets_at` | string | No | ISO 8601 UTC timestamp when limit resets |
| `resets_at_ts` | int | No | Unix timestamp (seconds since epoch) |
| `resets_in` | string | No | Human-readable time until reset |

#### Extra Object

Provider-specific data that varies by provider:

**Codex extra:**
```json
{
  "credits": {
    "has_credits": true,
    "unlimited": false,
    "balance": "500"
  }
}
```

**Claude extra:**
```json
{
  "weekly_sonnet": { "percent_left": 65 },
  "weekly_opus": { "percent_left": 40 },
  "extra_usage": {
    "is_enabled": true,
    "monthly_limit": 1000,
    "used_credits": 250
  }
}
```

**Gemini extra:**
```json
{
  "model_quotas": [
    {
      "model_id": "gemini-2.5-pro",
      "percent_left": 80,
      "reset_description": "Resets in 2h 30m"
    }
  ],
  "project_id": "my-project-123"
}
```

**Antigravity extra:**
```json
{
  "model_quotas": [
    {
      "label": "Claude 3.5 Sonnet",
      "model_id": "claude-3-5-sonnet",
      "percent_left": 75
    }
  ],
  "prompt_credits": 500,
  "flow_credits": 100
}
```

---

### Limits Exceeded Object

```json
{
  "daily": false,
  "weekly": false
}
```

| Field | Type | Description |
|-------|------|-------------|
| `daily` | bool | True when session limit is hit (percent_left = 0) |
| `weekly` | bool | True when weekly limit is hit (percent_left = 0) |

---

### Waiting for Reset Object

Present only when `source = "waiting"`:

```json
{
  "type": "daily",
  "resets_at_ts": 1712512800,
  "time_left_seconds": 16200,
  "time_left_human": "4h 30m"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | `daily` or `weekly` - which limit is exceeded |
| `resets_at_ts` | int | Unix timestamp when limit resets |
| `time_left_seconds` | int | Seconds until reset |
| `time_left_human` | string | Human-readable time left |

---

### Error Object

```json
{
  "type": "token_expired",
  "message": "Token expired - run 'gemini' to refresh",
  "recoverable": true
}
```

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | Error classification |
| `message` | string | Human-readable error message |
| `recoverable` | bool | Can user fix manually? |

**Error Types:**
- `token_expired` - OAuth token needs refresh
- `connection_failed` - Network/API connection issue
- `auth_error` - Authentication failed
- `process_not_found` - Antigravity LSP not running
- `config_missing` - Config file not found
- `unknown` - Uncategorized error

---

## Source Values

| Value | Meaning | Context |
|-------|---------|---------|
| `fresh` | Data from live API call | Normal refresh |
| `cached` | Data from cache | TTL not expired, no new session activity |
| `waiting` | Cached data, waiting for reset | Limits exceeded, reset time not passed |
| `null` | No data available | Error occurred |

---

## Complete Examples

### Example 1: Successful Fresh Fetch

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
      "percent_left": 85.5,
      "resets_at": "2026-04-07T22:00:00Z",
      "resets_at_ts": 1712512800,
      "resets_in": "3h 45m"
    },
    "weekly": {
      "percent_left": 70.2,
      "resets_at": "2026-04-14T00:00:00Z",
      "resets_at_ts": 1713158400,
      "resets_in": "6d 8h"
    },
    "extra": {
      "credits": {
        "has_credits": true,
        "unlimited": false,
        "balance": "500"
      }
    }
  },
  "limits_exceeded": {
    "daily": false,
    "weekly": false
  },
  "waiting_for_reset": null,
  "error": null
}
```

---

### Example 2: Cached Data

```json
{
  "provider": "claude",
  "host": "local",
  "source": "cached",
  "account": {
    "plan": "claude-pro"
  },
  "usage": {
    "session": {
      "percent_left": 92,
      "resets_at": "2026-04-07T21:00:00Z",
      "resets_at_ts": 1712509200,
      "resets_in": "2h 45m"
    },
    "weekly": {
      "percent_left": 55,
      "resets_at": "2026-04-13T00:00:00Z",
      "resets_at_ts": 1713072000,
      "resets_in": "5d 11h"
    },
    "extra": {
      "weekly_sonnet": {
        "percent_left": 65
      },
      "weekly_opus": {
        "percent_left": 40
      }
    }
  },
  "limits_exceeded": {
    "daily": false,
    "weekly": false
  },
  "waiting_for_reset": null,
  "error": null
}
```

---

### Example 3: Waiting for Reset (Daily Limit Hit)

```json
{
  "provider": "codex",
  "host": "htpc",
  "source": "waiting",
  "account": {
    "email": "user@example.com",
    "plan": "pro"
  },
  "usage": {
    "session": {
      "percent_left": 0,
      "resets_at": "2026-04-07T22:00:00Z",
      "resets_at_ts": 1712512800,
      "resets_in": "4h 30m"
    },
    "weekly": {
      "percent_left": 45,
      "resets_at": "2026-04-14T00:00:00Z",
      "resets_at_ts": 1713158400,
      "resets_in": "6d 12h"
    },
    "extra": {}
  },
  "limits_exceeded": {
    "daily": true,
    "weekly": false
  },
  "waiting_for_reset": {
    "type": "daily",
    "resets_at_ts": 1712512800,
    "time_left_seconds": 16200,
    "time_left_human": "4h 30m"
  },
  "error": null
}
```

---

### Example 4: Error State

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

---

### Example 5: Connection Error

```json
{
  "provider": "antigravity",
  "host": "local",
  "source": null,
  "account": null,
  "usage": null,
  "limits_exceeded": null,
  "waiting_for_reset": null,
  "error": {
    "type": "process_not_found",
    "message": "Antigravity language server not found. Is Antigravity running?",
    "recoverable": true
  }
}
```

---

## Multi-Provider Output

When checking multiple providers or hosts, output is an array:

```json
[
  {
    "provider": "codex",
    "host": "local",
    "source": "cached",
    "account": {"email": "user@example.com", "plan": "pro"},
    "usage": {
      "session": {"percent_left": 85, "resets_at": "2026-04-07T22:00:00Z", "resets_at_ts": 1712512800, "resets_in": "3h 45m"},
      "weekly": {"percent_left": 70, "resets_at": "2026-04-14T00:00:00Z", "resets_at_ts": 1713158400, "resets_in": "6d 8h"}
    },
    "limits_exceeded": {"daily": false, "weekly": false},
    "waiting_for_reset": null,
    "error": null
  },
  {
    "provider": "claude",
    "host": "local",
    "source": "fresh",
    "account": {"plan": "claude-pro"},
    "usage": {
      "session": {"percent_left": 92, "resets_at": "2026-04-07T21:00:00Z", "resets_at_ts": 1712509200, "resets_in": "2h 45m"},
      "weekly": {"percent_left": 55, "resets_at": "2026-04-13T00:00:00Z", "resets_at_ts": 1713072000, "resets_in": "5d 11h"}
    },
    "limits_exceeded": {"daily": false, "weekly": false},
    "waiting_for_reset": null,
    "error": null
  },
  {
    "provider": "codex",
    "host": "htpc",
    "source": "waiting",
    "account": {"email": "user@example.com", "plan": "pro"},
    "usage": {
      "session": {"percent_left": 0, "resets_at": "2026-04-07T22:00:00Z", "resets_at_ts": 1712512800, "resets_in": "4h 30m"},
      "weekly": {"percent_left": 45, "resets_at": "2026-04-14T00:00:00Z", "resets_at_ts": 1713158400, "resets_in": "6d 12h"}
    },
    "limits_exceeded": {"daily": true, "weekly": false},
    "waiting_for_reset": {"type": "daily", "resets_at_ts": 1712512800, "time_left_seconds": 16200, "time_left_human": "4h 30m"},
    "error": null
  },
  {
    "provider": "gemini",
    "host": "local",
    "source": null,
    "account": null,
    "usage": null,
    "limits_exceeded": null,
    "waiting_for_reset": null,
    "error": {"type": "token_expired", "message": "Token expired - run 'gemini' to refresh", "recoverable": true}
  }
]
```

---

## Human-Readable Output Format

When not using `--json`, output is formatted for terminal display:

```
CODEX (local)      Session: 85% left (3h 45m)    Weekly: 70% left (6d 8h)
CLAUDE (local)     Session: 92% left (2h 45m)    Weekly: 55% left (5d 11h)
CODEX (htpc)       Session: LIMIT HIT (4h 30m)   Weekly: 45% left (6d 12h)
GEMINI (local)     Error: Token expired - run 'gemini' to refresh
```

### Formatting Rules

- **Provider name**: UPPERCASE, left-aligned, 10 chars
- **Host**: lowercase in parentheses
- **Session status**:
  - Normal: `XX% left (time until reset)`
  - Limit hit: `LIMIT HIT (time until reset)`
- **Weekly status**: `XX% left (time until reset)`
- **Error**: `Error: <message>`
- **Waiting**: Show which limit and when it resets

---

## Timestamp Standards

### ISO 8601 Format

All `resets_at` fields use ISO 8601 UTC format:
- Format: `YYYY-MM-DDTHH:MM:SSZ`
- Example: `2026-04-07T22:00:00Z`
- Always UTC (Z suffix)

### Unix Timestamp

All `resets_at_ts` fields are Unix timestamps:
- Type: integer
- Unit: seconds since epoch
- Example: `1712512800`

### Human-Readable Format

All `resets_in` and `time_left_human` fields use:
- `< 1 hour`: `Xm` (e.g., `45m`)
- `1-24 hours`: `Xh Xm` (e.g., `4h 30m`)
- `> 24 hours`: `Xd Xh` (e.g., `6d 8h`)

---

## Null vs Missing Fields

- Fields that have no value are `null`, not omitted
- This ensures consistent structure for parsing
- Example: `"account": null` when account info unavailable

---

## Validation Rules

### Percent Left

- Range: 0-100
- Type: float (can have decimals)
- `0` means limit exceeded
- `100` means no usage

### Source

- Must be one of: `fresh`, `cached`, `waiting`, `null`
- `null` only when `error` is present
- `waiting` only when `waiting_for_reset` is present

### Limits Exceeded

- `daily: true` requires `usage.session.percent_left = 0`
- `weekly: true` requires `usage.weekly.percent_left = 0`
- Can both be `true` simultaneously

### Waiting for Reset

- Only present when `source = "waiting"`
- `type` must match which limit is exceeded
- `time_left_seconds` should be positive (otherwise should have called API)