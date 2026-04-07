# AgentTracker GNOME Extension

Monitor AI coding assistant usage limits with visual progress bars in GNOME Shell.

## Features

- **Panel Indicator**: Shows multiple providers in the top bar (e.g., "Codex:85% Claude:92%")
- **Popup Menu**: Full detailed table with visual progress bars
- **Progress Bars**: Visual representation of remaining percentage
- **Color Coding**: Green (>50%), Yellow (20-50%), Red (<20% or limit hit)
- **Error Handling**: Full visibility of errors with retry option
- **Settings**: Configure which providers to show, refresh interval, appearance

## Installation

### Prerequisites

1. Install the AgentTracker CLI system-wide:
   ```bash
   sudo cp agent_tracker.py /usr/local/bin/agent_tracker
   sudo chmod +x /usr/local/bin/agent_tracker
   ```

2. Install the GNOME extension:

   **Option 1: Manual installation**
   ```bash
   mkdir -p ~/.local/share/gnome-shell/extensions/agent-tracker@onesvatas
   cp -r agent-tracker-extension/* ~/.local/share/gnome-shell/extensions/agent-tracker@onesvatas/
   
   # Install schema
   mkdir -p ~/.local/share/glib-2.0/schemas
   cp agent-tracker-extension/org.gnome.shell.extensions.agent-tracker.gschema.xml ~/.local/share/glib-2.0/schemas/
   glib-compile-schemas ~/.local/share/glib-2.0/schemas/
   
   # Restart GNOME Shell
   # On Xorg: Alt+F2, type 'r', press Enter
   # On Wayland: Log out and log back in
   ```

   **Option 2: Using gnome-extensions CLI**
   ```bash
   gnome-extensions install --force agent-tracker@onesvatas.shell-extension.zip
   ```

3. Enable the extension:
   ```bash
   gnome-extensions enable agent-tracker@onesvatas
   ```

## Usage

### Panel Indicator

The top bar shows configured providers in format: `Provider:XX%`

- Green text: Normal usage
- Red text: Limit hit or error
- `Provider:E`: Error state

### Popup Menu

Click the indicator to see:

1. **Provider Sections**: Each provider/host pair with:
   - Session progress bar (short-term limit)
   - Weekly progress bar (long-term limit)
   - Reset countdown timer
   - Extra provider-specific info (credits, model quotas)

2. **Progress Bars**: Visual bars showing remaining percentage
   - Green: >50% remaining
   - Yellow: 20-50% remaining  
   - Red: <20% remaining or limit hit

3. **Actions**:
   - "Refresh Now": Force immediate update
   - "Settings": Open configuration

### Settings

Configure via right-click → Settings or from popup menu:

1. **Panel Providers**: Select which providers appear in the top bar
   - Leave empty to show all
   - Select specific provider@host combinations

2. **Refresh Interval**: How often to fetch data (2-60 seconds)

3. **Appearance**: Toggle progress bars and extra info display

## Data Source

The extension calls `agent_tracker --json` every N seconds (configurable).

Expected JSON format (see output.md):
```json
[
  {
    "provider": "codex",
    "host": "local",
    "source": "fresh",
    "usage": {
      "session": {"percent_left": 85, "resets_in": "3h 45m"},
      "weekly": {"percent_left": 70, "resets_in": "6d 8h"}
    },
    "error": null
  }
]
```

## Troubleshooting

### Extension shows "Error"

- Check if `agent_tracker` CLI is installed: `which agent_tracker`
- Test CLI manually: `agent_tracker --json`
- Check for Python errors: `agent_tracker --json 2>&1`

### Progress bars not showing

- Ensure settings has "Show Progress Bars" enabled
- Check that CLI returns valid `percent_left` values

### Data not updating

- Click "Refresh Now" in popup menu
- Check refresh interval in settings (default 5s)
- Verify CLI is not timing out (>5s timeout limit)

### Settings not saving

- Ensure schema is compiled: `glib-compile-schemas ~/.local/share/glib-2.0/schemas/`
- Check schema file exists: `ls ~/.local/share/glib-2.0/schemas/org.gnome.shell.extensions.agent-tracker.gschema.xml`

## Technical Details

- **Async Execution**: Uses `Gio.Subprocess` with async I/O to avoid UI blocking
- **Error Resilience**: Caches last successful result, shows retry after failures
- **Progress Bars**: Custom `St.DrawingArea` with Cairo drawing and rounded corners
- **Settings**: GSettings schema with Adw preferences UI
- **Compatibility**: GNOME Shell 45, 46, 47

## File Structure

```
agent-tracker-extension/
├── extension.js                 # Main extension logic
├── prefs.js                     # Settings UI
├── stylesheet.css               # Custom styling
├── metadata.json                # Extension metadata
└── org.gnome.shell.extensions.agent-tracker.gschema.xml  # Settings schema
```

## License

MIT