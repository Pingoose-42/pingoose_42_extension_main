const { Gio, GLib } = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const Clock = Me.imports.models.alarmTimer;
const ByteArray = imports.byteArray;

function stateFile() {
    return Gio.File.new_for_path(
        GLib.build_filenamev([GLib.get_user_state_dir(), 'pingoose', 'alarm-timer.json'])
    );
}

var Controller = class Controller {
    constructor(notify) {
        this.notify = notify;
        this.file = stateFile();
        this.reload();
    }

    reload() {
        this.rows = [];
        this.timer = null;
        this.etag = null;
        this.error = null;
        try {
            const info = this.file.query_info(
                'standard::type,standard::size',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                null
            );
            if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > 100000)
                throw Error('Invalid clock state file');
            const [, bytes, etag] = this.file.load_contents(null);
            const data = JSON.parse(ByteArray.toString(bytes));
            if (data.version !== 1 || !Array.isArray(data.rows) || data.rows.length > 100)
                throw Error('Invalid clock state');
            this.rows = data.rows.filter((row) => row.kind === 'alarm');
            this.timer = data.timer === undefined ? Clock.migrateTimer(data.rows) : data.timer;
            this.etag = etag;
        } catch (error) {
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                this.error = 'Unable to read saved alarms and timers.';
        }
    }

    list() {
        if (this.error) throw Error(this.error);
        return this.rows;
    }

    write(rows, timer = this.timer) {
        if (GLib.mkdir_with_parents(this.file.get_parent().get_path(), 0o700) !== 0)
            throw Error('Unable to create alarm and timer storage.');
        const [, etag] = this.file.replace_contents(
            ByteArray.fromString(JSON.stringify({ version: 1, rows, timer })),
            this.etag,
            false,
            Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
            null
        );
        this.etag = etag;
        this.rows = rows;
        this.timer = timer;
    }

    save(values, id) {
        const rows = this.list();
        const current = id && rows.find((row) => row.id === id);
        if (id && !current) throw Error('This item was deleted.');
        if (!current && rows.length >= 100) throw Error('Maximum 100 alarms.');
        const now = Date.now();
        if (
            values.repeat === 'date' &&
            !(Clock.datedAlarm(values.date, values.hour, values.minute) > now)
        )
            throw Error('Enter a valid future date and time.');
        const number = current
            ? current.number
            : Math.max(0, ...rows.map((row) => row.number)) + 1;
        const updated = {
            ...values,
            id: current?.id || GLib.uuid_string_random(),
            kind: 'alarm',
            number,
            created: now,
            firedAt: null,
            skipDate: null,
        };
        this.write([...rows.filter((row) => row.id !== updated.id), updated]);
    }

    change(id, action) {
        const rows = [...this.list()];
        const index = rows.findIndex((row) => row.id === id);
        if (index === -1) return;
        const row = (rows[index] = { ...rows[index] });
        const now = Date.now();
        if (action === 'delete') rows.splice(index, 1);
        else if (action === 'skip' && Clock.canSkipToday(row, now))
            row.skipDate = Clock.dateKey(new Date(now));
        else return;
        this.write(rows);
    }

    toggleTimer(duration, now = Date.now()) {
        const rows = this.list();
        const timer = this.timer;
        if (!timer) {
            this.write(rows, { id: GLib.uuid_string_random(), duration, elapsed: 0, startedAt: now });
        } else if (timer.startedAt === null) {
            this.write(rows, { ...timer, startedAt: now });
        } else if (timer.duration && Clock.timerElapsed(timer, now) >= timer.duration) {
            this.tick(now);
        } else {
            this.write(rows, { ...timer, elapsed: Clock.timerElapsed(timer, now), startedAt: null });
        }
    }

    resetTimer() {
        if (this.timer) this.write(this.list(), null);
    }

    tick(now) {
        if (this.error || (!this.rows.length && !this.timer)) return;
        try {
            const keep = [];
            const due = [];
            for (const row of this.rows) {
                const at = Clock.dueAt(row, now);
                const recurring = row.repeat !== 'date';
                const skipped =
                    row.repeat === 'date' &&
                    row.skipDate === row.date &&
                    Clock.datedAlarm(row.date, row.hour, row.minute) <= now;
                if (at !== null) due.push({ row, at });
                if (!skipped && (at === null || recurring))
                    keep.push(at === null ? row : { ...row, firedAt: at });
            }
            const timer = this.timer;
            const finished =
                timer?.duration > 0 &&
                timer.startedAt !== null &&
                Clock.timerElapsed(timer, now) >= timer.duration;
            if (!finished && !due.length && keep.length === this.rows.length) return;
            this.write(keep, finished ? null : timer);
            for (const { row, at } of due) {
                this.notify({
                    type: 'notification',
                    category: 'clock',
                    id: `clock:${row.id}:${at}`,
                    title: `Alarm: ${Clock.nameOf(row)}`,
                    body: 'Alarm time reached.',
                });
            }
            if (finished) {
                this.notify({
                    type: 'notification',
                    category: 'clock',
                    id: `clock:timer:${timer.id}`,
                    title: 'Timer',
                    body: 'Countdown finished.',
                });
            }
        } catch (error) {
            logError(error, 'Unable to process Pingoose alarms and timers');
        }
    }
};
