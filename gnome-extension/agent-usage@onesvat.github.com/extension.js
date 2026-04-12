import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

export default class AgentUsageExtension extends Extension {
    enable() {
        this._indicator = new PanelMenu.Button(0.0, this.metadata.name, false);
        
        this._box = new St.BoxLayout({
            vertical: false,
            style_class: 'panel-status-menu-box',
        });
        
        this._indicator.add_child(this._box);
        
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._refreshMinutes = 10;
        this._dotPalette = [
            '#ff6b6b',
            '#4ecdc4',
            '#ffd166',
            '#6ea8fe',
            '#95d46b',
            '#f78fb3',
            '#ff9f43',
            '#a29bfe',
        ];

        this._updateData();
        
        this._setupTimeout();

        this._refreshItem = new PopupMenu.PopupMenuItem('Refresh Now');
        this._refreshItem.connect('activate', () => {
            this._updateData();
        });
        this._indicator.menu.addMenuItem(this._refreshItem);
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    _setupTimeout() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
        }
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this._refreshMinutes * 60, () => {
            this._updateData();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    _runCommand(argv) {
        return new Promise((resolve, reject) => {
            try {
                let proc = new Gio.Subprocess({
                    argv: argv,
                    flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
                });
                
                proc.init(null);
                
                proc.communicate_utf8_async(null, null, (proc, res) => {
                    try {
                        let [, stdout, stderr] = proc.communicate_utf8_finish(res);
                        if (proc.get_successful()) {
                            resolve(JSON.parse(stdout));
                        } else {
                            reject(new Error(stderr));
                        }
                    } catch (e) {
                        reject(e);
                    }
                });
            } catch (e) {
                reject(e);
            }
        });
    }

    async _updateData() {
        try {
            const agentData = await this._runCommand(['bash', '-lc', 'agent-usage --json']);

            if (agentData) {
                let results = agentData.results || agentData;
                let config = agentData.config || {};
                
                if (config.refresh_minutes && config.refresh_minutes !== this._refreshMinutes) {
                    this._refreshMinutes = config.refresh_minutes;
                    this._setupTimeout();
                }
                
                this._refreshUI(results);
            } else {
                this._showError();
            }
        } catch (e) {
            console.error(`Failed to fetch data: ${e}`);
            this._showError();
        }
    }

    _showError() {
        if (!this._box) return;
        this._box.destroy_all_children();
        this._box.add_child(new St.Label({ text: '🤖 Err', y_align: Clutter.ActorAlign.CENTER }));
    }

    _getProviderKey(item) {
        return `${item.provider.toLowerCase()}:${item.host}`;
    }

    _getProviderColor(key) {
        let hash = 0;
        for (const char of key) {
            hash = ((hash << 5) - hash) + char.charCodeAt(0);
            hash |= 0;
        }

        return this._dotPalette[Math.abs(hash) % this._dotPalette.length];
    }

    _getCompactReset(resetText) {
        if (!resetText) return '';
        if (resetText === 'now') return '0m';

        const match = resetText.match(/(\d+)\s*([dhm])/i);
        return match ? `${match[1]}${match[2].toLowerCase()}` : '';
    }

    _refreshUI(data) {
        if (!this._indicator) return;

        // Keep the "Refresh Now" and initial separator (index 0 and 1)
        let menuItems = this._indicator.menu._getMenuItems();
        for (let i = 2; i < menuItems.length; i++) {
            menuItems[i].destroy();
        }

        this._box.destroy_all_children();

        // 1. Quota List (agent-usage) - AGENT STATUS HEADER
        let statusHeader = new PopupMenu.PopupMenuItem('AGENT STATUS / QUOTAS', { reactive: false });
        statusHeader.label.style = 'font-weight: bold; color: #888; font-size: 0.8em;';
        this._indicator.menu.addMenuItem(statusHeader);

        let providers = [];
        for (let item of data) {
            let wl = item.usage?.weekly?.percent_left ?? 100;
            let sl = item.usage?.session?.percent_left ?? 100;
            
            let percent = wl;
            let reset = item.usage?.weekly?.resets_in ?? '';
            
            if (sl < wl) {
                percent = sl;
                reset = item.usage?.session?.resets_in ?? '';
            }

            const providerKey = this._getProviderKey(item);
            const compactReset = this._getCompactReset(reset);
            let hasModelUsage = false;

            // MENU ITEM
            let menuTitle = `${item.provider.toUpperCase()}${item.host !== 'local' ? ` @${item.host}` : ''}`;
            if (percent < 100) menuTitle += `: ${Math.round(percent)}%`;
            
            let itemMenu = new PopupMenu.PopupSubMenuMenuItem(menuTitle);
            
            // Limit info
            if (item.usage?.session) {
                itemMenu.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Session Quota: ${Math.round(sl)}% (${item.usage.session.resets_in})`));
            }
            if (item.usage?.weekly) {
                itemMenu.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Weekly Quota: ${Math.round(wl)}% (${item.usage.weekly.resets_in})`));
            }
            if (!item.usage?.session && !item.usage?.weekly) {
                itemMenu.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Quota: 100% (Unlimited/Full)`));
            }

            // Model usage details
            if (item.usage?.extra?.model_usage) {
                let usage = item.usage.extra.model_usage;
                if ((usage.session && usage.session.length > 0) || (usage.weekly && usage.weekly.length > 0)) {
                    hasModelUsage = true;
                }
                
                let addUsage = (type, list) => {
                    if (!list || list.length === 0) return;
                    itemMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                    let header = new PopupMenu.PopupMenuItem(`${type.toUpperCase()} USAGE`, { reactive: false });
                    header.label.style = 'font-weight: bold; font-size: 0.7em; color: #777;';
                    itemMenu.menu.addMenuItem(header);
                    
                    for (let m of list) {
                        let cost = m.cost_usd !== undefined ? `$${m.cost_usd.toFixed(2)}` : '$0.00';
                        let tokens = `In: ${m.input_tokens.toLocaleString()} | Out: ${m.output_tokens.toLocaleString()}`;
                        itemMenu.menu.addMenuItem(new PopupMenu.PopupMenuItem(`${m.model}: ${cost}`));
                        let details = new PopupMenu.PopupMenuItem(`   ${tokens}`);
                        details.label.style = 'font-size: 0.9em; color: #999;';
                        itemMenu.menu.addMenuItem(details);
                    }
                };

                addUsage('Session', usage.session);
                addUsage('Weekly', usage.weekly);
            } else if (item.status === 'error') {
                itemMenu.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Error: ${item.error?.message || 'Unknown'}`));
            }

            providers.push({
                provider: item.provider.toLowerCase(),
                host: item.host,
                percent: percent,
                reset: reset,
                compactReset: compactReset,
                usage: item.usage,
                status: item.status,
                hasModelUsage: hasModelUsage,
                color: this._getProviderColor(providerKey)
            });

            this._indicator.menu.addMenuItem(itemMenu);
        }

        // 3. Taskbar display
        let finalDisplay = providers.filter(p => p.percent < 100 || p.hasModelUsage);
        
        if (finalDisplay.length === 0) {
            this._box.destroy_all_children();
            this._box.add_child(new St.Label({ text: '🤖', y_align: Clutter.ActorAlign.CENTER }));
            return;
        }

        finalDisplay.forEach((p, index) => {
            let usageColor = '';
            if (p.percent < 20) usageColor = 'color: #ff5555;';
            else if (p.percent < 40) usageColor = 'color: #f1fa8c;';

            let itemBox = new St.BoxLayout({
                vertical: false,
                y_align: Clutter.ActorAlign.CENTER,
            });

            if (index > 0) {
                itemBox.set_style('margin-left: 8px;');
            }

            let dotLabel = new St.Label({
                text: '●',
                y_align: Clutter.ActorAlign.CENTER,
                style: `color: ${p.color}; margin-right: 4px;`,
            });

            let labelText = '';
            if (p.percent < 100) {
                labelText = `${Math.round(p.percent)}%`;
                if (p.compactReset) labelText += ` ${p.compactReset}`;
            } else {
                labelText = 'ACT';
            }

            let infoLabel = new St.Label({ 
                text: labelText, 
                y_align: Clutter.ActorAlign.CENTER,
                style: usageColor
            });

            itemBox.add_child(dotLabel);
            itemBox.add_child(infoLabel);
            this._box.add_child(itemBox);
        });
    }
}
