import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const AgentTrackerIndicator = GObject.registerClass(
class AgentTrackerIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'AgentTracker', false);
        this._extension = extension;
        
        this._box = new St.BoxLayout({ style_class: 'agent-tracker-panel-box' });
        this.add_child(this._box);
        
        this._labels = {};
        this._lastData = null;
        this._lastFetchTime = 0;
        this._errorCount = 0;
        this._loadingLabel = null;
        
        this._buildPanelUI();
        this._startMonitoring();
    }
    
    _buildPanelUI() {
        this._loadingLabel = new St.Label({
            text: '...',
            y_align: St.Align.CENTER,
            style_class: 'agent-tracker-label'
        });
        this._box.add_child(this._loadingLabel);
    }
    
    _startMonitoring() {
        this._fetchData();
        const interval = this._extension._settings.get_int('refresh-interval') || 5;
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            this._fetchData();
            return GLib.SOURCE_CONTINUE;
        });
    }
    
    _fetchData() {
        try {
            const subprocess = Gio.Subprocess.new(
                ['agent_tracker', '--json'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            
            subprocess.communicate_utf8_async(null, null, (proc, result) => {
                try {
                    const [success, stdout, stderr] = proc.communicate_utf8_finish(result);
                    if (success && stdout) {
                        const data = JSON.parse(stdout.trim());
                        this._handleData(data);
                    } else {
                        this._handleError(stderr || 'Unknown error');
                    }
                } catch (e) {
                    this._handleError(e.message);
                }
            });
        } catch (e) {
            this._handleError(e.message);
        }
    }
    
    _handleData(data) {
        this._lastData = data;
        this._lastFetchTime = Date.now();
        this._errorCount = 0;
        this._updatePanel(data);
        this._updateMenu(data);
    }
    
    _handleError(message) {
        this._errorCount++;
        if (this._lastData) {
            this._updatePanel(this._lastData);
            this._updateMenu(this._lastData, true);
        } else {
            this._updateErrorState(message);
        }
    }
    
    _updatePanel(data) {
        this._box.destroy_all_children();
        
        const panelProviders = this._extension._settings.get_strv('panel-providers');
        const showAll = panelProviders.length === 0 || panelProviders.includes('all');
        
        const filteredData = showAll ? data : data.filter(item => 
            panelProviders.includes(`${item.provider}@${item.host}`)
        );
        
        filteredData.forEach(item => {
            const labelText = this._createPanelText(item);
            const label = new St.Label({
                text: labelText,
                y_align: St.Align.CENTER,
                style_class: 'agent-tracker-label'
            });
            
            if (item.error || (item.limits_exceeded?.daily || item.limits_exceeded?.weekly)) {
                label.add_style_class_name('agent-tracker-error');
            }
            
            this._box.add_child(label);
            this._labels[`${item.provider}@${item.host}`] = label;
        });
        
        if (filteredData.length === 0) {
            const label = new St.Label({ text: 'No providers', y_align: St.Align.CENTER });
            this._box.add_child(label);
        }
    }
    
    _createPanelText(item) {
        if (item.error) {
            return `${item.provider}:E`;
        }
        
        const session = item.usage?.session?.percent_left;
        const weekly = item.usage?.weekly?.percent_left;
        
        const displayValue = session !== null && session !== undefined ? session : weekly;
        
        if (displayValue === 0) {
            return `${item.provider}:0%`;
        }
        
        return `${item.provider}:${Math.round(displayValue)}%`;
    }
    
    _updateMenu(data, stale = false) {
        this.menu.removeAll();
        
        const titleItem = new St.Label({
            text: 'AgentTracker Status',
            style_class: 'agent-tracker-menu-title'
        });
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        
        if (stale) {
            const staleLabel = new St.Label({
                text: ` (Last update: ${this._formatTimeAgo(this._lastFetchTime)})`,
                style_class: 'agent-tracker-stale'
            });
        }
        
        data.forEach(item => {
            const section = new PopupMenu.PopupMenuSection();
            this._createProviderMenuItem(section, item);
            this.menu.addMenuItem(section);
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        });
        
        const refreshItem = new PopupMenu.PopupMenuItem('Refresh Now');
        refreshItem.connect('activate', () => this._fetchData());
        this.menu.addMenuItem(refreshItem);
        
        const settingsItem = new PopupMenu.PopupMenuItem('Settings');
        settingsItem.connect('activate', () => {
            this._extension.openPreferences();
        });
        this.menu.addMenuItem(settingsItem);
    }
    
    _createProviderMenuItem(section, item) {
        const providerBox = new St.BoxLayout({
            vertical: true,
            style_class: 'agent-tracker-provider-box'
        });
        
        const headerBox = new St.BoxLayout({
            style_class: 'agent-tracker-header-box'
        });
        
        const providerLabel = new St.Label({
            text: `${item.provider.toUpperCase()} (${item.host})`,
            style_class: 'agent-tracker-provider-name'
        });
        headerBox.add_child(providerLabel);
        
        if (item.error) {
            const errorLabel = new St.Label({
                text: `Error: ${item.error.message}`,
                style_class: 'agent-tracker-error-text'
            });
            headerBox.add_child(errorLabel);
        } else if (item.source) {
            const sourceLabel = new St.Label({
                text: item.source,
                style_class: 'agent-tracker-source'
            });
            headerBox.add_child(sourceLabel);
        }
        
        providerBox.add_child(headerBox);
        
        if (!item.error && item.usage) {
            const usageBox = new St.BoxLayout({
                vertical: true,
                style_class: 'agent-tracker-usage-box'
            });
            
            const showProgressBar = this._extension._settings.get_boolean('show-progress-bars');
            
            if (item.usage.session) {
                const sessionRow = this._createProgressBarRow(
                    'Session',
                    item.usage.session.percent_left,
                    item.usage.session.resets_in,
                    item.limits_exceeded?.daily,
                    showProgressBar
                );
                usageBox.add_child(sessionRow);
            }
            
            if (item.usage.weekly) {
                const weeklyRow = this._createProgressBarRow(
                    'Weekly',
                    item.usage.weekly.percent_left,
                    item.usage.weekly.resets_in,
                    item.limits_exceeded?.weekly,
                    showProgressBar
                );
                usageBox.add_child(weeklyRow);
            }
            
            const showExtraInfo = this._extension._settings.get_boolean('show-extra-info');
            if (showExtraInfo && item.usage.extra) {
                const extraBox = this._createExtraInfo(item.usage.extra, item.provider);
                if (extraBox) usageBox.add_child(extraBox);
            }
            
            providerBox.add_child(usageBox);
        }
        
        section.add_actor(providerBox);
    }
    
    _createProgressBarRow(label, percentLeft, resetsIn, limitHit, showProgressBar = true) {
        const rowBox = new St.BoxLayout({
            style_class: 'agent-tracker-progress-row'
        });
        
        const labelBox = new St.Label({
            text: `${label}:`,
            style_class: 'agent-tracker-row-label'
        });
        rowBox.add_child(labelBox);
        
        if (showProgressBar) {
            const progressBar = new St.BoxLayout({
                style_class: 'agent-tracker-progress-bar-container'
            });
            
            const barBg = new St.DrawingArea({
                style_class: 'agent-tracker-progress-bar-bg',
                width: 120,
                height: 16
            });
        
        barBg.connect('repaint', (area) => {
            const cr = area.get_context();
            const themeNode = area.get_theme_node();
            const width = area.get_width();
            const height = area.get_height();
            const radius = 4;
            
            function drawRoundedRect(ctx, x, y, w, h, r) {
                if (w < 2 * r) r = w / 2;
                if (h < 2 * r) r = h / 2;
                
                ctx.moveTo(x + r, y);
                ctx.arcTo(x + w, y, x + w, y + h, r);
                ctx.arcTo(x + w, y + h, x, y + h, r);
                ctx.arcTo(x, y + h, x, y, r);
                ctx.arcTo(x, y, x + w, y, r);
                ctx.closePath();
            }
            
            cr.setSourceRGB(0.2, 0.2, 0.2);
            drawRoundedRect(cr, 0, 0, width, height, radius);
            cr.fill();
            
            if (percentLeft !== null && percentLeft !== undefined) {
                const fillWidth = Math.max(radius * 2, Math.min(width, (percentLeft / 100) * width));
                
                if (limitHit || percentLeft === 0) {
                    cr.setSourceRGB(0.8, 0.2, 0.2);
                } else if (percentLeft < 20) {
                    cr.setSourceRGB(0.9, 0.3, 0.3);
                } else if (percentLeft < 50) {
                    cr.setSourceRGB(0.9, 0.6, 0.2);
                } else {
                    cr.setSourceRGB(0.4, 0.7, 0.4);
                }
                
                drawRoundedRect(cr, 0, 0, fillWidth, height, radius);
                cr.fill();
            }
        });
        
            progressBar.add_child(barBg);
            rowBox.add_child(progressBar);
        }
        
        const percentLabel = new St.Label({
            text: limitHit ? 'LIMIT HIT' : `${Math.round(percentLeft)}%`,
            style_class: limitHit ? 'agent-tracker-limit-hit' : 'agent-tracker-percent'
        });
        rowBox.add_child(percentLabel);
        
        if (resetsIn) {
            const resetsLabel = new St.Label({
                text: resetsIn,
                style_class: 'agent-tracker-resets'
            });
            rowBox.add_child(resetsLabel);
        }
        
        return rowBox;
    }
    
    _createExtraInfo(extra, provider) {
        const extraBox = new St.BoxLayout({
            vertical: true,
            style_class: 'agent-tracker-extra-box'
        });
        
        if (provider === 'codex' && extra.credits) {
            const creditsLabel = new St.Label({
                text: `Credits: ${extra.credits.balance || 'N/A'}`,
                style_class: 'agent-tracker-extra-text'
            });
            extraBox.add_child(creditsLabel);
        }
        
        if (provider === 'claude') {
            if (extra.weekly_sonnet) {
                extraBox.add_child(new St.Label({
                    text: `Sonnet: ${extra.weekly_sonnet.percent_left}%`,
                    style_class: 'agent-tracker-extra-text'
                }));
            }
            if (extra.weekly_opus) {
                extraBox.add_child(new St.Label({
                    text: `Opus: ${extra.weekly_opus.percent_left}%`,
                    style_class: 'agent-tracker-extra-text'
                }));
            }
        }
        
        if (provider === 'gemini' && extra.model_quotas) {
            extra.model_quotas.forEach(quota => {
                extraBox.add_child(new St.Label({
                    text: `${quota.model_id}: ${quota.percent_left}%`,
                    style_class: 'agent-tracker-extra-text'
                }));
            });
        }
        
        if (provider === 'antigravity' && extra.model_quotas) {
            extra.model_quotas.forEach(quota => {
                extraBox.add_child(new St.Label({
                    text: `${quota.label}: ${quota.percent_left}%`,
                    style_class: 'agent-tracker-extra-text'
                }));
            });
            if (extra.prompt_credits) {
                extraBox.add_child(new St.Label({
                    text: `Prompt Credits: ${extra.prompt_credits}`,
                    style_class: 'agent-tracker-extra-text'
                }));
            }
        }
        
        return extraBox.get_children().length > 0 ? extraBox : null;
    }
    
    _updateErrorState(message) {
        this._box.destroy_all_children();
        
        const errorLabel = new St.Label({
            text: 'Error',
            y_align: St.Align.CENTER,
            style_class: 'agent-tracker-error'
        });
        this._box.add_child(errorLabel);
        
        this.menu.removeAll();
        this.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Error: ${message}`));
        
        const retryItem = new PopupMenu.PopupMenuItem('Retry');
        retryItem.connect('activate', () => this._fetchData());
        this.menu.addMenuItem(retryItem);
    }
    
    _formatTimeAgo(timestamp) {
        const seconds = Math.floor((Date.now() - timestamp) / 1000);
        if (seconds < 60) return `${seconds}s ago`;
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.floor(minutes / 60);
        return `${hours}h ago`;
    }
    
    destroy() {
        if (this._timeoutId) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = null;
        }
        super.destroy();
    }
});

export default class AgentTrackerExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new AgentTrackerIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }
    
    disable() {
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        this._settings = null;
    }
}