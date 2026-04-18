import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class AgentUsagePrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        window.add(page);

        const group = new Adw.PreferencesGroup({
            title: 'Panel Position',
        });
        page.add(group);

        const positionRow = new Adw.ComboRow({
            title: 'Position',
            subtitle: 'Where to display the indicator in the panel',
            model: new Gtk.StringList({
                strings: ['Left', 'Center', 'Right'],
            }),
            selected: this._positionToIndex(settings.get_string('position')),
        });
        group.add(positionRow);

        positionRow.connect('notify::selected', () => {
            const index = positionRow.selected;
            settings.set_string('position', this._indexToPosition(index));
        });
    }

    _positionToIndex(position) {
        switch (position) {
            case 'left': return 0;
            case 'center': return 1;
            case 'right': return 2;
            default: return 2;
        }
    }

    _indexToPosition(index) {
        switch (index) {
            case 0: return 'left';
            case 1: return 'center';
            case 2: return 'right';
            default: return 'right';
        }
    }
}