const { Clutter, Pango, St } = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const Clock = Me.imports.models.alarmTimer;
var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function button(label, action, style = 'pingoose-visit-intra') {
    const actor = new St.Button({ label, can_focus: true, x_expand: true, style_class: style });
    actor.connect('clicked', action);
    return actor;
}

function line() {
    return new St.BoxLayout({ style_class: 'pingoose-chat-input-row' });
}

function colon() {
    const separator = new St.BoxLayout({
        vertical: true,
        y_align: Clutter.ActorAlign.CENTER,
        style_class: 'pingoose-clock-colon',
    });
    for (let index = 0; index < 2; index++)
        separator.add_child(new St.Widget({ style_class: 'pingoose-clock-dot' }));
    return separator;
}

function field(text, hint, maxLength) {
    const entry = new St.Entry({
        text,
        hint_text: hint,
        accessible_name: hint,
        can_focus: true,
        x_expand: true,
        style_class: 'pingoose-chat-entry pingoose-clock-field',
    });
    const textActor = entry.clutter_text;
    textActor.set_max_length(maxLength);
    // Clutter's single-line layout scrolls from the left and ignores line alignment.
    textActor.set_single_line_mode(false);
    textActor.set_line_wrap(true);
    textActor.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
    textActor.set_line_alignment(Pango.Alignment.CENTER);
    textActor.set_editable(true);
    textActor.set_activatable(false);
    textActor.reactive = true;
    textActor.connect('button-press-event', (_actor, event) => {
        if (event.get_button() === 1) textActor.grab_key_focus();
        return Clutter.EVENT_PROPAGATE;
    });
    entry.connect('button-press-event', (_actor, event) => {
        if (!entry.reactive || event.get_button() !== 1 || event.get_source() === textActor)
            return Clutter.EVENT_PROPAGATE;
        textActor.grab_key_focus();
        return Clutter.EVENT_STOP;
    });
    textActor.connect('key-press-event', (_actor, event) =>
        [Clutter.KEY_Return, Clutter.KEY_KP_Enter].includes(event.get_key_symbol())
            ? Clutter.EVENT_STOP
            : Clutter.EVENT_PROPAGATE
    );
    textActor.connect('text-changed', () => {
        const value = entry.get_text();
        if (/[\r\n]/.test(value)) entry.set_text(value.replace(/[\r\n]+/g, ' '));
    });
    const hintActor = entry.get_hint_actor();
    if (hintActor) {
        hintActor.x_align = Clutter.ActorAlign.CENTER;
        hintActor.add_style_class_name('pingoose-clock-hint');
    }
    return entry;
}

function numeric(parent, name, initial, min, max) {
    const box = new St.BoxLayout({
        y_align: Clutter.ActorAlign.CENTER,
        style_class: 'pingoose-clock-stepper',
    });
    const format = (value) => String(value).padStart(2, '0');
    const entry = field(format(initial), name, 3);
    entry.style_class = 'pingoose-clock-number';
    entry.x_expand = false;
    entry.y_align = Clutter.ActorAlign.CENTER;
    const adjust = (delta) => {
        const text = entry.get_text().trim();
        const base = /^\d+$/.test(text) ? Number(text) : min;
        entry.set_text(format(Math.min(max, Math.max(min, base + delta))));
    };
    const arrow = (symbol, description, delta) => {
        const actor = button(symbol, () => adjust(delta), 'pingoose-clock-arrow');
        actor.accessible_name = `${description} ${name.toLowerCase()}`;
        return actor;
    };
    entry.clutter_text.connect('key-press-event', (_actor, event) => {
        const key = event.get_key_symbol();
        if (key !== Clutter.KEY_Up && key !== Clutter.KEY_Down) return Clutter.EVENT_PROPAGATE;
        adjust(key === Clutter.KEY_Up ? 1 : -1);
        return Clutter.EVENT_STOP;
    });
    const up = arrow('▴', 'Increase', 1);
    const down = arrow('▾', 'Decrease', -1);
    const arrows = new St.BoxLayout({ vertical: true, y_align: Clutter.ActorAlign.CENTER });
    arrows.add_child(up);
    arrows.add_child(down);
    box.add_child(entry);
    box.add_child(arrows);
    parent.add_child(box);
    const read = () => {
        const text = entry.get_text().trim();
        const value = Number(text);
        if (!/^\d+$/.test(text) || value < min || value > max)
            throw Error(`${name} must be between ${min} and ${max}.`);
        return value;
    };
    const setEditable = (editable) => {
        entry.can_focus = entry.reactive = editable;
        entry.clutter_text.reactive = editable;
        entry.clutter_text.set_editable(editable);
        entry.clutter_text.set_max_length(editable ? 3 : 0);
        for (const actor of [up, down]) {
            actor.can_focus = actor.reactive = editable;
            actor.opacity = editable ? 255 : 0;
        }
    };
    return {
        read,
        setEditable,
        showValue: (value) => entry.set_text(format(value)),
        reset: () => entry.set_text(format(initial)),
    };
}

var Editor = class Editor {
    constructor(onSave, onCancel) {
        this.onSave = onSave;
        this.onCancel = onCancel;
        this.root = new St.BoxLayout({ vertical: true, style_class: 'pingoose-clock-editor' });
    }

    open(current) {
        this.root.destroy_all_children();
        const name = field(current?.name || '', 'Alarm name (optional)', 80);
        name.add_style_class_name('pingoose-alarm-name');
        const nameText = name.clutter_text;
        nameText.set_line_alignment(Pango.Alignment.LEFT);
        const hint = name.get_hint_actor();
        if (hint) {
            hint.x_align = Clutter.ActorAlign.START;
            nameText.connect('key-focus-in', () => (hint.opacity = 0));
            nameText.connect('key-focus-out', () => (hint.opacity = 255));
        }
        this.root.add_child(name);
        const time = line();
        this.root.add_child(time);
        const getValues = this.alarm(time, current);
        const status = new St.Label({ style_class: 'pingoose-slot-error', visible: false });
        status.clutter_text.line_wrap = true;
        this.root.add_child(status);
        const actions = line();
        actions.add_child(button('Cancel', this.onCancel));
        actions.add_child(
            button(current ? 'Save' : 'Add', () => {
                try {
                    this.onSave({ name: name.get_text().trim(), ...getValues() }, current?.id);
                } catch (error) {
                    status.text = error.message;
                    status.show();
                }
            })
        );
        this.root.add_child(actions);
    }

    alarm(time, current) {
        const next = new Date(Date.now() + 60000);
        const initialHour = current?.hour ?? next.getHours();
        const digits = line();
        digits.add_style_class_name('pingoose-alarm-digits');
        digits.x_expand = true;
        digits.x_align = digits.y_align = Clutter.ActorAlign.CENTER;
        time.add_child(digits);
        const hour = numeric(digits, 'Hour', initialHour % 12 || 12, 1, 12);
        digits.add_child(colon());
        const minute = numeric(digits, 'Minute', current?.minute ?? next.getMinutes(), 0, 59);
        const controls = new St.BoxLayout({
            vertical: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'pingoose-alarm-controls',
        });
        time.add_child(controls);
        let pm = initialHour >= 12;
        const period = button(pm ? 'PM' : 'AM', () => {
            pm = !pm;
            period.label = pm ? 'PM' : 'AM';
        });
        period.accessible_name = 'Toggle AM or PM';
        controls.add_child(period);

        let repeat = current && current.repeat !== 'date' ? 'weekdays' : 'date';
        const selected = new Set(
            current?.repeat === 'everyday' ? DAYS.keys() : current?.days || []
        );
        const schedule = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            style_class: 'pingoose-clock-schedule',
        });
        const days = line();
        days.x_expand = days.y_expand = true;
        days.style_class = 'pingoose-clock-weekdays';
        const date = field(current?.date || Clock.dateKey(next), 'YYYY-MM-DD', 10);
        date.y_expand = true;
        schedule.add_child(date);
        schedule.add_child(days);
        const modes = new Map();
        const syncRepeat = () => {
            for (const [key, actor] of modes)
                actor.set_style_class_name(
                    'pingoose-visit-intra' + (key === repeat ? ' pingoose-toggle-active' : '')
                );
            date.visible = repeat === 'date';
            days.visible = repeat === 'weekdays';
        };
        for (const [key, label] of [
            ['date', 'Date'],
            ['weekdays', 'Days'],
        ]) {
            const actor = button(label, () => {
                repeat = key;
                syncRepeat();
            });
            modes.set(key, actor);
            controls.add_child(actor);
        }
        for (const index of [1, 2, 3, 4, 5, 6, 0]) {
            const day = button(DAYS[index], () => {
                if (selected.has(index)) selected.delete(index);
                else selected.add(index);
                day.set_style_class_name(dayStyle());
            });
            const dayStyle = () =>
                'pingoose-visit-intra pingoose-clock-day' +
                (selected.has(index) ? ' pingoose-toggle-active' : '');
            day.set_style_class_name(dayStyle());
            days.add_child(day);
        }
        this.root.add_child(schedule);
        syncRepeat();
        return () => {
            if (repeat === 'weekdays' && !selected.size) throw Error('Choose at least one day.');
            return {
                repeat: repeat === 'weekdays' && selected.size === DAYS.length ? 'everyday' : repeat,
                hour: hour.read() % 12 + (pm ? 12 : 0),
                minute: minute.read(),
                days: [...selected],
                date: date.get_text().trim(),
            };
        };
    }
};
