// Clock rules use epoch milliseconds and the desktop's local calendar.
function dateKey(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
    ].join('-');
}

function datedAlarm(key, hour, minute) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
    const [year, month, day] = key.split('-').map(Number);
    const date = new Date(year, month - 1, day, hour, minute);
    return dateKey(date) === key ? date.getTime() : NaN;
}

function occurrence(row, time, direction) {
    if (row.repeat === 'date') return datedAlarm(row.date, row.hour, row.minute);
    const today = new Date(time);
    for (let offset = 0; offset <= 7; offset++) {
        const date = new Date(
            today.getFullYear(),
            today.getMonth(),
            today.getDate() + offset * direction,
            row.hour,
            row.minute
        );
        if (row.repeat === 'weekdays' && !row.days.includes(date.getDay())) continue;
        if (row.skipDate === dateKey(date)) continue;
        if (direction > 0 ? date > time : date <= time) return date.getTime();
    }
    return null;
}

function dueAt(row, now) {
    const at = occurrence(row, now, -1);
    if (row.repeat === 'date' && row.skipDate === row.date) return null;
    return at !== null && at > Math.max(row.created, row.firedAt || 0) && at <= now ? at : null;
}

function displayState(row, now) {
    const today = dateKey(new Date(now));
    const previous = occurrence(row, now, -1);
    if (row.repeat === 'date')
        return { at: previous, past: previous <= now || row.skipDate === today };
    if (
        row.skipDate === today ||
        (previous !== null && dateKey(new Date(previous)) === today)
    )
        return { at: datedAlarm(today, row.hour, row.minute), past: true };
    return { at: occurrence(row, now, 1), past: false };
}

function canSkipToday(row, now) {
    const today = dateKey(new Date(now));
    const next = occurrence(row, now, 1);
    return (
        next > Math.max(now, row.firedAt || 0) &&
        dateKey(new Date(next)) === today &&
        row.skipDate !== today
    );
}

function timerElapsed(timer, now) {
    return timer.elapsed + (timer.startedAt === null ? 0 : Math.max(0, now - timer.startedAt));
}

function timerSeconds(timer, now) {
    if (!timer) return 0;
    const elapsed = timerElapsed(timer, now);
    return timer.duration
        ? Math.max(0, Math.ceil((timer.duration - elapsed) / 1000))
        : Math.floor(elapsed / 1000);
}

function timerParts(seconds) {
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
}

function migrateTimer(rows) {
    const timers = rows.filter((row) => row.kind === 'timer');
    // The single timer retains the nearest running countdown, or one paused countdown.
    const row = timers.sort((a, b) => (a.deadline ?? Infinity) - (b.deadline ?? Infinity))[0];
    if (!row) return null;
    return {
        id: row.id,
        duration: row.duration,
        elapsed: row.deadline === null ? row.duration - row.remaining : 0,
        startedAt: row.deadline === null ? null : row.deadline - row.duration,
    };
}

function nameOf(row) {
    return row.name || `Alarm ${row.number}`;
}

if (typeof module !== 'undefined')
    module.exports = {
        dateKey,
        datedAlarm,
        dueAt,
        displayState,
        canSkipToday,
        timerElapsed,
        timerSeconds,
        timerParts,
        migrateTimer,
        nameOf,
    };
