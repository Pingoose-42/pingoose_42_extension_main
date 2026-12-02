const { Clutter, GLib, Meta, Pango, St } = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const Clock = Me.imports.models.alarmTimer;
const { Editor, DAYS, button, line } = Me.imports.ui.alarmTimerEditor;
const { Reveal } = Me.imports.ui.reveal;

var Panel = class Panel {
    constructor(indicator, clock) {
        this.indicator = indicator;
        this.clock = clock;
        this.kind = 'alarm';
        this.root = new St.BoxLayout({
            vertical: true,
            reactive: true,
            visible: false,
            y_align: Clutter.ActorAlign.START,
            style_class: 'pingoose-chat-panel pingoose-project-panel',
        });
        indicator.addPanel(this.root);

        const header = new St.BoxLayout({ style_class: 'pingoose-chat-header' });
        header.add_child(
            new St.Label({ text: 'Alarm & Timer', x_expand: true, style_class: 'pingoose-heading' })
        );
        const close = button('×', () => this.close(), 'pingoose-dismiss');
        close.accessible_name = 'Close Alarm & Timer';
        close.x_expand = false;
        header.add_child(close);
        this.root.add_child(header);
        this.root.add_child(new St.Widget({ style_class: 'pingoose-project-divider' }));

        const tabs = line();
        this.tabs = ['alarm', 'timer'].map((kind) => {
            const tab = button(kind === 'alarm' ? 'Alarm' : 'Timer', () => this.switchTab(kind));
            tabs.add_child(tab);
            return tab;
        });
        this.root.add_child(tabs);
        this.timerView = new Me.imports.ui.timer.View(clock, () => this.tick(Date.now()));
        this.root.add_child(this.timerView.root);
        this.alarmContent = new St.BoxLayout({
            vertical: true,
            style_class: 'pingoose-clock-editor',
        });
        this.root.add_child(this.alarmContent);

        const scroll = (this.scroll = new St.ScrollView({
            style_class: 'pingoose-project-notes-scroll',
        }));
        scroll.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);
        this.list = new St.BoxLayout({ vertical: true, style_class: 'pingoose-project-note-list' });
        scroll.add_actor(this.list);
        this.alarmContent.add_child(scroll);

        this.confirmation = new St.BoxLayout({
            vertical: true,
            style_class: 'pingoose-project-note',
        });
        this.confirmationReveal = new Reveal(this.confirmation);
        this.alarmContent.add_child(this.confirmationReveal);

        this.add = button('Add Alarm', () => this.openEditor());
        this.alarmContent.add_child(this.add);
        this.editor = new Editor(
            (values, id) => {
                this.clock.save(values, id);
                this.status.hide();
                this.closeEditor();
                this.render();
            },
            () => this.closeEditor()
        );
        this.editorReveal = new Reveal(this.editor.root);
        this.alarmContent.add_child(this.editorReveal);
        this.status = new St.Label({ visible: false, style_class: 'pingoose-slot-error' });
        this.status.clutter_text.line_wrap = true;
        this.alarmContent.add_child(this.status);
        this.trigger = indicator.logtimeTitle;
        this.triggerSignal = this.trigger.connect('clicked', () => this.toggle());
        this.syncTabs();
    }

    toggle() {
        if (this.expanded) {
            this.close();
            return;
        }
        this.expanded = true;
        this.status.hide();
        this.indicator.bringPanelNearMain(this.root);
        if (this.kind === 'alarm') this.render();
        this.sync();
    }

    close() {
        this.expanded = false;
        this.closeEditor();
        this.confirmationReveal.setExpanded(false);
        this.sync();
    }

    sync() {
        const visible = !!this.expanded && !this.indicator.loginOnly;
        if (visible === this.visible) return;
        this.visible = visible;
        this.indicator.setPanelVisible(this.root, visible);
        if (visible) this.trigger.add_style_class_name('pingoose-toggle-active');
        else this.trigger.remove_style_class_name('pingoose-toggle-active');
        this.indicator.syncPanelLayout?.();
    }

    switchTab(kind) {
        if (this.kind === kind) return;
        this.kind = kind;
        this.closeEditor();
        this.confirmationReveal.setExpanded(false);
        this.syncTabs();
        this.tick(Date.now());
    }

    syncTabs() {
        this.tabs.forEach((tab, index) => {
            const selected = this.kind === (index === 0 ? 'alarm' : 'timer');
            tab.set_style_class_name(
                'pingoose-visit-intra' + (selected ? ' pingoose-toggle-active' : '')
            );
        });
        this.alarmContent.visible = this.kind === 'alarm';
        this.timerView.root.visible = this.kind === 'timer';
    }

    openEditor(row) {
        this.confirmationReveal.setExpanded(false);
        this.editor.open(row);
        this.editorReveal.setExpanded(true);
        this.add.hide();
    }

    closeEditor() {
        this.editorReveal.setExpanded(false);
        this.add.show();
    }

    perform(id, action) {
        try {
            this.clock.change(id, action);
            this.status.hide();
            this.render();
        } catch (error) {
            this.status.text = error.message;
            this.status.show();
        }
    }

    confirmDelete(row) {
        this.closeEditor();
        this.confirmation.destroy_all_children();
        this.confirmation.add_child(
            new St.Label({ text: 'Delete this alarm?', style_class: 'pingoose-heading' })
        );
        this.confirmation.add_child(new St.Label({ text: 'This action cannot be undone.' }));
        const actions = line();
        actions.add_child(button('Cancel', () => this.confirmationReveal.setExpanded(false)));
        actions.add_child(
            button('Delete', () => {
                this.confirmationReveal.setExpanded(false);
                this.perform(row.id, 'delete');
            })
        );
        this.confirmation.add_child(actions);
        this.confirmationReveal.setExpanded(true);
    }

    tick(now) {
        const timer = this.clock.timer;
        const seconds = Clock.timerSeconds(timer, now);
        const label = Clock.timerParts(seconds)
            .map((part, index) => (part ? `${part}${['h', 'm', 's'][index]}` : ''))
            .filter(Boolean)
            .join(' ');
        this.indicator.setTimerText(label);
        this.timerView.update(timer, seconds);
        if (this.kind === 'alarm' && this.visible && this.indicator.menu.isOpen) this.render(now);
    }

    render(now = Date.now()) {
        let entries;
        try {
            entries = this.clock
                .list()
                .map((row) => ({
                    row,
                    ...Clock.displayState(row, now),
                    canSkip: Clock.canSkipToday(row, now),
                }))
                .sort(
                    (a, b) => Number(a.past) - Number(b.past) || (a.past ? b.at - a.at : a.at - b.at)
                );
        } catch (error) {
            this.status.text = error.message;
            this.status.show();
            return;
        }
        const key = JSON.stringify(entries);
        if (key === this.renderKey) return;
        this.renderKey = key;
        this.cancelMenuScroll();
        this.list.destroy_all_children();
        for (const entry of entries) this.addCard(entry);
        if (!entries.length)
            this.list.add_child(
                new St.Label({ text: 'No alarms', style_class: 'pingoose-card-time' })
            );
    }

    addCard({ row, past, canSkip }) {
        const card = new St.BoxLayout({ vertical: true, style_class: 'pingoose-project-note' });
        const header = line();
        const title = new St.Label({
            text: Clock.nameOf(row),
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: past ? 'pingoose-heading' : 'pingoose-heading pingoose-clock-upcoming',
        });
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        header.add_child(title);
        const details = line();
        const time = new St.Label({ x_expand: true });
        const extra = new St.Label({ style_class: 'pingoose-card-time' });
        const minute = String(row.minute).padStart(2, '0');
        time.text = `${row.hour % 12 || 12}:${minute} ${row.hour >= 12 ? 'PM' : 'AM'}`;
        if (row.repeat === 'date') extra.text = row.date;
        else if (row.repeat === 'everyday') extra.text = 'Every Day';
        else {
            const weekdays = [1, 2, 3, 4, 5, 6, 0]
                .filter((day) => row.days.includes(day))
                .map((day) => DAYS[day]);
            extra.text = `Every ${weekdays.join(', ')}`;
        }
        extra.clutter_text.line_wrap = true;
        details.add_child(time);
        details.add_child(extra);

        const actions = new St.BoxLayout({ vertical: true, style_class: 'pingoose-clock-actions' });
        const menu = new Reveal(actions);
        const action = (label, run) =>
            actions.add_child(
                button(label, () => {
                    menu.setExpanded(false);
                    run();
                })
            );
        action('Edit Alarm', () => this.openEditor(row));
        if (canSkip) action('Today Off', () => this.perform(row.id, 'skip'));
        action('Delete Alarm', () => this.confirmDelete(row));
        const toggle = button('⋮', () => {
            this.cancelMenuScroll();
            menu.setExpanded(!menu.expanded);
        }, 'pingoose-note-options');
        menu.connect('notify::progress', () => {
            if (menu.expanded && menu.progress === 1) this.revealMenu(card, menu);
        });
        toggle.accessible_name = `Options for ${Clock.nameOf(row)}`;
        toggle.x_expand = false;
        header.add_child(toggle);
        card.add_child(header);
        card.add_child(details);
        if (row.skipDate === Clock.dateKey(new Date()))
            card.add_child(new St.Label({ text: 'Today Off', style_class: 'pingoose-card-time' }));
        card.add_child(menu);
        this.list.add_child(card);
    }

    revealMenu(card, menu) {
        this.cancelMenuScroll();
        let frames = 0;
        this.menuScroll = Meta.later_add(Meta.LaterType.BEFORE_REDRAW, () => {
            // Wait for the reveal's final allocation and the scrollbar bounds.
            if (++frames < 2) return GLib.SOURCE_CONTINUE;
            this.menuScroll = 0;
            if (!menu.expanded || !menu.mapped || card.get_parent() !== this.list)
                return GLib.SOURCE_REMOVE;
            const adjustment = this.scroll.get_vscroll_bar().get_adjustment();
            const bottom = card.get_allocation_box().y2;
            const value = Math.min(
                bottom - adjustment.page_size,
                adjustment.upper - adjustment.page_size
            );
            if (value > adjustment.value) adjustment.value = value;
            return GLib.SOURCE_REMOVE;
        });
    }

    cancelMenuScroll() {
        if (this.menuScroll) Meta.later_remove(this.menuScroll);
        this.menuScroll = 0;
    }

    destroy() {
        if (!this.root) return;
        this.cancelMenuScroll();
        this.trigger.disconnect(this.triggerSignal);
        // The panel host destroys the reveal and its child together.
        this.root = null;
    }
};
