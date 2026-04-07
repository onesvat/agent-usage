# Agent Tracker

CLI tools to fetch usage statistics from AI coding assistants.

## Supported Providers

| Provider | Script | Method |
|----------|--------|--------|
| Codex | `codex_rpc.py` | JSON-RPC via `codex app-server` |
| Claude | `claude_oauth.py` | OAuth API |
| Gemini | `gemini_oauth.py` | Cloud Code API |
| Antigravity | `antigravity_lsp.py` | LSP probe (requires app running) |

## Requirements

- Python 3.8+ (stdlib only, no external dependencies)
- Provider CLI installed and authenticated

## Usage

```bash
# Codex
python codex_rpc.py [--json]

# Claude
python claude_oauth.py [--json] [--debug]

# Gemini
python gemini_oauth.py [--json] [--debug]

# Antigravity (requires Antigravity app running)
python antigravity_lsp.py [--json]
```

## How It Works

### Codex (`codex_rpc.py`)
Spawns `codex -s read-only -a untrusted app-server` and sends JSON-RPC commands:
- `initialize` → handshake
- `account/rateLimits/read` → usage data

Returns: primary/secondary usage windows, credits balance.

### Claude (`claude_oauth.py`)
Reads OAuth token from `~/.claude/.credentials.json`, calls:
```
GET https://api.anthropic.com/api/oauth/usage
Headers: Authorization: Bearer <token>, anthropic-beta: oauth-2025-04-20
```

Returns: 5-hour/7-day utilization, per-model quotas.

**Token expiry**: Script reports expiry. Run `claude` CLI to refresh.

### Gemini (`gemini_oauth.py`)
Reads OAuth token from `~/.gemini/oauth_creds.json`, calls:
```
POST https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist
POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota
```

Returns: per-model quota buckets with remaining fraction.

**Token expiry**: Script reports expiry. Run `gemini` CLI to refresh.

### Antigravity (`antigravity_lsp.py`)
Finds running Antigravity LSP process, extracts CSRF token from CLI args, probes HTTPS endpoints:
```
POST https://localhost:<port>/GetUserStatus
Headers: X-CSRF-Token: <token>
SSL: CERT_NONE (self-signed cert)
```

Returns: quota data.

**Requires**: Antigravity app must be running.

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

## Output Format

Human-readable by default. Use `--json` for machine-readable output.

Example (Codex):
```
=== Codex Usage ===
Session:  45% left (resets in 2h 15m)
Weekly:   78% left (resets in 5d 12h)
Credits:  12.50
```

Example (Claude, `--json`):
```json
{
  "session": {"used_percent": 55, "resets_at": "2024-01-15T10:00:00Z"},
  "weekly": {"used_percent": 22, "resets_at": "2024-01-20T00:00:00Z"},
  "plan": "pro"
}
```

## License

MIT