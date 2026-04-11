import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function titleCase(value) {
    return value
        .split(/[-_]/g)
        .filter(Boolean)
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
}

function parseConfiguredProviders(stdout) {
    const providers = [];

    stdout
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .forEach(line => {
            const splitAt = line.lastIndexOf(': ');
            if (splitAt < 0)
                return;

            const hostPart = line.slice(0, splitAt).trim();
            const providersPart = line.slice(splitAt + 2).trim();
            const host = hostPart.replace(/\s+\(ssh:.*\)$/, '').trim();

            if (!host || !providersPart)
                return;

            providersPart
                .split(',')
                .map(provider => provider.trim())
                .filter(Boolean)
                .forEach(provider => {
                    providers.push({
                        id: `${provider}@${host}`,
                        label: `${titleCase(provider)} (${host})`,
                        desc: host === 'local'
                            ? `Configured ${titleCase(provider)} provider`
                            : `Configured on ${host}`,
                    });
                });
        });

    return providers;
}

export default class AgentUsagePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        window.add(page);

        const panelGroup = new Adw.PreferencesGroup({
            title: 'Panel Display',
            description: 'Choose which providers appear in the GNOME top bar'
        });
        page.add(panelGroup);

        const panelProvidersRow = new Adw.ExpanderRow({
            title: 'Providers in Panel',
            subtitle: 'Uses your configured hosts and providers from agent-usage'
        });
        panelGroup.add(panelProvidersRow);

        const loadingRow = new Adw.ActionRow({
            title: 'Loading configured providers…',
            subtitle: 'Reading provider list from agent-usage'
        });
        panelProvidersRow.add_row(loadingRow);

        this._populateProviderRows(settings, panelProvidersRow, loadingRow);

        const refreshGroup = new Adw.PreferencesGroup({
            title: 'Refresh Settings',
            description: 'Control how often the extension asks the CLI for new data'
        });
        page.add(refreshGroup);

        const refreshRow = new Adw.SpinRow({
            title: 'Refresh Interval',
            subtitle: 'Minutes between updates (minimum 1)',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 60,
                step_increment: 1,
                page_increment: 5,
                value: settings.get_int('refresh-interval')
            })
        });
        refreshRow.connect('notify::value', () => {
            settings.set_int('refresh-interval', refreshRow.get_value());
        });
        refreshGroup.add(refreshRow);

        const appearanceGroup = new Adw.PreferencesGroup({
            title: 'Appearance',
            description: 'Tune how status, thresholds, and reset details are displayed'
        });
        page.add(appearanceGroup);

        const showProgressBarRow = new Adw.SwitchRow({
            title: 'Show Progress Bars',
            subtitle: 'Display visual bars in the popup menu',
            active: settings.get_boolean('show-progress-bars')
        });
        showProgressBarRow.connect('notify::active', () => {
            settings.set_boolean('show-progress-bars', showProgressBarRow.get_active());
        });
        appearanceGroup.add(showProgressBarRow);

        const showExtraInfoRow = new Adw.SwitchRow({
            title: 'Show Extra Info',
            subtitle: 'Display provider-specific details such as credits and model usage',
            active: settings.get_boolean('show-extra-info')
        });
        showExtraInfoRow.connect('notify::active', () => {
            settings.set_boolean('show-extra-info', showExtraInfoRow.get_active());
        });
        appearanceGroup.add(showExtraInfoRow);

        const exactResetRow = new Adw.SwitchRow({
            title: 'Show Exact Reset Time',
            subtitle: 'Display UTC timestamps alongside relative reset countdowns in the popup',
            active: settings.get_boolean('show-exact-reset-time')
        });
        exactResetRow.connect('notify::active', () => {
            settings.set_boolean('show-exact-reset-time', exactResetRow.get_active());
        });
        appearanceGroup.add(exactResetRow);

        const warnThresholdRow = new Adw.SpinRow({
            title: 'Warning Threshold',
            subtitle: 'Remaining percentage at or below this value uses warning styling',
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 50,
                step_increment: 1,
                page_increment: 5,
                value: settings.get_int('warn-threshold')
            })
        });
        warnThresholdRow.connect('notify::value', () => {
            settings.set_int('warn-threshold', warnThresholdRow.get_value());
        });
        appearanceGroup.add(warnThresholdRow);

        const errorThresholdRow = new Adw.SpinRow({
            title: 'Critical Threshold',
            subtitle: 'Remaining percentage at or below this value uses critical styling',
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 50,
                step_increment: 1,
                page_increment: 5,
                value: settings.get_int('error-threshold')
            })
        });
        errorThresholdRow.connect('notify::value', () => {
            settings.set_int('error-threshold', errorThresholdRow.get_value());
        });
        appearanceGroup.add(errorThresholdRow);
    }

    _populateProviderRows(settings, panelProvidersRow, loadingRow) {
        const proc = Gio.Subprocess.new(
            ['agent-usage', '--hosts'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
        );

        proc.communicate_utf8_async(null, null, (subprocess, result) => {
            try {
                const [, stdout, stderr] = subprocess.communicate_utf8_finish(result);
                panelProvidersRow.remove(loadingRow);

                const configured = parseConfiguredProviders(stdout || '');
                const selected = settings.get_strv('panel-providers');

                selected
                    .filter(id => id !== 'all')
                    .forEach(id => {
                        if (!configured.find(provider => provider.id === id)) {
                            configured.push({
                                id,
                                label: id,
                                desc: 'Saved selection not currently returned by agent-usage',
                            });
                        }
                    });

                const providers = [
                    { id: 'all', label: 'All Providers', desc: 'Show every configured provider in the panel' },
                    ...configured.sort((a, b) => a.label.localeCompare(b.label)),
                ];

                this._addProviderSwitches(settings, panelProvidersRow, providers);

                if (providers.length === 1) {
                    panelProvidersRow.add_row(new Adw.ActionRow({
                        title: 'No configured providers found',
                        subtitle: 'Check your agent-usage configuration'
                    }));
                }
            } catch (e) {
                panelProvidersRow.remove(loadingRow);
                panelProvidersRow.add_row(new Adw.ActionRow({
                    title: 'Could not load providers',
                    subtitle: e.message || 'agent-usage --hosts failed'
                }));
            }
        });
    }

    _addProviderSwitches(settings, panelProvidersRow, providers) {
        const rows = [];
        let syncing = false;

        const syncRows = () => {
            syncing = true;
            const current = settings.get_strv('panel-providers');
            rows.forEach(({ id, row }) => {
                const active = id === 'all'
                    ? current.length === 0 || current.includes('all')
                    : current.includes(id);
                row.set_active(active);
            });
            syncing = false;
        };

        const updateSelection = (id, active) => {
            let current = settings.get_strv('panel-providers');

            if (id === 'all') {
                settings.set_strv('panel-providers', active ? ['all'] : []);
                return;
            }

            current = current.filter(value => value !== 'all');
            if (active) {
                if (!current.includes(id))
                    current.push(id);
            } else {
                current = current.filter(value => value !== id);
            }

            settings.set_strv('panel-providers', current);
        };

        providers.forEach(provider => {
            const row = new Adw.SwitchRow({
                title: provider.label,
                subtitle: provider.desc
            });

            row.connect('notify::active', () => {
                if (syncing)
                    return;
                updateSelection(provider.id, row.get_active());
                syncRows();
            });

            rows.push({ id: provider.id, row });
            panelProvidersRow.add_row(row);
        });

        settings.connect('changed::panel-providers', syncRows);
        syncRows();
    }
}
