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
    const cell = new St.BoxLayout({ vertical: true, x_expand: true });
    const box = new St.BoxLayout({ vertical: true, style_class: 'pingoose-slot-stepper' });
    const format = (value) => String(value).padStart(2, '0');
    const entry = field(format(initial), name, 3);
    entry.style_class = 'pingoose-slot-step-value pingoose-clock-number';
    const adjust = (delta) => {
        const text = entry.get_text().trim();
        const base = /^\d+$/.test(text) ? Number(text) : min;
        entry.set_text(format(Math.min(max, Math.max(min, base + delta))));
    };
    const arrow = (symbol, description, delta) => {
        const actor = button(symbol, () => adjust(delta), 'pingoose-slot-step-button');
        actor.accessible_name = `${description} ${name.toLowerCase()}`;
        return actor;
    };
    entry.clutter_text.connect('key-press-event', (_actor, event) => {
        const key = event.get_key_symbol();
        if (key !== Clutter.KEY_Up && key !== Clutter.KEY_Down) return Clutter.EVENT_PROPAGATE;
        adjust(key === Clutter.KEY_Up ? 1 : -1);
        return Clutter.EVENT_STOP;
    });
    box.add_child(arrow('▴', 'Increase', 1));
    box.add_child(entry);
    box.add_child(arrow('▾', 'Decrease', -1));
    cell.add_child(box);
    cell.add_child(new St.Label({ text: name, x_align: Clutter.ActorAlign.CENTER }));
    parent.add_child(cell);
    const read = () => {
        const text = entry.get_text().trim();
        const value = Number(text);
        if (!/^\d+$/.test(text) || value < min || value > max)
            throw Error(`${name} must be between ${min} and ${max}.`);
        return value;
    };
    return { read, reset: () => entry.set_text(format(initial)) };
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
        const hour = numeric(time, 'Hour', initialHour % 12 || 12, 1, 12);
        const minute = numeric(time, 'Minute', current?.minute ?? next.getMinutes(), 0, 59);
        let pm = initialHour >= 12;
        const period = button(pm ? 'PM' : 'AM', () => {
            pm = !pm;
            period.label = pm ? 'PM' : 'AM';
        });
        period.accessible_name = 'Toggle AM or PM';
        period.y_align = Clutter.ActorAlign.CENTER;
        time.add_child(period);

        let repeat = current?.repeat || 'everyday';
        const selected = new Set(current?.days || []);
        const repeatRow = line();
        const days = line();
        days.style_class = 'pingoose-clock-weekdays';
        const date = field(current?.date || Clock.dateKey(next), 'YYYY-MM-DD', 10);
        const modes = new Map();
        const syncRepeat = () => {
            for (const [key, actor] of modes)
                actor.set_style_class_name(
                    'pingoose-visit-intra' + (key === repeat ? ' pingoose-toggle-active' : '')
                );
            days.visible = repeat === 'weekdays';
            date.visible = repeat === 'date';
        };
        for (const [key, label] of [
            ['everyday', 'Every Day'],
            ['weekdays', 'Days'],
            ['date', 'Date'],
        ]) {
            const actor = button(label, () => {
                repeat = key;
                syncRepeat();
            });
            modes.set(key, actor);
            repeatRow.add_child(actor);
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
        this.root.add_child(repeatRow);
        this.root.add_child(days);
        this.root.add_child(date);
        syncRepeat();
        return () => {
            if (repeat === 'weekdays' && !selected.size) throw Error('Choose at least one day.');
            return {
                repeat,
                hour: hour.read() % 12 + (pm ? 12 : 0),
                minute: minute.read(),
                days: [...selected],
                date: date.get_text().trim(),
            };
        };
    }
};
