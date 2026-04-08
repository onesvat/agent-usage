import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import GObject from 'gi://GObject';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class AgentUsagePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        
        const page = new Adw.PreferencesPage();
        window.add(page);
        
        const panelGroup = new Adw.PreferencesGroup({
            title: 'Panel Display',
            description: 'Configure what appears in the GNOME top bar'
        });
        page.add(panelGroup);
        
        const panelProvidersRow = new Adw.ExpanderRow({
            title: 'Providers in Panel',
            subtitle: 'Select which providers to show in the top bar (leave empty to show all)'
        });
        panelGroup.add(panelProvidersRow);
        
        const providers = [
            { id: 'all', label: 'All Providers', desc: 'Show all configured providers' },
            { id: 'codex@local', label: 'Codex (local)', desc: 'Local Codex instance' },
            { id: 'claude@local', label: 'Claude (local)', desc: 'Local Claude instance' },
            { id: 'gemini@local', label: 'Gemini (local)', desc: 'Local Gemini instance' },
            { id: 'antigravity@local', label: 'Antigravity (local)', desc: 'Local Antigravity instance' }
        ];
        
        providers.forEach(provider => {
            const row = new Adw.SwitchRow({
                title: provider.label,
                subtitle: provider.desc
            });
            const currentProviders = settings.get_strv('panel-providers');
            row.set_active(currentProviders.includes(provider.id));
            
            row.connect('notify::active', () => {
                let currentProviders = settings.get_strv('panel-providers');
                
                if (row.get_active()) {
                    if (!currentProviders.includes(provider.id)) {
                        currentProviders.push(provider.id);
                    }
                } else {
                    currentProviders = currentProviders.filter(p => p !== provider.id);
                }
                
                settings.set_strv('panel-providers', currentProviders);
            });
            
            panelProvidersRow.add_row(row);
        });
        
        const refreshGroup = new Adw.PreferencesGroup({
            title: 'Refresh Settings',
            description: 'Control how often data is fetched from CLI'
        });
        page.add(refreshGroup);
        
        const refreshRow = new Adw.SpinRow({
            title: 'Refresh Interval',
            subtitle: 'Seconds between updates (minimum 2)',
            adjustment: new Gtk.Adjustment({
                lower: 2,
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
            description: 'Visual styling preferences'
        });
        page.add(appearanceGroup);
        
        const showProgressBarRow = new Adw.SwitchRow({
            title: 'Show Progress Bars',
            subtitle: 'Display visual progress bars in popup menu',
            active: settings.get_boolean('show-progress-bars')
        });
        
        showProgressBarRow.connect('notify::active', () => {
            settings.set_boolean('show-progress-bars', showProgressBarRow.get_active());
        });
        
        appearanceGroup.add(showProgressBarRow);
        
        const showExtraInfoRow = new Adw.SwitchRow({
            title: 'Show Extra Info',
            subtitle: 'Display additional provider-specific details (credits, model quotas)',
            active: settings.get_boolean('show-extra-info')
        });
        
        showExtraInfoRow.connect('notify::active', () => {
            settings.set_boolean('show-extra-info', showExtraInfoRow.get_active());
        });
        
        appearanceGroup.add(showExtraInfoRow);
    }
}