# Installation Guide

## Quick Install (Recommended)

### Option A: Pip Install (Development Mode)
**Best for development** - keeps files in place, editable:

```bash
# Install in editable mode
pip install -e .

# The CLI is now available globally
agent-usage --help

# Uninstall
pip uninstall agent-usage
```

### Option B: Pip Install (System-wide)
**Best for production** - installs package files:

```bash
# Install system-wide
sudo pip install .

# Or build and distribute
pip build  # Creates wheel in dist/

# Uninstall
sudo pip uninstall agent-usage
```

## Alternative: Manual Installation

### Copy to /usr/local/lib
**No Python package** - just copy files:

```bash
# Create installation directory
sudo mkdir -p /usr/local/lib/agent-usage

# Copy all Python files
sudo cp agent_usage.py config.py cache.py remote.py session_monitor.py /usr/local/lib/agent-usage/
sudo cp -r providers /usr/local/lib/agent-usage/

# Create wrapper script in /usr/local/bin
sudo tee /usr/local/bin/agent-usage << 'WRAPPER'
#!/usr/bin/env python3
import sys
sys.path.insert(0, '/usr/local/lib/agent-usage')
from agent_usage import main
main()
WRAPPER

sudo chmod +x /usr/local/bin/agent-usage

# Test
agent-usage --help

# Uninstall
sudo rm -rf /usr/local/lib/agent-usage /usr/local/bin/agent-usage
```

### Development Mode (Run from source)
**No installation** - run directly:

```bash
# From project directory
python3 agent_usage.py --help

# Or add to PATH temporarily
export PATH="$PWD:$PATH"
agent_usage.py --help
```

## Verify Installation

```bash
# Check command exists
which agent-usage

# Test basic functionality
agent-usage --help
agent-usage --init
agent-usage --hosts

# Test with a provider (if configured)
agent-usage codex
agent-usage --json
```

## GNOME Shell Extension

The project includes a GNOME Shell extension for displaying usage status in the top bar.

### Install Extension

```bash
# Using Makefile
make install-extension

# Or manually
mkdir -p ~/.local/share/gnome-shell/extensions/agent-usage@onesvatas
cp -r agent-usage-extension/* ~/.local/share/gnome-shell/extensions/agent-usage@onesvatas/
glib-compile-schemas ~/.local/share/gnome-shell/extensions/agent-usage@onesvatas/schemas/
```

### Enable Extension

After installation, restart GNOME Shell:
- **Wayland**: Logout and login again
- **X11**: Press `Alt+F2`, type `r`, press Enter

Then enable the extension:
```bash
gnome-extensions enable agent-usage@onesvatas
```

### Extension Features

- Shows provider usage percentages in the top bar
- Click to see detailed status with progress bars
- Configurable refresh interval (Settings)
- Shows rate limits and reset times
- Color-coded status indicators

### Uninstall Extension

```bash
gnome-extensions disable agent-usage@onesvatas
rm -rf ~/.local/share/gnome-shell/extensions/agent-usage@onesvatas
```

## Configuration

After installation, initialize config:

```bash
# Create default config
agent-usage --init

# Config location: ~/.agent-usage/config.toml
# Edit config
nano ~/.agent-usage/config.toml
```

## Requirements

- Python 3.11+ (for `tomllib`)
- No external dependencies (stdlib only)
- SSH access for remote hosts (optional)

## Distribution

To create distributable package:

```bash
# Build wheel
pip build

# Wheel location: dist/agent_usage-1.0.0-py3-none-any.whl

# Install from wheel
pip install dist/agent_usage-1.0.0-py3-none-any.whl

# Or upload to PyPI (requires account)
pip upload dist/*
```

