# agent-usage GNOME Extension

Monitor AI coding assistant usage limits with visual progress bars in GNOME Shell.

## Features

- **Panel Indicator**: Shows multiple providers in the top bar with percent or limit scope (for example `codex: 85%`, `claude: weekly`)
- **Popup Menu**: GNOME-native provider cards with live countdowns, freshness hints, and clearer status badges
- **Progress Bars**: Visual representation of remaining percentage
- **Color Coding**: Uses configurable warning and critical thresholds from preferences
- **Error Handling**: Full visibility of errors with retry option
- **Settings**: Configure panel providers, refresh interval, thresholds, and reset timestamp detail

## Installation

### Prerequisites

1. Install the agent-usage CLI system-wide:
   ```bash
   sudo cp agent-usage.py /usr/local/bin/agent-usage
   sudo chmod +x /usr/local/bin/agent-usage
   ```

2. Install the GNOME extension:

   **Option 1: Manual installation**
   ```bash
   mkdir -p ~/.local/share/gnome-shell/extensions/agent-usage@onesvatas
   cp -r agent-usage-extension/* ~/.local/share/gnome-shell/extensions/agent-usage@onesvatas/
   
   # Install schema
mkdir -p ~/.local/share/glib-2.0/schemas
    cp agent-usage-extension/schemas/org.gnome.shell.extensions.agent-usage.gschema.xml ~/.local/share/glib-2.0/schemas/
    glib-compile-schemas ~/.local/share/glib-2.0/schemas/
   
   # Restart GNOME Shell
   # On Xorg: Alt+F2, type 'r', press Enter
   # On Wayland: Log out and log back in
   ```

   **Option 2: Using gnome-extensions CLI**
   ```bash
   gnome-extensions install --force agent-usage@onesvatas.shell-extension.zip
   ```

3. Enable the extension:
   ```bash
   gnome-extensions enable agent-usage@onesvatas
   ```

## Usage

### Panel Indicator

The top bar shows configured providers in format: `Provider:XX%`

- Active provider: `provider: XX%`
- Weekly-limited provider: `provider: weekly`
- Session-limited provider: `provider: session`
- Error state: `provider: ERR`

### Popup Menu

Click the indicator to see:

1. **Provider Sections**: Each provider/host pair with:
   - Session progress bar (short-term limit)
   - Weekly progress bar (long-term limit)
   - Live reset countdown timer
   - Exact UTC reset timestamp
   - Freshness hint (`Live data`, `Cached`, `Waiting for reset`)
   - Extra provider-specific info (credits, model quotas)

2. **Progress Bars**: Visual bars showing remaining percentage
   - Green: healthy remaining capacity
   - Amber: at or below warning threshold
   - Red: at or below critical threshold, or limit hit

3. **Actions**:
   - "Refresh Now": Force immediate update
   - "Settings": Open configuration

### Settings

Configure via right-click → Settings or from popup menu:

1. **Panel Providers**: Select which providers appear in the top bar
   - Dynamically loaded from `agent-usage --hosts`
   - Leave empty to show all
   - Select specific `provider@host` combinations

2. **Refresh Interval**: How often to fetch data (1-60 minutes)

3. **Appearance**:
   - Toggle progress bars and extra info
   - Show or hide exact UTC reset timestamps
   - Set warning and critical percentage thresholds

## Data Source

The extension calls `agent-usage --json` every N minutes (configurable).
Relative countdowns in the popup are also recomputed live from `resets_at_ts`, so cached data does not drift visually while the popup is open.

Expected JSON format:
```json
[
  {
    "provider": "codex",
    "host": "local",
    "source": "fresh",
    "usage": {
      "session": {"percent_left": 85, "resets_at_ts": 1775820770, "resets_in": "3h 45m"},
      "weekly": {"percent_left": 70, "resets_at_ts": 1776407570, "resets_in": "6d 8h"}
    },
    "cache_reason": "ttl_valid",
    "error": null
  }
]
```

## Troubleshooting

### Extension shows "Error"

- Check if `agent-usage` CLI is installed: `which agent-usage`
- Test CLI manually: `agent-usage --json`
- Check for Python errors: `agent-usage --json 2>&1`

### Progress bars not showing

- Ensure settings has "Show Progress Bars" enabled
- Check that CLI returns valid `percent_left` values

### Data not updating

- Click "Refresh Now" in popup menu
- Check refresh interval in settings (default 5m)
- Verify CLI is not timing out (>5s timeout limit)

### Settings not saving

- Ensure schema is compiled: `glib-compile-schemas ~/.local/share/glib-2.0/schemas/`
- Check schema file exists: `ls ~/.local/share/gnome-shell/extensions/agent-usage@onesvatas/schemas/`

## Technical Details

- **Async Execution**: Uses `Gio.Subprocess` with async I/O to avoid UI blocking
- **Error Resilience**: Caches last successful result, shows retry after failures
- **Progress Bars**: Custom `St.DrawingArea` with Cairo drawing and rounded corners
- **Settings**: GSettings schema with Adw preferences UI
- **Compatibility**: GNOME Shell 45, 46, 47

## File Structure

```
agent-usage-extension/
├── extension.js                 # Main extension logic
├── prefs.js                     # Settings UI
├── stylesheet.css               # Custom styling
├── metadata.json                # Extension metadata
└── schemas/
    └── org.gnome.shell.extensions.agent-usage.gschema.xml  # Settings schema
```

## License

MIT
