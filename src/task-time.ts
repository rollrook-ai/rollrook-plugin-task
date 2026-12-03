import { TaskError } from "./task-error.js";

/** A task's start or due, read from its ISO 8601 text. */
export interface TaskMoment {
    /** The moment; local midnight for a date alone. */
    date: Date;
    /** Whether the text names a whole day, without a time. */
    is_all_day: boolean;
}

/**
 * Times of tasks: a date alone (`2026-12-05`), a whole day, or a date and a
 * time kept with the Mac's offset (`2026-12-05T14:30:00+08:00`). Text from
 * the assistant or the calendar is normalized to these two forms, a time
 * without an offset read in the Mac's time zone.
 */
export class TaskTime {
    static readonly DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

    static readonly LOCAL_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

    static readonly ZONED_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;

    static readonly DAY_MS = 86_400_000;

    static readonly MINUTE_MS = 60_000;

    /**
     * Read a task's time.
     *
     * @param text - a stored time: a date, or a date and time with an offset
     * @returns the moment and whether it is a whole day
     * @throws TaskError when the text is not ISO 8601
     */
    static parse(text: string): TaskMoment {
        const date_match = TaskTime.DATE_PATTERN.exec(text);
        if (date_match !== null) {
            const date = new Date(Number(date_match[1]), Number(date_match[2]) - 1, Number(date_match[3]));
            if (TaskTime.day_key(date) !== text) {
                throw new TaskError(`${text} is not a date`);
            }
            return { date, is_all_day: true };
        }
        const local_match = TaskTime.LOCAL_TIME_PATTERN.exec(text);
        if (local_match !== null) {
            const date = new Date(
                Number(local_match[1]),
                Number(local_match[2]) - 1,
                Number(local_match[3]),
                Number(local_match[4]),
                Number(local_match[5]),
                Number(local_match[6] ?? "0"),
            );
            return { date, is_all_day: false };
        }
        if (TaskTime.ZONED_TIME_PATTERN.test(text)) {
            const date = new Date(text);
            if (!Number.isNaN(date.getTime())) {
                return { date, is_all_day: false };
            }
        }
        throw new TaskError(`${text} is not an ISO 8601 date or time, such as 2026-12-05 or 2026-12-05T14:30`);
    }

    /**
     * Normalize a time from the assistant, the calendar or a view.
     *
     * @param text - ISO 8601: a date, a local date and time, or one with an offset
     * @returns the date alone, or the date and time in the Mac's zone with its offset
     * @throws TaskError when the text is not ISO 8601
     */
    static normalize(text: string): string {
        const moment = TaskTime.parse(text.trim());
        return moment.is_all_day ? TaskTime.day_key(moment.date) : TaskTime.local_text(moment.date);
    }

    /**
     * @param date - a moment
     * @returns its local day, `YYYY-MM-DD`
     */
    static day_key(date: Date): string {
        const year = String(date.getFullYear()).padStart(4, "0");
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }

    /**
     * @param date - a moment
     * @returns it in the Mac's zone with the offset, `YYYY-MM-DDTHH:mm:ss+08:00`
     */
    static local_text(date: Date): string {
        const offset_minutes = -date.getTimezoneOffset();
        const sign = offset_minutes >= 0 ? "+" : "-";
        const offset_hours = String(Math.floor(Math.abs(offset_minutes) / 60)).padStart(2, "0");
        const offset_rest = String(Math.abs(offset_minutes) % 60).padStart(2, "0");
        return `${TaskTime.day_key(date)}T${TaskTime.clock_text(date)}:${String(date.getSeconds()).padStart(2, "0")}${sign}${offset_hours}:${offset_rest}`;
    }

    /**
     * @param date - a moment
     * @returns its local time, `HH:mm`
     */
    static clock_text(date: Date): string {
        return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    }

    /**
     * Join a date and an optional time, as a view's date and time fields give them.
     *
     * @param day - `YYYY-MM-DD`
     * @param clock - `HH:mm`, or empty for the whole day
     * @returns the stored time
     */
    static compose(day: string, clock: string): string {
        return clock === "" ? TaskTime.normalize(day) : TaskTime.normalize(`${day}T${clock}`);
    }

    /**
     * @param text - a stored time
     * @returns its local day, `YYYY-MM-DD`
     */
    static day_of(text: string): string {
        return TaskTime.day_key(TaskTime.parse(text).date);
    }

    /**
     * @param text - a stored time
     * @returns its local time `HH:mm`, or empty for a whole day
     */
    static clock_of(text: string): string {
        const moment = TaskTime.parse(text);
        return moment.is_all_day ? "" : TaskTime.clock_text(moment.date);
    }

    /**
     * @param date - a moment
     * @param day_count - days to add, negative to go back
     * @returns the same local time that many days later
     */
    static add_days(date: Date, day_count: number): Date {
        const result = new Date(date);
        result.setDate(result.getDate() + day_count);
        return result;
    }

    /**
     * Whether a due time has passed: a whole day once it has ended, a time once it is reached.
     *
     * @param due - a stored due
     * @param now - the current moment
     * @returns true when overdue
     */
    static is_past(due: string, now: Date): boolean {
        const moment = TaskTime.parse(due);
        return moment.is_all_day ? TaskTime.day_key(moment.date) < TaskTime.day_key(now) : moment.date.getTime() < now.getTime();
    }

    /**
     * The order of two stored times, a whole day before the times within it.
     *
     * @param first - a stored time
     * @param second - another
     * @returns negative, zero or positive
     */
    static compare(first: string, second: string): number {
        const first_moment = TaskTime.parse(first);
        const second_moment = TaskTime.parse(second);
        const difference = first_moment.date.getTime() - second_moment.date.getTime();
        if (difference !== 0) {
            return difference;
        }
        return Number(!first_moment.is_all_day) - Number(!second_moment.is_all_day);
    }

    /**
     * A short label of a time for a task's row, in the Mac's language.
     *
     * @param text - a stored time
     * @param now - the current moment
     * @returns e.g. `Today`, `Tomorrow 14:30`, `Fri`, `Dec 12`, `Jan 3, 2028`
     */
    static label(text: string, now: Date): string {
        const moment = TaskTime.parse(text);
        const day = TaskTime.day_label(moment.date, now);
        return moment.is_all_day ? day : `${day} ${TaskTime.clock_label(moment.date)}`;
    }

    /**
     * A span from a start to a due, naming their day once when they share it.
     *
     * @param start - the start, as ISO 8601
     * @param due - the due, as ISO 8601
     * @param now - the current moment
     * @returns e.g. `Tomorrow 10:00 AM – 11:30 AM`, `Dec 1 – Today`
     */
    static range_label(start: string, due: string, now: Date): string {
        const start_moment = TaskTime.parse(start);
        const due_moment = TaskTime.parse(due);
        if (!due_moment.is_all_day && TaskTime.day_key(start_moment.date) === TaskTime.day_key(due_moment.date)) {
            const day = TaskTime.day_label(start_moment.date, now);
            return start_moment.is_all_day
                ? `${day} – ${TaskTime.clock_label(due_moment.date)}`
                : `${day} ${TaskTime.clock_label(start_moment.date)} – ${TaskTime.clock_label(due_moment.date)}`;
        }
        if (start_moment.is_all_day && due_moment.is_all_day && start === due) {
            return TaskTime.label(due, now);
        }
        return `${TaskTime.label(start, now)} – ${TaskTime.label(due, now)}`;
    }

    /**
     * The day of a start or due in the task's panel.
     *
     * @param text - a stored time
     * @param now - the current moment
     * @returns e.g. `Today`, `Tomorrow`, `Fri, Dec 5`, `Mon, Jan 4, 2027`
     */
    static field_label(text: string, now: Date): string {
        const date = TaskTime.parse(text).date;
        const label = TaskTime.day_label(date, now);
        if (label === "Today" || label === "Tomorrow" || label === "Yesterday") {
            return label;
        }
        return date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear()
            ? { weekday: "short", month: "short", day: "numeric" }
            : { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    }

    /**
     * @param date - a moment
     * @param now - the current moment
     * @returns `Today`, `Tomorrow`, `Yesterday`, a weekday within the coming week, or the date
     */
    static day_label(date: Date, now: Date): string {
        const day_offset = Math.round(
            (new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
                - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / TaskTime.DAY_MS,
        );
        if (day_offset === 0) {
            return "Today";
        }
        if (day_offset === 1) {
            return "Tomorrow";
        }
        if (day_offset === -1) {
            return "Yesterday";
        }
        if (day_offset > 1 && day_offset < 7) {
            return date.toLocaleDateString(undefined, { weekday: "short" });
        }
        if (date.getFullYear() === now.getFullYear()) {
            return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        }
        return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    }

    /**
     * @param date - a moment
     * @returns its time of day in the Mac's format
     */
    static clock_label(date: Date): string {
        return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    }

    /**
     * A heading for a day in the upcoming list.
     *
     * @param day - `YYYY-MM-DD`
     * @param now - the current moment
     * @returns e.g. `Tomorrow`, `Friday, Dec 5`
     */
    static day_heading(day: string, now: Date): string {
        const date = TaskTime.parse(day).date;
        const label = TaskTime.day_label(date, now);
        if (label === "Today" || label === "Tomorrow" || label === "Yesterday") {
            return label;
        }
        const is_this_year = date.getFullYear() === now.getFullYear();
        return date.toLocaleDateString(undefined, is_this_year
            ? { weekday: "long", month: "short", day: "numeric" }
            : { weekday: "long", month: "short", day: "numeric", year: "numeric" });
    }
}
