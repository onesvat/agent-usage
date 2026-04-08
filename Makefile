.PHONY: install uninstall install-dev install-system install-manual install-extension test clean build help

help:
	@echo "agent-usage Installation Commands"
	@echo ""
	@echo "  make install         - Install in development mode (pip -e .)"
	@echo "  make uninstall       - Remove pip installation"
	@echo "  make install-dev     - Same as 'install' (development mode)"
	@echo "  make install-system  - Install system-wide with sudo pip"
	@echo "  make install-manual  - Manual copy to /usr/local/lib"
	@echo "  make install-extension - Install GNOME Shell extension"
	@echo "  make build           - Build distributable wheel"
	@echo "  make test            - Run basic tests"
	@echo "  make clean           - Remove build artifacts"
	@echo ""

install: install-dev

install-dev:
	pip install -e .
	@echo "✓ Installed in development mode"
	@echo "✓ Run: agent-usage --help"

install-system:
	sudo pip install .
	@echo "✓ Installed system-wide"
	@echo "✓ Run: agent-usage --help"

install-manual:
	sudo mkdir -p /usr/local/lib/agent-usage
	sudo cp agent_usage.py config.py cache.py remote.py session_monitor.py /usr/local/lib/agent-usage/
	sudo cp -r providers /usr/local/lib/agent-usage/
	@echo '#!/usr/bin/env python3' | sudo tee /usr/local/bin/agent-usage > /dev/null
	@echo 'import sys' | sudo tee -a /usr/local/bin/agent-usage > /dev/null
	@echo 'sys.path.insert(0, "/usr/local/lib/agent-usage")' | sudo tee -a /usr/local/bin/agent-usage > /dev/null
	@echo 'from agent_usage import main' | sudo tee -a /usr/local/bin/agent-usage > /dev/null
	@echo 'main()' | sudo tee -a /usr/local/bin/agent-usage > /dev/null
	sudo chmod +x /usr/local/bin/agent-usage
	@echo "✓ Installed manually to /usr/local/lib/agent-usage"
	@echo "✓ Run: agent-usage --help"

install-extension:
	@EXT_DIR=~/.local/share/gnome-shell/extensions/agent-usage@onesvat; \
	mkdir -p $$EXT_DIR; \
	cp -r agent-usage-extension/* $$EXT_DIR/; \
	mkdir -p ~/.local/share/glib-2.0/schemas; \
	cp agent-usage-extension/schemas/org.gnome.shell.extensions.agent-usage.gschema.xml ~/.local/share/glib-2.0/schemas/; \
	glib-compile-schemas ~/.local/share/glib-2.0/schemas/; \
	echo "✓ Extension installed to $$EXT_DIR"; \
	echo "✓ Schema compiled"; \
	echo "✓ Restart GNOME Shell (Alt+F2, then type 'r') or logout/login"; \
	echo "✓ Enable extension: gnome-extensions enable agent-usage@onesvat"

uninstall:
	-pip uninstall -y agent-usage || sudo pip uninstall -y agent-usage || true
	-sudo rm -rf /usr/local/lib/agent-usage /usr/local/bin/agent-usage || true
	@echo "✓ Uninstalled"

build:
	pip build
	@echo "✓ Wheel created in dist/"
	@ls -lh dist/

test:
	@echo "Testing CLI..."
	python3 agent_usage.py --help
	@echo "✓ Basic test passed"

clean:
	rm -rf build/ dist/ *.egg-info
	find . -type d -name "__pycache__" -exec rm -rf {} + || true
	@echo "✓ Cleaned build artifacts"
