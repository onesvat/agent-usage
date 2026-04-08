import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import Cairo from 'gi://cairo';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

function _roundedRect(cr, x, y, w, h, r) {
    cr.newSubPath();
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.arc(x + w - r, y + r, r, 1.5 * Math.PI, 2 * Math.PI);
    cr.arc(x + w - r, y + h - r, r, 0, 0.5 * Math.PI);
    cr.arc(x + r, y + h - r, r, 0.5 * Math.PI, Math.PI);
    cr.closePath();
}

const AgentUsageIndicator = GObject.registerClass(
class AgentUsageIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'agent-usage', false);
        this._extension = extension;

        this.menu.actor.add_style_class_name('au-dropdown');

        this._box = new St.BoxLayout({ style_class: 'au-panel-box' });
        this.add_child(this._box);

        this._labels = {};
        this._lastData = null;
        this._lastDataJSON = '';
        this._lastFetchTime = 0;
        this._errorCount = 0;
        this._timeoutId = null;
        this._settingsSignals = [];
        this._barAnimationIds = [];
        this._fetching = false;

        this._box.add_child(new St.Label({
            text: 'loading...',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'au-panel-label'
        }));

        this._setupSettingsListeners();
        this._startMonitoring();
    }

    _setupSettingsListeners() {
        const s = this._extension._settings;
        const listen = (key, fn) => {
            const id = s.connect(`changed::${key}`, fn);
            this._settingsSignals.push(id);
        };
        listen('panel-providers', () => this._lastData && this._updatePanel(this._lastData));
        listen('show-progress-bars', () => this._lastData && this._rebuildMenu(this._lastData));
        listen('show-extra-info', () => this._lastData && this._rebuildMenu(this._lastData));
        listen('refresh-interval', () => this._restartTimeout());
    }

    _startMonitoring() {
        this._fetchData();
        this._restartTimeout();
    }

    _restartTimeout() {
        if (this._timeoutId) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = null;
        }
        const interval = Math.max(2, this._extension._settings.get_int('refresh-interval') || 5);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            this._fetchData();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _fetchData() {
        if (this._fetching) return;
        this._fetching = true;
        try {
            const proc = Gio.Subprocess.new(
                ['agent-usage', '--json'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    const [ok, stdout, stderr] = p.communicate_utf8_finish(res);
                    if (ok && stdout) {
                        const data = JSON.parse(stdout.trim());
                        this._handleData(data, stdout.trim());
                    } else {
                        this._handleError(stderr || 'Unknown error');
                    }
                } catch (e) {
                    this._handleError(e.message);
                }
                this._fetching = false;
            });
        } catch (e) {
            this._handleError(e.message);
            this._fetching = false;
        }
    }

    _handleData(data, rawJSON) {
        this._lastData = data;
        this._lastFetchTime = Date.now();
        this._errorCount = 0;
        this._updatePanel(data);

        // Skip full menu rebuild if data hasn't changed
        if (rawJSON !== this._lastDataJSON) {
            this._lastDataJSON = rawJSON;
            this._rebuildMenu(data);
        }
    }

    _handleError(message) {
        this._errorCount++;
        if (this._lastData) {
            this._updatePanel(this._lastData);
        } else {
            this._updateErrorState(message);
        }
    }

    // ── Panel bar ──────────────────────────────────────────────

    _updatePanel(data) {
        this._labels = {};
        this._box.destroy_all_children();

        const panelProviders = this._extension._settings.get_strv('panel-providers');
        const showAll = panelProviders.length === 0 || panelProviders.includes('all');
        const filtered = showAll ? data : data.filter(i =>
            panelProviders.includes(`${i.provider}@${i.host}`)
        );

        filtered.forEach(item => {
            const label = new St.Label({
                text: this._panelText(item),
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'au-panel-label'
            });
            if (item.error) label.add_style_class_name('au-panel-error');
            else if (item.limits_exceeded?.daily || item.limits_exceeded?.weekly)
                label.add_style_class_name('au-panel-warn');
            this._box.add_child(label);
            this._labels[`${item.provider}@${item.host}`] = label;
        });

        if (filtered.length === 0) {
            this._box.add_child(new St.Label({
                text: 'No providers',
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'au-panel-label'
            }));
        }
    }

    _panelText(item) {
        if (item.error) return `${item.provider}: ERR`;
        if (item.limits_exceeded?.daily || item.limits_exceeded?.weekly)
            return `${item.provider}: LIMIT`;
        const v = item.usage?.session?.percent_left ?? item.usage?.weekly?.percent_left ?? 0;
        return `${item.provider}: ${Math.round(v)}%`;
    }

    // ── Dropdown menu ──────────────────────────────────────────

    _rebuildMenu(data) {
        // Clean up animation timers
        this._barAnimationIds.forEach(id => {
            try { GLib.Source.remove(id); } catch (e) {}
        });
        this._barAnimationIds = [];

        this.menu.removeAll();

        // Title
        this._addTitle(data);

        // Status summary
        this._addStatusBar(data);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Provider cards sorted: limited first, then by lowest %
        const sorted = [...data].sort((a, b) => {
            if (a.error && !b.error) return 1;
            if (!a.error && b.error) return -1;
            const aL = a.limits_exceeded?.daily || a.limits_exceeded?.weekly;
            const bL = b.limits_exceeded?.daily || b.limits_exceeded?.weekly;
            if (aL && !bL) return -1;
            if (!aL && bL) return 1;
            const aP = a.usage?.weekly?.percent_left ?? a.usage?.session?.percent_left ?? 0;
            const bP = b.usage?.weekly?.percent_left ?? b.usage?.session?.percent_left ?? 0;
            return aP - bP;
        });

        sorted.forEach(item => {
            if (this._hasMultiModelSplit(item) && !item.error) {
                this._groupModelsByPercent(item.usage.extra.model_quotas).forEach(group => {
                    this._addProviderCard(item, group);
                });
            } else {
                this._addProviderCard(item, null);
            }
        });

        // Actions
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const refresh = new PopupMenu.PopupMenuItem('Refresh Now');
        refresh.label.add_style_class_name('au-action-label');
        refresh.connect('activate', () => {
            this._lastDataJSON = '';  // force rebuild on next fetch
            this._fetchData();
        });
        this.menu.addMenuItem(refresh);

        const settings = new PopupMenu.PopupMenuItem('Settings');
        settings.label.add_style_class_name('au-action-label');
        settings.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(settings);
    }

    _addTitle(data) {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        const box = new St.BoxLayout({ x_expand: true, style_class: 'au-title-box' });

        box.add_child(new St.Label({
            text: 'Agent Usage',
            style_class: 'au-title',
            x_expand: true
        }));

        // Scope badges
        let hasSession = false, hasWeekly = false;
        data.forEach(d => {
            if (d.usage?.session) hasSession = true;
            if (d.usage?.weekly) hasWeekly = true;
        });
        if (hasSession) {
            box.add_child(new St.Label({
                text: 'session',
                style_class: 'au-scope-badge',
                y_align: Clutter.ActorAlign.CENTER
            }));
        }
        if (hasWeekly) {
            box.add_child(new St.Label({
                text: 'weekly',
                style_class: 'au-scope-badge',
                y_align: Clutter.ActorAlign.CENTER
            }));
        }

        item.add_child(box);
        this.menu.addMenuItem(item);
    }

    _addStatusBar(data) {
        let healthy = 0, limited = 0, errors = 0;
        let worstProv = null, worstPct = 100, worstResets = null;

        data.forEach(item => {
            if (item.error) { errors++; return; }
            if (item.limits_exceeded?.daily || item.limits_exceeded?.weekly) limited++;
            else healthy++;
            const pct = item.usage?.weekly?.percent_left ?? item.usage?.session?.percent_left ?? 0;
            if (pct < worstPct) {
                worstPct = pct;
                worstProv = item.provider;
                worstResets = item.usage?.weekly?.resets_in ?? item.usage?.session?.resets_in;
            }
        });

        let status, cls;
        if (limited > 0) { status = 'LIMIT HIT'; cls = 'au-status-crit'; }
        else if (worstPct < 20) { status = 'WARNING'; cls = 'au-status-warn'; }
        else { status = 'ALL OK'; cls = 'au-status-ok'; }

        const total = healthy + limited + errors;
        let detail = `${healthy}/${total} healthy`;
        if (errors > 0) detail += ` (${errors} errors)`;
        else if (limited > 0) detail += ` (${limited} limited)`;

        if (worstProv && worstPct < 100) {
            detail += `  ·  ${worstProv}: ${Math.round(worstPct)}%`;
            if (worstResets) detail += ` (resets ${worstResets})`;
        }

        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        const box = new St.BoxLayout({ vertical: true, style_class: 'au-status-box' });
        box.add_child(new St.Label({ text: status, style_class: `au-status-heading ${cls}` }));
        box.add_child(new St.Label({ text: detail, style_class: 'au-status-detail' }));
        item.add_child(box);
        this.menu.addMenuItem(item);
    }

    _addProviderCard(item, modelGroup) {
        const card = new St.BoxLayout({ vertical: true, style_class: 'au-card' });

        // Header
        const header = new St.BoxLayout({ style_class: 'au-card-header' });

        if (item.error) {
            header.add_child(new St.Label({ text: '\u25CF', style: 'color: #ef5350; font-size: 11px; padding-right: 6px;' }));
            header.add_child(new St.Label({ text: item.provider.toUpperCase(), style_class: 'au-card-name' }));
            header.add_child(new St.Label({
                text: `Error: ${item.error.message || 'Unknown'}`,
                style_class: 'au-card-error',
                x_expand: true
            }));
        } else {
            const pctLeft = modelGroup
                ? modelGroup.percentLeft
                : (item.usage?.weekly?.percent_left ?? 0);
            const color = this._statusColor(pctLeft);

            header.add_child(new St.Label({ text: '\u25CF', style: `color: ${color}; font-size: 11px; padding-right: 6px;` }));

            let name = item.provider.toUpperCase();
            if (modelGroup) {
                const models = modelGroup.models.map(m => m.name).join(', ');
                name += ` (${models})`;
            } else {
                const acct = this._displayAccount(item);
                if (acct) name += ` (${acct})`;
            }
            header.add_child(new St.Label({ text: name, style_class: 'au-card-name', x_expand: true }));

            if (pctLeft <= 0 && (item.limits_exceeded?.daily || item.limits_exceeded?.weekly)) {
                header.add_child(new St.Label({ text: 'LIMIT', style_class: 'au-limit-badge' }));
            }
        }

        card.add_child(header);

        // Usage rows
        if (!item.error && item.usage) {
            const showBars = this._extension._settings.get_boolean('show-progress-bars');

            if (modelGroup) {
                card.add_child(this._makeUsageRow('Weekly', modelGroup.percentLeft, modelGroup.resetsIn, modelGroup.percentLeft === 0, showBars));
            } else {
                if (item.usage.session) {
                    card.add_child(this._makeUsageRow('Session', item.usage.session.percent_left, item.usage.session.resets_in, item.limits_exceeded?.daily, showBars));
                }
                if (item.usage.weekly) {
                    card.add_child(this._makeUsageRow('Weekly', item.usage.weekly.percent_left, item.usage.weekly.resets_in, item.limits_exceeded?.weekly, showBars));
                }
            }

            // Extra info (credits, model breakdowns)
            if (!modelGroup) {
                if (item.usage.extra?.model_usage) {
                    const muBox = this._makeModelUsageBox(item.usage.extra.model_usage);
                    if (muBox) card.add_child(muBox);
                }
                if (this._extension._settings.get_boolean('show-extra-info') && item.usage.extra) {
                    const extra = this._makeExtraInfo(item.usage.extra, item.provider);
                    if (extra) card.add_child(extra);
                }
            }
        }

        const menuItem = new PopupMenu.PopupBaseMenuItem({ reactive: false, style_class: 'au-card-item' });
        menuItem.add_child(card);
        this.menu.addMenuItem(menuItem);
    }

    _makeUsageRow(label, percentLeft, resetsIn, limitHit, showBar) {
        const container = new St.BoxLayout({ vertical: true, style_class: 'au-row-wrap' });
        const row = new St.BoxLayout({ style_class: 'au-row' });

        row.add_child(new St.Label({ text: label, style_class: 'au-row-label' }));

        const pct = percentLeft ?? 0;

        if (showBar) {
            const bar = new St.DrawingArea({ style_class: 'au-bar', x_expand: true, height: 12 });
            bar._pct = 0;
            bar._limitHit = limitHit;
            bar._animId = null;

            bar.connect('repaint', (area) => {
                const cr = area.get_context();
                const w = area.get_width();
                const h = area.get_height();
                const r = h / 2;

                // Track
                _roundedRect(cr, 0, 0, w, h, r);
                cr.setSourceRGBA(1, 1, 1, 0.07);
                cr.fill();

                const p = area._pct || 0;
                if (p > 0) {
                    const fw = Math.max(r * 2, (p / 100) * w);

                    cr.save();
                    cr.rectangle(0, 0, fw, h);
                    cr.clip();
                    _roundedRect(cr, 0, 0, w, h, r);

                    if (area._limitHit || p <= 0) {
                        cr.setSourceRGB(0.85, 0.1, 0.1);
                    } else {
                        const g = new Cairo.LinearGradient(0, 0, fw, 0);
                        if (p < 10) {
                            g.addColorStopRGB(0, 0.95, 0.2, 0.15);
                            g.addColorStopRGB(1, 0.8, 0.1, 0.05);
                        } else if (p < 25) {
                            g.addColorStopRGB(0, 1.0, 0.55, 0.15);
                            g.addColorStopRGB(1, 0.9, 0.3, 0.05);
                        } else if (p < 50) {
                            g.addColorStopRGB(0, 0.35, 0.75, 0.35);
                            g.addColorStopRGB(0.7, 0.85, 0.65, 0.15);
                            g.addColorStopRGB(1, 0.95, 0.5, 0.1);
                        } else {
                            g.addColorStopRGB(0, 0.22, 0.72, 0.52);
                            g.addColorStopRGB(1, 0.35, 0.82, 0.38);
                        }
                        cr.setSource(g);
                    }
                    cr.fill();
                    cr.restore();

                    // Gloss highlight
                    cr.save();
                    cr.rectangle(0, 0, fw, h / 2);
                    cr.clip();
                    _roundedRect(cr, 0, 0, w, h, r);
                    cr.setSourceRGBA(1, 1, 1, 0.1);
                    cr.fill();
                    cr.restore();
                }
            });

            row.add_child(bar);
            this._animateBar(bar, pct);
        }

        row.add_child(new St.Label({
            text: `${Math.round(pct)}%`,
            style_class: 'au-row-pct'
        }));

        container.add_child(row);

        // Sub-info line
        if (resetsIn || limitHit) {
            const sub = new St.BoxLayout({ style_class: 'au-row-sub' });
            if (resetsIn) sub.add_child(new St.Label({ text: `Resets in ${resetsIn}`, style_class: 'au-row-resets' }));
            if (limitHit) sub.add_child(new St.Label({ text: 'LIMIT HIT', style_class: 'au-row-limit' }));
            container.add_child(sub);
        }

        return container;
    }

    // ── Bar animation ──────────────────────────────────────────

    _easeInOutQuad(t) {
        return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }

    _animateBar(bar, target, dur = 350) {
        const start = bar._pct || 0;
        const t0 = GLib.get_monotonic_time() / 1000;

        if (bar._animId) {
            GLib.Source.remove(bar._animId);
            const idx = this._barAnimationIds.indexOf(bar._animId);
            if (idx >= 0) this._barAnimationIds.splice(idx, 1);
        }

        const tick = () => {
            const elapsed = (GLib.get_monotonic_time() / 1000) - t0;
            const prog = Math.min(1, elapsed / dur);
            bar._pct = start + (target - start) * this._easeInOutQuad(prog);
            bar.queue_repaint();
            if (prog < 1) return GLib.SOURCE_CONTINUE;
            bar._animId = null;
            return GLib.SOURCE_REMOVE;
        };

        bar.queue_repaint();
        bar._animId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, tick);
        this._barAnimationIds.push(bar._animId);
    }

    // ── Helpers ─────────────────────────────────────────────────

    _displayAccount(item) {
        return item.account?.email || item.account?.plan || item.plan || '';
    }

    _statusColor(pct) {
        if (pct <= 0) return '#ef5350';
        if (pct < 10) return '#ff7043';
        if (pct < 20) return '#ffa726';
        if (pct < 50) return '#c0ca33';
        return '#66bb6a';
    }

    _simplifyModelName(id) {
        if (!id) return id;
        const map = {
            'gemini-2.5-pro': 'Pro', 'gemini-2.5-flash': 'Flash',
            'gemini-2.5-flash-lite': 'Flash Lite',
            'gemini-3-pro-preview': 'Pro', 'gemini-3-flash-preview': 'Flash',
        };
        return map[id] || id;
    }

    _groupModelsByPercent(quotas) {
        if (!quotas?.length) return [];
        const groups = {};
        quotas.forEach(q => {
            const p = q.percent_left ?? 0;
            if (!groups[p]) groups[p] = [];
            groups[p].push(q);
        });
        return Object.entries(groups).map(([pct, qs]) => ({
            percentLeft: parseFloat(pct),
            models: qs.map(q => ({ name: q.label || this._simplifyModelName(q.model_id), modelId: q.model_id, resetsIn: q.resets_in })),
            resetsIn: qs[0]?.resets_in
        }));
    }

    _hasMultiModelSplit(item) {
        if (!item.usage?.extra?.model_quotas) return false;
        return this._groupModelsByPercent(item.usage.extra.model_quotas).length > 1;
    }

    _formatTokens(n) {
        if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
        if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
        return n.toString();
    }

    _makeModelUsageBox(mu) {
        if (!mu) return null;
        const box = new St.BoxLayout({ vertical: true, style_class: 'au-model-box' });

        const addSection = (label, models) => {
            if (!models?.length) return;
            const total = models.reduce((s, m) => s + (m.cost_usd || 0), 0);
            box.add_child(new St.Label({ text: `${label}:  $${total.toFixed(2)}`, style_class: 'au-model-header' }));
            models.forEach(m => {
                box.add_child(new St.Label({
                    text: `${m.model}: I:${this._formatTokens(m.input_tokens)} O:${this._formatTokens(m.output_tokens)}`,
                    style_class: 'au-model-row'
                }));
            });
        };
        addSection('Session', mu.session);
        addSection('Weekly', mu.weekly);

        return box.get_children().length > 0 ? box : null;
    }

    _makeExtraInfo(extra, provider) {
        const box = new St.BoxLayout({ vertical: true, style_class: 'au-extra-box' });

        if (provider === 'codex' && extra.credits) {
            box.add_child(new St.Label({ text: `Credits: ${extra.credits.balance ?? 'N/A'}`, style_class: 'au-extra-text' }));
        }
        if (provider === 'claude') {
            if (extra.weekly_sonnet) box.add_child(new St.Label({ text: `Sonnet: ${extra.weekly_sonnet.percent_left}%`, style_class: 'au-extra-text' }));
            if (extra.weekly_opus) box.add_child(new St.Label({ text: `Opus: ${extra.weekly_opus.percent_left}%`, style_class: 'au-extra-text' }));
        }
        if (provider === 'antigravity' && extra.prompt_credits) {
            box.add_child(new St.Label({ text: `Prompt Credits: ${extra.prompt_credits}`, style_class: 'au-extra-text' }));
        }

        return box.get_children().length > 0 ? box : null;
    }

    _updateErrorState(msg) {
        this._box.destroy_all_children();
        this._box.add_child(new St.Label({
            text: 'Error', y_align: Clutter.ActorAlign.CENTER,
            style_class: 'au-panel-label au-panel-error'
        }));
        this.menu.removeAll();
        this.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Error: ${msg || 'Unknown'}`));
        const retry = new PopupMenu.PopupMenuItem('Retry');
        retry.connect('activate', () => this._fetchData());
        this.menu.addMenuItem(retry);
    }

    _formatTimeAgo(ts) {
        if (!ts || ts <= 0) return 'unknown';
        const s = Math.floor((Date.now() - ts) / 1000);
        if (s < 0) return 'just now';
        if (s < 60) return `${s}s ago`;
        const m = Math.floor(s / 60);
        if (m < 60) return `${m}m ago`;
        const h = Math.floor(m / 60);
        if (h < 24) return `${h}h ago`;
        return `${Math.floor(h / 24)}d ago`;
    }

    destroy() {
        if (this._timeoutId) { GLib.Source.remove(this._timeoutId); this._timeoutId = null; }
        this._barAnimationIds.forEach(id => { try { GLib.Source.remove(id); } catch (e) {} });
        this._barAnimationIds = [];
        this._settingsSignals.forEach(id => { try { this._extension._settings.disconnect(id); } catch (e) {} });
        this._settingsSignals = [];
        this._labels = {};
        this._lastData = null;
        this._lastDataJSON = '';
        this._fetching = false;
        this._extension = null;
        super.destroy();
    }
});

export default class AgentUsageExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new AgentUsageIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }
    disable() {
        if (this._indicator) { this._indicator.destroy(); this._indicator = null; }
        this._settings = null;
    }
}
