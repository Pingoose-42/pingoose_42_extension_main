const { Clutter, St } = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const Clock = Me.imports.models.alarmTimer;
const { button, colon, line, numeric } = Me.imports.ui.alarmTimerEditor;

var View = class View {
    constructor(clock, onChange) {
        this.clock = clock;
        this.onChange = onChange;
        this.root = new St.BoxLayout({ vertical: true, style_class: 'pingoose-clock-editor' });
        const row = line();
        row.y_align = Clutter.ActorAlign.CENTER;
        this.root.add_child(row);

        const fields = line();
        fields.x_expand = true;
        fields.x_align = fields.y_align = Clutter.ActorAlign.CENTER;
        this.inputs = ['Hours', 'Minutes', 'Seconds'].map((unit, index) => {
            if (index) fields.add_child(colon());
            return numeric(fields, unit, 0, 0, index ? 59 : 999);
        });
        row.add_child(fields);

        const actions = new St.BoxLayout({
            vertical: true,
            style_class: 'pingoose-clock-actions pingoose-timer-controls',
        });
        this.start = button('Start', () =>
            this.perform(() => {
                const duration = this.clock.timer ? 0 : this.duration();
                this.clock.toggleTimer(duration);
            })
        );
        actions.add_child(this.start);
        actions.add_child(
            button('Reset', () =>
                this.perform(() => {
                    this.clock.resetTimer();
                    this.clearInputs();
                })
            )
        );
        row.add_child(actions);
        this.status = new St.Label({ visible: false, style_class: 'pingoose-slot-error' });
        this.status.clutter_text.line_wrap = true;
        this.root.add_child(this.status);
    }

    duration() {
        const [hour, minute, second] = this.inputs.map((input) => input.read());
        return (hour * 3600 + minute * 60 + second) * 1000;
    }

    clearInputs() {
        for (const input of this.inputs) input.reset();
    }

    perform(action) {
        try {
            action();
            this.status.hide();
            this.onChange();
        } catch (error) {
            this.status.text = error.message;
            this.status.show();
        }
    }

    update(timer, seconds) {
        const active = !!timer;
        if (active !== this.active) {
            for (const input of this.inputs) input.setEditable(!active);
            if (!active && this.active) this.clearInputs();
            this.active = active;
        }
        this.start.label = !timer ? 'Start' : timer.startedAt === null ? 'Resume' : 'Pause';
        if (timer) {
            const parts = Clock.timerParts(seconds);
            this.inputs.forEach((input, index) => input.showValue(parts[index]));
        }
    }
};
