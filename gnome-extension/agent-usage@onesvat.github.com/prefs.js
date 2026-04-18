import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const POSITIONS = [
    { id: 'left-start', label: 'Left (leftmost)' },
    { id: 'left-end', label: 'Left (rightmost)' },
    { id: 'center-start', label: 'Center (leftmost)' },
    { id: 'center-end', label: 'Center (rightmost)' },
    { id: 'right-start', label: 'Right (leftmost)' },
    { id: 'right-end', label: 'Right (rightmost)' },
];

export default class AgentUsagePrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        window.add(page);

        const group = new Adw.PreferencesGroup({
            title: 'Panel Position',
        });
        page.add(group);

        const current = settings.get_string('position');
        let selectedIndex = POSITIONS.findIndex(p => p.id === current);
        if (selectedIndex < 0) selectedIndex = POSITIONS.findIndex(p => p.id === 'right-start');

        const positionRow = new Adw.ComboRow({
            title: 'Position',
            subtitle: 'Where to display the indicator in the top panel',
            model: new Gtk.StringList({
                strings: POSITIONS.map(p => p.label),
            }),
            selected: selectedIndex,
        });
        group.add(positionRow);

        positionRow.connect('notify::selected', () => {
            const id = POSITIONS[positionRow.selected]?.id;
            if (id && id !== settings.get_string('position')) {
                settings.set_string('position', id);
            }
        });
    }
}
