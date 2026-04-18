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
        this._settings = this.getSettings();
        this._refreshMinutes = 10;
        this._initialsMap = {};

        this._createIndicator();
        this._addToPanel();

        this._settingsId = this._settings.connect('changed::position', () => {
            if (this._indicator) {
                this._indicator.destroy();
                this._indicator = null;
            }
            this._createIndicator();
            this._addToPanel();
            this._updateData();
        });

        this._updateData();
        this._setupTimeout();
    }

    _createIndicator() {
        this._indicator = new PanelMenu.Button(0.0, this.metadata.name, false);
        
        this._box = new St.BoxLayout({
            vertical: false,
            style_class: 'panel-status-menu-box',
        });
        
        this._indicator.add_child(this._box);

        this._refreshItem = new PopupMenu.PopupMenuItem('Refresh Now');
        this._refreshItem.connect('activate', () => {
            this._refreshItem.label.set_text('Refreshing...');
            this._updateData(true).then(() => {
                this._refreshItem.label.set_text('Refresh Now');
            });
        });
        this._indicator.menu.addMenuItem(this._refreshItem);
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    _addToPanel() {
        const positionSetting = this._settings.get_string('position');
        const [box, placement] = positionSetting.split('-');
        const validBox = ['left', 'center', 'right'].includes(box) ? box : 'right';
        const index = placement === 'end' ? -1 : 0;

        const existing = Main.panel.statusArea[this.uuid];
        if (existing && existing !== this._indicator) {
            existing.destroy();
        } else if (existing === this._indicator) {
            delete Main.panel.statusArea[this.uuid];
            const parent = this._indicator.container.get_parent();
            if (parent) parent.remove_child(this._indicator.container);
        }

        Main.panel.addToStatusArea(this.uuid, this._indicator, index, validBox);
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
        if (this._settingsId) {
            this._settings.disconnect(this._settingsId);
            this._settingsId = null;
        }
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        this._settings = null;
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

    async _updateData(force = false) {
        try {
            const args = force ? ['bash', '-lc', 'agent-usage --json --refresh'] : ['bash', '-lc', 'agent-usage --json'];
            const agentData = await this._runCommand(args);

            if (agentData) {
                let results = agentData.results || agentData;
                let config = agentData.config || {};
                
                if (config.refresh_minutes && config.refresh_minutes !== this._refreshMinutes) {
                    this._refreshMinutes = config.refresh_minutes;
                    this._setupTimeout();
                }

                this._initialsMap = config.initials || {};
                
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

    _getProviderInitials(provider, host) {
        const normalizedProvider = (provider || '').toLowerCase();
        const normalizedHost = (host || 'local').toLowerCase();
        const hostSpecificInitials = this._initialsMap[`${normalizedProvider}@${normalizedHost}`];
        const configuredInitials = this._initialsMap[normalizedProvider];

        if (hostSpecificInitials) {
            return hostSpecificInitials.toUpperCase();
        }

        if (configuredInitials) {
            return configuredInitials.toUpperCase();
        }

        return normalizedProvider.slice(0, 2).toUpperCase();
    }

    _getUsageColor(percent, rateLimited = false) {
        if (rateLimited) return 'color: #ff5555;';
        if (percent === null || percent === undefined) return '';
        if (percent <= 0) return 'color: #ff5555;';
        if (percent < 20) return 'color: #ff5555;';
        if (percent < 40) return 'color: #f1fa8c;';
        return '';
    }

    _formatReset(ts, resetsIn) {
        if (!ts) return resetsIn || 'Unlimited';
        const date = new Date(ts * 1000);
        const now = new Date();
        const diffMs = date - now;
        const diffHours = diffMs / (1000 * 60 * 60);

        if (diffHours < 24) {
            const hh = date.getHours().toString().padStart(2, '0');
            const mm = date.getMinutes().toString().padStart(2, '0');
            return `${hh}:${mm} - ${resetsIn}`;
        } else {
            const day = date.getDate();
            const month = date.toLocaleString('default', { month: 'short' });
            return `${day} ${month} - ${resetsIn}`;
        }
    }

    _groupGemini(item) {
        if (item.provider !== 'gemini' || !item.usage?.extra?.model_quotas) return null;
        
        const quotas = item.usage.extra.model_quotas;
        const proModels = quotas.filter(q => q.model_id.toLowerCase().includes('pro'));
        const otherModels = quotas.filter(q => !q.model_id.toLowerCase().includes('pro'));
        
        // Take first pro model as representative for main display if available
        const mainPro = proModels.length > 0 ? proModels[0] : null;
        
        return {
            pro: mainPro,
            others: otherModels
        };
    }

    _refreshUI(data) {
        if (!this._indicator || !this._box) return;

        // Clear existing menu items and box
        let menuItems = this._indicator.menu._getMenuItems();
        for (let i = 2; i < menuItems.length; i++) {
            menuItems[i].destroy();
        }
        this._box.destroy_all_children();

        let statusHeader = new PopupMenu.PopupMenuItem('AGENT STATUS / QUOTAS', { reactive: false });
        statusHeader.label.style = 'font-weight: bold; color: #888; font-size: 0.8em;';
        this._indicator.menu.addMenuItem(statusHeader);

        let panelDisplays = [];

        for (let item of (data || [])) {
            const providerInitials = this._getProviderInitials(item.provider, item.host);
            const geminiGroups = this._groupGemini(item);
            
            let dailyVal = item.usage?.session?.percent_left;
            let weeklyVal = item.usage?.weekly?.percent_left;
            let dailyReset = this._formatReset(item.usage?.session?.resets_at_ts, item.usage?.session?.resets_in);
            let weeklyReset = this._formatReset(item.usage?.weekly?.resets_at_ts, item.usage?.weekly?.resets_in);

            // Special handling for Gemini Pro
            if (geminiGroups && geminiGroups.pro) {
                dailyVal = geminiGroups.pro.percent_left;
                dailyReset = this._formatReset(null, geminiGroups.pro.reset_description);
            }

            // MENU ITEM CONSTRUCTION (FLAT LIST - STANDARD FONTS)
            const hostSuffix = (item.host && item.host !== 'local') ? ` @${item.host}` : '';
            const planStr = item.account?.plan ? ` [${item.account.plan}]` : '';
            const emailStr = item.account?.email ? ` - ${item.account.email}${planStr}` : '';
            
            // Combined Header: PROVIDER (INIT) - email [plan]
            let headerText = `${(item.provider || 'unknown').toUpperCase()} (${providerInitials})${hostSuffix}${emailStr}`;
            let providerHeader = new PopupMenu.PopupMenuItem(headerText, { reactive: false });
            providerHeader.label.style = 'font-weight: bold;'; 
            this._indicator.menu.addMenuItem(providerHeader);

            if (item.status === 'error') {
                this._indicator.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Error: ${item.error?.message || 'Unknown error'}`));
            } else {
                const isRateLimited = item.status === 'rate_limited';
                if (dailyVal !== undefined && dailyVal !== null) {
                    let dItem = new PopupMenu.PopupMenuItem(`Daily:  ${Math.round(dailyVal)}% | ${dailyReset}`, { reactive: false });
                    dItem.label.style = this._getUsageColor(dailyVal, isRateLimited);
                    this._indicator.menu.addMenuItem(dItem);
                }
                if (weeklyVal !== undefined && weeklyVal !== null) {
                    let wItem = new PopupMenu.PopupMenuItem(`Weekly: ${Math.round(weeklyVal)}% | ${weeklyReset}`, { reactive: false });
                    wItem.label.style = this._getUsageColor(weeklyVal, isRateLimited);
                    this._indicator.menu.addMenuItem(wItem);
                }

                // 3. Gemini Others (Collapsible)
                if (geminiGroups && geminiGroups.others && geminiGroups.others.length > 0) {
                    let othersSub = new PopupMenu.PopupSubMenuMenuItem(`Other Gemini Models (${geminiGroups.others.length})`);
                    geminiGroups.others.forEach(m => {
                        let mPercent = m.percent_left !== undefined ? m.percent_left : 100;
                        let mItem = new PopupMenu.PopupMenuItem(`${m.model_id}: ${Math.round(mPercent)}% (${m.reset_description || 'N/A'})`, { reactive: false });
                        mItem.label.style = this._getUsageColor(mPercent);
                        othersSub.menu.addMenuItem(mItem);
                    });
                    this._indicator.menu.addMenuItem(othersSub);
                }

                // 4. Token Usage (Collapsible)
                if (item.usage?.extra?.model_usage) {
                    const usage = item.usage.extra.model_usage;
                    if ((usage.session && usage.session.length > 0) || (usage.weekly && usage.weekly.length > 0)) {
                        let tokenSub = new PopupMenu.PopupSubMenuMenuItem('Token Usage Details');
                        let addTokenItems = (type, list) => {
                            if (!list || list.length === 0) return;
                            let header = new PopupMenu.PopupMenuItem(`${type.toUpperCase()} USAGE`, { reactive: false });
                            header.label.style = 'font-weight: bold; color: #777;';
                            tokenSub.menu.addMenuItem(header);
                            for (let m of list) {
                                let cost = m.cost_usd !== undefined ? `$${m.cost_usd.toFixed(2)}` : '$0.00';
                                tokenSub.menu.addMenuItem(new PopupMenu.PopupMenuItem(`${m.model}: ${cost}`, { reactive: false }));
                                let detailsText = `In: ${(m.input_tokens || 0).toLocaleString()} | Out: ${(m.output_tokens || 0).toLocaleString()}`;
                                let details = new PopupMenu.PopupMenuItem(detailsText, { reactive: false });
                                details.label.style = 'color: #999;';
                                tokenSub.menu.addMenuItem(details);
                            }
                        };
                        addTokenItems('Session', usage.session);
                        addTokenItems('Weekly', usage.weekly);
                        this._indicator.menu.addMenuItem(tokenSub);
                    }
                }
            }

            this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            // PANEL (TASKBAR) PREP
            if (item.status === 'active' || item.status === 'rate_limited') {
                const hasUsage = (dailyVal !== undefined && dailyVal !== null) || (weeklyVal !== undefined && weeklyVal !== null);
                if (hasUsage) {
                    panelDisplays.push({
                        initials: providerInitials,
                        daily: dailyVal,
                        weekly: weeklyVal,
                        rateLimited: item.status === 'rate_limited',
                        waitingForReset: item.waiting_for_reset
                    });
                }
            }
        }

        // Render Panel
        if (panelDisplays.length === 0) {
            this._box.add_child(new St.Label({ text: '🤖', y_align: Clutter.ActorAlign.CENTER }));
        } else {
            panelDisplays.forEach((p, i) => {
                let itemBox = new St.BoxLayout({ vertical: false, y_align: Clutter.ActorAlign.CENTER });
                if (i > 0) itemBox.set_style('margin-left: 10px;');

                itemBox.add_child(new St.Label({ 
                    text: p.initials, 
                    style: 'font-weight: bold; margin-right: 4px;' 
                }));

                let dailyStyle = this._getUsageColor(p.daily, p.rateLimited);
                let weeklyStyle = this._getUsageColor(p.weekly, p.rateLimited);

                let resetInfo = '';
                if (p.waitingForReset && p.waitingForReset.time_left_human) {
                    resetInfo = ` (${p.waitingForReset.time_left_human})`;
                }

                if (p.daily !== undefined && p.daily !== null && p.weekly !== undefined && p.weekly !== null) {
                    let dLabel = new St.Label({ text: Math.round(p.daily).toString(), style: dailyStyle });
                    let sepLabel = new St.Label({ text: '·', style: 'margin: 0 1px;' });
                    let wLabel = new St.Label({ text: `${Math.round(p.weekly)}%`, style: weeklyStyle });
                    itemBox.add_child(dLabel);
                    itemBox.add_child(sepLabel);
                    itemBox.add_child(wLabel);
                    if (resetInfo && (p.rateLimited || (p.daily !== null && p.daily < 20))) {
                        itemBox.add_child(new St.Label({ text: resetInfo, style: 'color: #ff5555; font-size: 0.85em;' }));
                    }
                } else {
                    let val = (p.daily !== undefined && p.daily !== null) ? p.daily : p.weekly;
                    let color = (p.daily !== undefined && p.daily !== null) ? dailyStyle : weeklyStyle;
                    if (val !== undefined && val !== null) {
                        itemBox.add_child(new St.Label({ text: `${Math.round(val)}%`, style: color }));
                        if (resetInfo && (p.rateLimited || val < 20)) {
                            itemBox.add_child(new St.Label({ text: resetInfo, style: 'color: #ff5555; font-size: 0.85em;' }));
                        }
                    }
                }
                this._box.add_child(itemBox);
            });
        }
    }
}
