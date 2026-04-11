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

const LIVE_LABEL_INTERVAL_SECONDS = 30;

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

        this._lastData = null;
        this._lastDataJSON = '';
        this._lastFetchTime = 0;
        this._lastErrorMessage = null;
        this._timeoutId = null;
        this._clockTimeoutId = null;
        this._settingsSignals = [];
        this._barAnimationIds = [];
        this._dynamicLabels = [];
        this._fetching = false;

        this._box.add_child(new St.Label({
            text: 'loading...',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'au-panel-label'
        }));

        this._setupSettingsListeners();
        this._startMonitoring();
        this._restartLiveClock();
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
        listen('warn-threshold', () => {
            if (this._lastData) {
                this._updatePanel(this._lastData);
                this._rebuildMenu(this._lastData);
            }
        });
        listen('error-threshold', () => {
            if (this._lastData) {
                this._updatePanel(this._lastData);
                this._rebuildMenu(this._lastData);
            }
        });
        listen('show-exact-reset-time', () => this._refreshDynamicLabels());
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

        const intervalMinutes = Math.max(1, this._extension._settings.get_int('refresh-interval') || 5);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, intervalMinutes * 60, () => {
            this._fetchData();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _restartLiveClock() {
        if (this._clockTimeoutId) {
            GLib.Source.remove(this._clockTimeoutId);
            this._clockTimeoutId = null;
        }

        this._clockTimeoutId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            LIVE_LABEL_INTERVAL_SECONDS,
            () => {
                this._refreshDynamicLabels();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    _clearDynamicLabels() {
        this._dynamicLabels = [];
    }

    _registerDynamicLabel(label, builder) {
        const binding = { label, builder };
        this._dynamicLabels.push(binding);
        this._updateDynamicLabel(binding);
    }

    _updateDynamicLabel(binding) {
        if (!binding?.label)
            return false;

        try {
            const text = binding.builder?.() ?? '';
            binding.label.set_text(text);
            return true;
        } catch (e) {
            return false;
        }
    }

    _refreshDynamicLabels() {
        this._dynamicLabels = this._dynamicLabels.filter(binding => this._updateDynamicLabel(binding));
    }

    _fetchData() {
        if (this._fetching)
            return;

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
                        const rawJSON = stdout.trim();
                        const data = JSON.parse(rawJSON);
                        this._handleData(data, rawJSON);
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
        this._lastErrorMessage = null;

        this._updatePanel(data);

        if (rawJSON !== this._lastDataJSON) {
            this._lastDataJSON = rawJSON;
            this._rebuildMenu(data);
        } else {
            this._refreshDynamicLabels();
        }
    }

    _handleError(message) {
        this._lastErrorMessage = message;
        if (this._lastData) {
            this._refreshDynamicLabels();
            this._updatePanel(this._lastData);
        } else {
            this._updateErrorState(message);
        }
    }

    _filterPanelItems(data) {
        const panelProviders = this._extension._settings.get_strv('panel-providers');
        const showAll = panelProviders.length === 0 || panelProviders.includes('all');
        return showAll ? data : data.filter(item => panelProviders.includes(`${item.provider}@${item.host}`));
    }

    _normalizeWindow(key, label, window, limitHit = false) {
        if (!window)
            return null;

        const percentLeft = Number.isFinite(window.percent_left) ? window.percent_left : 0;
        const resetTs = Number.isFinite(window.resets_at_ts) ? window.resets_at_ts : 0;

        return {
            key,
            label,
            percentLeft,
            resetTs,
            resetText: window.resets_in || null,
            limitHit: Boolean(limitHit || percentLeft <= 0),
        };
    }

    _normalizeGroupWindow(modelGroup) {
        return {
            key: 'weekly',
            label: 'Weekly',
            percentLeft: Number.isFinite(modelGroup.percentLeft) ? modelGroup.percentLeft : 0,
            resetTs: Number.isFinite(modelGroup.resetTs) ? modelGroup.resetTs : 0,
            resetText: modelGroup.resetsIn || null,
            limitHit: (modelGroup.percentLeft ?? 0) <= 0,
        };
    }

    _normalizeProvider(item, modelGroup = null) {
        const session = modelGroup ? null : this._normalizeWindow(
            'session',
            'Session',
            item.usage?.session,
            item.limits_exceeded?.daily
        );
        const weekly = modelGroup
            ? this._normalizeGroupWindow(modelGroup)
            : this._normalizeWindow(
                'weekly',
                'Weekly',
                item.usage?.weekly,
                item.limits_exceeded?.weekly
            );

        const windows = [session, weekly].filter(Boolean);

        let state = 'active';
        if (item.error)
            state = 'error';
        else if (item.limits_exceeded?.daily)
            state = 'limited_session';
        else if (item.limits_exceeded?.weekly)
            state = 'limited_weekly';

        const primaryWindow = modelGroup
            ? weekly
            : state === 'limited_session'
                ? (session || weekly)
                : state === 'limited_weekly'
                    ? (weekly || session)
                    : (session || weekly);

        const primaryPercent = primaryWindow?.percentLeft ?? 0;
        const sortPercent = windows.length > 0
            ? Math.min(...windows.map(window => window.percentLeft))
            : primaryPercent;

        let severity;
        if (state === 'error')
            severity = 'error';
        else if (state === 'limited_session' || state === 'limited_weekly')
            severity = 'critical';
        else
            severity = this._severityFromPercent(sortPercent);

        let badgeText = 'Active';
        if (state === 'limited_session')
            badgeText = 'Session Limited';
        else if (state === 'limited_weekly')
            badgeText = 'Weekly Limited';
        else if (state === 'error')
            badgeText = 'Error';

        return {
            item,
            modelGroup,
            state,
            severity,
            badgeText,
            displayName: this._displayName(item, modelGroup),
            windows,
            primaryPercent,
            sortPercent,
        };
    }

    _updatePanel(data) {
        this._box.destroy_all_children();

        const filtered = this._filterPanelItems(data).map(item => this._normalizeProvider(item));

        filtered.forEach(view => {
            const label = new St.Label({
                text: this._panelText(view),
                y_align: Clutter.ActorAlign.CENTER,
                style_class: `au-panel-label au-panel-label-${view.severity}`
            });
            this._box.add_child(label);
        });

        if (filtered.length === 0) {
            this._box.add_child(new St.Label({
                text: 'No providers',
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'au-panel-label'
            }));
        }
    }

    _panelText(view) {
        const provider = view.item.provider;
        if (view.state === 'error')
            return `${provider}: ERR`;
        if (view.state === 'limited_session')
            return `${provider}: session`;
        if (view.state === 'limited_weekly')
            return `${provider}: weekly`;
        return `${provider}: ${Math.round(view.primaryPercent)}%`;
    }

    _rebuildMenu(data) {
        this._barAnimationIds.forEach(id => {
            try {
                GLib.Source.remove(id);
            } catch (e) {
            }
        });
        this._barAnimationIds = [];
        this._clearDynamicLabels();
        this.menu.removeAll();

        this._addTitle(data);

        const summaryViews = data.map(item => this._normalizeProvider(item));
        this._addStatusBar(summaryViews);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const sorted = [...data]
            .map(item => this._normalizeProvider(item))
            .sort((a, b) => this._compareViews(a, b));

        sorted.forEach(view => {
            const item = view.item;
            if (this._hasMultiModelSplit(item) && !item.error) {
                this._groupModelsByPercent(item.usage.extra.model_quotas).forEach(group => {
                    this._addProviderCard(this._normalizeProvider(item, group));
                });
            } else {
                this._addProviderCard(view);
            }
        });

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const refresh = new PopupMenu.PopupMenuItem('Refresh Now');
        refresh.label.add_style_class_name('au-action-label');
        refresh.connect('activate', () => {
            this._lastDataJSON = '';
            this._fetchData();
        });
        this.menu.addMenuItem(refresh);

        const settings = new PopupMenu.PopupMenuItem('Settings');
        settings.label.add_style_class_name('au-action-label');
        settings.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(settings);

        this._refreshDynamicLabels();
    }

    _compareViews(a, b) {
        const rank = { critical: 0, warning: 1, ok: 2, error: 3 };
        const aRank = rank[a.severity] ?? 9;
        const bRank = rank[b.severity] ?? 9;

        if (aRank !== bRank)
            return aRank - bRank;
        return a.sortPercent - b.sortPercent;
    }

    _addTitle(data) {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        const box = new St.BoxLayout({ x_expand: true, style_class: 'au-title-box' });

        box.add_child(new St.Label({
            text: 'Agent Usage',
            style_class: 'au-title',
            x_expand: true
        }));

        const freshness = new St.Label({
            style_class: 'au-title-meta',
            y_align: Clutter.ActorAlign.CENTER
        });
        this._registerDynamicLabel(freshness, () => this._titleMetaText());
        box.add_child(freshness);

        let hasSession = false;
        let hasWeekly = false;
        data.forEach(entry => {
            if (entry.usage?.session)
                hasSession = true;
            if (entry.usage?.weekly)
                hasWeekly = true;
        });

        if (hasSession)
            box.add_child(this._scopeBadge('session'));
        if (hasWeekly)
            box.add_child(this._scopeBadge('weekly'));

        item.add_child(box);
        this.menu.addMenuItem(item);
    }

    _scopeBadge(text) {
        return new St.Label({
            text,
            style_class: 'au-scope-badge',
            y_align: Clutter.ActorAlign.CENTER
        });
    }

    _titleMetaText() {
        if (this._lastErrorMessage && !this._lastFetchTime)
            return 'Load failed';
        if (!this._lastFetchTime)
            return 'Waiting for data';
        return `Updated ${this._formatAge(Date.now() - this._lastFetchTime)}`;
    }

    _addStatusBar(views) {
        let active = 0;
        let limitedSession = 0;
        let limitedWeekly = 0;
        let errors = 0;
        let warning = 0;
        let mostConstrained = null;

        views.forEach(view => {
            if (view.state === 'error') {
                errors++;
                return;
            }

            if (view.state === 'limited_session')
                limitedSession++;
            else if (view.state === 'limited_weekly')
                limitedWeekly++;
            else if (view.severity === 'warning') {
                warning++;
                active++;
            } else {
                active++;
            }

            if (!mostConstrained || view.sortPercent < mostConstrained.sortPercent)
                mostConstrained = view;
        });

        const limitedTotal = limitedSession + limitedWeekly;

        let heading = 'All Providers Active';
        let headingClass = 'au-status-ok';
        if (limitedTotal > 0) {
            heading = `${limitedTotal} Provider${limitedTotal === 1 ? '' : 's'} Limited`;
            headingClass = 'au-status-crit';
        } else if (errors > 0) {
            heading = `${errors} Provider${errors === 1 ? '' : 's'} Error`;
            headingClass = 'au-status-crit';
        } else if (warning > 0) {
            heading = 'Low Remaining Capacity';
            headingClass = 'au-status-warn';
        }

        const detailParts = [];
        if (active > 0)
            detailParts.push(`${active} active`);
        if (limitedSession > 0)
            detailParts.push(`${limitedSession} session-limited`);
        if (limitedWeekly > 0)
            detailParts.push(`${limitedWeekly} weekly-limited`);
        if (errors > 0)
            detailParts.push(`${errors} error${errors === 1 ? '' : 's'}`);

        let detail = detailParts.join(', ');
        if (mostConstrained && mostConstrained.sortPercent < 100) {
            detail += `${detail ? '  ·  ' : ''}${mostConstrained.item.provider}: ${Math.round(mostConstrained.sortPercent)}%`;
        }

        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        const box = new St.BoxLayout({ vertical: true, style_class: 'au-status-box' });
        box.add_child(new St.Label({
            text: heading,
            style_class: `au-status-heading ${headingClass}`
        }));
        box.add_child(new St.Label({
            text: detail || 'No provider data yet',
            style_class: 'au-status-detail'
        }));
        item.add_child(box);
        this.menu.addMenuItem(item);
    }

    _addProviderCard(view) {
        const item = view.item;
        const card = new St.BoxLayout({
            vertical: true,
            style_class: `au-card au-card-${view.severity}`
        });

        const header = new St.BoxLayout({
            vertical: true,
            style_class: 'au-card-header'
        });
        const headerTop = new St.BoxLayout({ style_class: 'au-card-header-top' });

        headerTop.add_child(new St.Label({
            text: '●',
            style_class: `au-card-dot au-card-dot-${view.severity}`
        }));
        headerTop.add_child(new St.Label({
            text: view.displayName,
            style_class: 'au-card-name',
            x_expand: true
        }));
        headerTop.add_child(new St.Label({
            text: view.badgeText,
            style_class: `${this._badgeClass(view)}`
        }));
        header.add_child(headerTop);

        const meta = new St.Label({ style_class: 'au-card-meta' });
        this._registerDynamicLabel(meta, () => this._providerMetaText(view));
        header.add_child(meta);

        if (item.error) {
            header.add_child(new St.Label({
                text: item.error.message || 'Unknown error',
                style_class: 'au-card-error-text'
            }));
        }

        card.add_child(header);

        if (!item.error && item.usage) {
            const showBars = this._extension._settings.get_boolean('show-progress-bars');
            view.windows.forEach(window => card.add_child(this._makeUsageRow(window, showBars)));

            if (!view.modelGroup) {
                if (item.usage.extra?.model_usage) {
                    const muBox = this._makeModelUsageBox(item.usage.extra.model_usage);
                    if (muBox)
                        card.add_child(muBox);
                }
                if (this._extension._settings.get_boolean('show-extra-info') && item.usage.extra) {
                    const extra = this._makeExtraInfo(item.usage.extra, item.provider);
                    if (extra)
                        card.add_child(extra);
                }
            }
        }

        const menuItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            style_class: 'au-card-item'
        });
        menuItem.add_child(card);
        this.menu.addMenuItem(menuItem);
    }

    _badgeClass(view) {
        if (view.state === 'error')
            return 'au-badge au-badge-error';
        if (view.state === 'active')
            return 'au-badge au-badge-ok';
        return 'au-badge au-badge-critical';
    }

    _providerMetaText(view) {
        const parts = [];
        const item = view.item;

        if (!view.modelGroup && item.host)
            parts.push(item.host);
        if (!view.modelGroup) {
            const acct = this._displayAccount(item);
            if (acct)
                parts.push(acct);
        }

        const freshness = this._sourceText(item);
        if (freshness)
            parts.push(freshness);

        if (this._lastFetchTime)
            parts.push(`updated ${this._formatAge(Date.now() - this._lastFetchTime)}`);

        return parts.join(' · ');
    }

    _sourceText(item) {
        if (item.error)
            return 'Error state';
        if (item.source === 'fresh')
            return 'Live data';
        if (item.source === 'waiting')
            return 'Waiting for reset';
        if (item.source === 'cached')
            return 'Cached';
        if (item.cache_hit)
            return 'Cached';
        return null;
    }

    _makeUsageRow(window, showBar) {
        const container = new St.BoxLayout({ vertical: true, style_class: 'au-row-wrap' });
        const row = new St.BoxLayout({ style_class: 'au-row' });
        const severity = window.limitHit ? 'critical' : this._severityFromPercent(window.percentLeft);

        row.add_child(new St.Label({
            text: window.label,
            style_class: 'au-row-label'
        }));

        if (showBar) {
            const bar = new St.DrawingArea({
                style_class: 'au-bar',
                x_expand: true,
                height: 12
            });
            bar._pct = 0;
            bar._limitHit = window.limitHit;
            bar._severity = severity;
            bar._animId = null;

            bar.connect('repaint', area => {
                const cr = area.get_context();
                const width = area.get_width();
                const height = area.get_height();
                const radius = height / 2;

                _roundedRect(cr, 0, 0, width, height, radius);
                cr.setSourceRGBA(1, 1, 1, 0.07);
                cr.fill();

                const pct = area._pct || 0;
                if (pct <= 0)
                    return;

                const fillWidth = Math.max(radius * 2, (pct / 100) * width);
                cr.save();
                cr.rectangle(0, 0, fillWidth, height);
                cr.clip();
                _roundedRect(cr, 0, 0, width, height, radius);
                cr.setSource(this._barGradient(fillWidth, area._severity, area._limitHit));
                cr.fill();
                cr.restore();

                cr.save();
                cr.rectangle(0, 0, fillWidth, height / 2);
                cr.clip();
                _roundedRect(cr, 0, 0, width, height, radius);
                cr.setSourceRGBA(1, 1, 1, 0.12);
                cr.fill();
                cr.restore();
            });

            row.add_child(bar);
            this._animateBar(bar, window.percentLeft);
        }

        row.add_child(new St.Label({
            text: `${Math.round(window.percentLeft)}%`,
            style_class: `au-row-pct au-row-pct-${severity}`
        }));
        container.add_child(row);

        const resetText = this._buildResetText(window);
        if (resetText || window.limitHit) {
            const sub = new St.BoxLayout({ style_class: 'au-row-sub' });

            if (resetText) {
                const resetLabel = new St.Label({ style_class: 'au-row-resets' });
                if (window.resetTs) {
                    this._registerDynamicLabel(resetLabel, () => this._buildResetText(window));
                } else {
                    resetLabel.set_text(resetText);
                }
                sub.add_child(resetLabel);
            }

            if (window.limitHit) {
                sub.add_child(new St.Label({
                    text: 'LIMIT HIT',
                    style_class: 'au-row-limit'
                }));
            }
            container.add_child(sub);
        }

        return container;
    }

    _barGradient(width, severity, limitHit) {
        const gradient = new Cairo.LinearGradient(0, 0, width, 0);

        if (limitHit || severity === 'critical') {
            gradient.addColorStopRGB(0, 0.89, 0.35, 0.32);
            gradient.addColorStopRGB(1, 0.69, 0.18, 0.18);
            return gradient;
        }

        if (severity === 'warning') {
            gradient.addColorStopRGB(0, 0.95, 0.69, 0.24);
            gradient.addColorStopRGB(1, 0.86, 0.48, 0.14);
            return gradient;
        }

        gradient.addColorStopRGB(0, 0.36, 0.78, 0.54);
        gradient.addColorStopRGB(1, 0.19, 0.58, 0.39);
        return gradient;
    }

    _easeInOutQuad(t) {
        return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }

    _animateBar(bar, target, duration = 350) {
        const start = bar._pct || 0;
        const startTs = GLib.get_monotonic_time() / 1000;

        if (bar._animId) {
            GLib.Source.remove(bar._animId);
            const idx = this._barAnimationIds.indexOf(bar._animId);
            if (idx >= 0)
                this._barAnimationIds.splice(idx, 1);
        }

        const tick = () => {
            const elapsed = (GLib.get_monotonic_time() / 1000) - startTs;
            const progress = Math.min(1, elapsed / duration);
            bar._pct = start + (target - start) * this._easeInOutQuad(progress);
            bar.queue_repaint();
            if (progress < 1)
                return GLib.SOURCE_CONTINUE;

            bar._animId = null;
            return GLib.SOURCE_REMOVE;
        };

        bar.queue_repaint();
        bar._animId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, tick);
        this._barAnimationIds.push(bar._animId);
    }

    _displayName(item, modelGroup) {
        let name = item.provider.toUpperCase();
        if (modelGroup) {
            const models = modelGroup.models.map(model => model.name).join(', ');
            name += ` (${models})`;
        }
        return name;
    }

    _displayAccount(item) {
        return item.account?.email || item.account?.plan || item.plan || '';
    }

    _buildResetText(window) {
        if (window.resetTs) {
            const relative = this._formatRelativeDuration(window.resetTs - this._nowSeconds());
            let text = relative === 'now' ? 'Resets now' : `Resets in ${relative}`;
            if (this._extension._settings.get_boolean('show-exact-reset-time'))
                text += ` · ${this._formatUtc(window.resetTs)}`;
            return text;
        }

        if (window.resetText)
            return `Resets in ${window.resetText}`;
        return '';
    }

    _nowSeconds() {
        return Math.floor(Date.now() / 1000);
    }

    _formatRelativeDuration(seconds) {
        if (seconds <= 0)
            return 'now';

        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);

        const parts = [];
        if (days > 0)
            parts.push(`${days}d`);
        if (hours > 0)
            parts.push(`${hours}h`);
        if (minutes > 0 && days === 0)
            parts.push(`${minutes}m`);

        return parts.length > 0 ? parts.join(' ') : 'now';
    }

    _formatUtc(ts) {
        if (!ts)
            return '';

        const date = new Date(ts * 1000);
        const year = date.getUTCFullYear();
        const month = `${date.getUTCMonth() + 1}`.padStart(2, '0');
        const day = `${date.getUTCDate()}`.padStart(2, '0');
        const hour = `${date.getUTCHours()}`.padStart(2, '0');
        const minute = `${date.getUTCMinutes()}`.padStart(2, '0');
        return `${year}-${month}-${day} ${hour}:${minute} UTC`;
    }

    _formatAge(ms) {
        if (!ms || ms <= 0)
            return 'just now';

        const seconds = Math.floor(ms / 1000);
        if (seconds < 60)
            return 'just now';

        const minutes = Math.floor(seconds / 60);
        if (minutes < 60)
            return `${minutes}m ago`;

        const hours = Math.floor(minutes / 60);
        if (hours < 24)
            return `${hours}h ago`;

        return `${Math.floor(hours / 24)}d ago`;
    }

    _severityFromPercent(percentLeft) {
        const configuredWarn = this._extension._settings.get_int('warn-threshold');
        const configuredCrit = this._extension._settings.get_int('error-threshold');
        const crit = Math.min(configuredWarn, configuredCrit);
        const warn = Math.max(configuredWarn, configuredCrit);

        if (percentLeft <= 0)
            return 'critical';
        if (percentLeft <= crit)
            return 'critical';
        if (percentLeft <= warn)
            return 'warning';
        return 'ok';
    }

    _simplifyModelName(id) {
        if (!id)
            return id;

        const map = {
            'gemini-2.5-pro': 'Pro',
            'gemini-2.5-flash': 'Flash',
            'gemini-2.5-flash-lite': 'Flash Lite',
            'gemini-3-pro-preview': 'Pro',
            'gemini-3-flash-preview': 'Flash',
            'gemini-3.1-pro-preview': '3.1 Pro',
            'gemini-3.1-flash-lite-preview': '3.1 Flash Lite',
        };
        return map[id] || id;
    }

    _groupModelsByPercent(quotas) {
        if (!quotas?.length)
            return [];

        const groups = {};
        quotas.forEach(quota => {
            const percentLeft = quota.percent_left ?? 0;
            if (!groups[percentLeft])
                groups[percentLeft] = [];
            groups[percentLeft].push(quota);
        });

        return Object.entries(groups)
            .map(([pct, groupedQuotas]) => ({
                percentLeft: parseFloat(pct),
                models: groupedQuotas.map(quota => ({
                    name: quota.label || this._simplifyModelName(quota.model_id),
                    modelId: quota.model_id,
                })),
                resetTs: groupedQuotas[0]?.resets_at_ts || 0,
                resetsIn: groupedQuotas[0]?.resets_in || groupedQuotas[0]?.reset_description || null,
            }))
            .sort((a, b) => a.percentLeft - b.percentLeft);
    }

    _hasMultiModelSplit(item) {
        if (!item.usage?.extra?.model_quotas)
            return false;
        return this._groupModelsByPercent(item.usage.extra.model_quotas).length > 1;
    }

    _formatTokens(count) {
        if (count >= 1e6)
            return `${(count / 1e6).toFixed(1)}M`;
        if (count >= 1e3)
            return `${(count / 1e3).toFixed(1)}k`;
        return count.toString();
    }

    _makeModelUsageBox(modelUsage) {
        if (!modelUsage)
            return null;

        const box = new St.BoxLayout({ vertical: true, style_class: 'au-model-box' });

        const addSection = (label, models) => {
            if (!models?.length)
                return;

            const total = models.reduce((sum, model) => sum + (model.cost_usd || 0), 0);
            box.add_child(new St.Label({
                text: `${label}: $${total.toFixed(2)}`,
                style_class: 'au-model-header'
            }));

            models.forEach(model => {
                box.add_child(new St.Label({
                    text: `${model.model}: I:${this._formatTokens(model.input_tokens)} O:${this._formatTokens(model.output_tokens)}`,
                    style_class: 'au-model-row'
                }));
            });
        };

        addSection('Session', modelUsage.session);
        addSection('Weekly', modelUsage.weekly);
        return box.get_children().length > 0 ? box : null;
    }

    _makeExtraInfo(extra, provider) {
        const box = new St.BoxLayout({ vertical: true, style_class: 'au-extra-box' });

        if (provider === 'codex' && extra.credits) {
            box.add_child(new St.Label({
                text: `Credits: ${extra.credits.balance ?? 'N/A'}`,
                style_class: 'au-extra-text'
            }));
        }

        if (provider === 'claude') {
            if (extra.weekly_sonnet) {
                box.add_child(new St.Label({
                    text: `Sonnet: ${extra.weekly_sonnet.percent_left}%`,
                    style_class: 'au-extra-text'
                }));
            }
            if (extra.weekly_opus) {
                box.add_child(new St.Label({
                    text: `Opus: ${extra.weekly_opus.percent_left}%`,
                    style_class: 'au-extra-text'
                }));
            }
            if (extra.extra_usage?.is_enabled) {
                box.add_child(new St.Label({
                    text: `Extra usage: ${extra.extra_usage.used_credits}/${extra.extra_usage.monthly_limit}`,
                    style_class: 'au-extra-text'
                }));
            }
        }

        if (provider === 'antigravity') {
            if (extra.prompt_credits !== undefined) {
                box.add_child(new St.Label({
                    text: `Prompt credits: ${extra.prompt_credits}`,
                    style_class: 'au-extra-text'
                }));
            }
            if (extra.flow_credits !== undefined) {
                box.add_child(new St.Label({
                    text: `Flow credits: ${extra.flow_credits}`,
                    style_class: 'au-extra-text'
                }));
            }
        }

        return box.get_children().length > 0 ? box : null;
    }

    _updateErrorState(message) {
        this._box.destroy_all_children();
        this._clearDynamicLabels();

        this._box.add_child(new St.Label({
            text: 'Error',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'au-panel-label au-panel-label-error'
        }));

        this.menu.removeAll();
        this.menu.addMenuItem(new PopupMenu.PopupMenuItem(`Error: ${message || 'Unknown'}`));

        const retry = new PopupMenu.PopupMenuItem('Retry');
        retry.connect('activate', () => this._fetchData());
        this.menu.addMenuItem(retry);
    }

    destroy() {
        if (this._timeoutId) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = null;
        }
        if (this._clockTimeoutId) {
            GLib.Source.remove(this._clockTimeoutId);
            this._clockTimeoutId = null;
        }

        this._barAnimationIds.forEach(id => {
            try {
                GLib.Source.remove(id);
            } catch (e) {
            }
        });
        this._barAnimationIds = [];
        this._dynamicLabels = [];

        this._settingsSignals.forEach(id => {
            try {
                this._extension._settings.disconnect(id);
            } catch (e) {
            }
        });
        this._settingsSignals = [];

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
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        this._settings = null;
    }
}
