import { TaskTime } from "../task-time.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";

/** What a picker is opened with and tells back. */
export interface DateTimePickerOptions {
    /** The stored time it opens on, or null for none yet. */
    value: string | null;
    /** The day it shows when there is no value yet, `YYYY-MM-DD`. */
    suggested_day: string;
    /** Takes each new time as the user picks it, null when removed. */
    on_change: (value: string | null) => void;
}

/**
 * A column of a time wheel: values in a strip that scrolls and snaps, the
 * one in the middle band chosen. It settles a moment after the scroll stops.
 */
export class TimeWheel {
    static readonly ITEM_PX = 32;

    static readonly VISIBLE_COUNT = 5;

    static readonly SETTLE_MS = 140;

    readonly element = Dom.element("div", "wheel");
    private readonly list_items: HTMLElement[] = [];
    private index = 0;
    private settled_index = 0;
    private settle_timer: ReturnType<typeof setTimeout> | undefined = undefined;

    /**
     * @param list_labels - the values' labels, top to bottom
     * @param label - what the column picks, for assistive technology
     * @param on_settle - takes the chosen index once the wheel stops on a new one
     */
    constructor(list_labels: string[], label: string, private readonly on_settle: (index: number) => void) {
        this.element.setAttribute("role", "listbox");
        this.element.setAttribute("aria-label", label);
        this.element.tabIndex = 0;
        const pad = Dom.element("div", "wheel-pad");
        this.element.append(pad);
        for (const [index, text] of list_labels.entries()) {
            const item = Dom.element("div", "wheel-item", text);
            item.setAttribute("role", "option");
            item.addEventListener("click", () => this.scroll_to(index, true));
            this.list_items.push(item);
            this.element.append(item);
        }
        this.element.append(Dom.element("div", "wheel-pad"));
        this.element.addEventListener("scroll", () => this.scrolled());
        this.element.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                this.scroll_to(Math.max(0, Math.min(this.list_items.length - 1, this.index + step)), true);
            }
        });
    }

    /**
     * Put the wheel on a value without telling anyone.
     *
     * @param index - the value's index
     */
    place(index: number): void {
        this.index = index;
        this.settled_index = index;
        this.element.scrollTop = index * TimeWheel.ITEM_PX;
        this.mark();
    }

    /** @returns the index of the value in the middle band */
    get chosen_index(): number {
        return this.index;
    }

    private scroll_to(index: number, is_smooth: boolean): void {
        this.element.scrollTo({ top: index * TimeWheel.ITEM_PX, behavior: is_smooth && !Dom.is_reduced_motion() ? "smooth" : "auto" });
    }

    private scrolled(): void {
        const index = Math.max(0, Math.min(this.list_items.length - 1, Math.round(this.element.scrollTop / TimeWheel.ITEM_PX)));
        this.index = index;
        this.mark();
        clearTimeout(this.settle_timer);
        this.settle_timer = setTimeout(() => {
            if (this.index !== this.settled_index) {
                this.settled_index = this.index;
                this.on_settle(this.index);
            }
        }, TimeWheel.SETTLE_MS);
    }

    private mark(): void {
        const center = this.element.scrollTop / TimeWheel.ITEM_PX;
        for (const [index, item] of this.list_items.entries()) {
            const distance = Math.min(Math.abs(index - center), 3);
            item.style.opacity = String(1 - distance * 0.28);
            item.classList.toggle("is-chosen", index === this.index);
            item.setAttribute("aria-selected", String(index === this.index));
        }
    }
}

/**
 * The picker for a start or a due: a month of days, and below it a switch
 * for a time of day that opens hour and minute wheels. With the switch off
 * the time is the whole day. It floats under the field it was opened from,
 * applies each pick at once, and closes on a click elsewhere or Escape.
 */
export class DateTimePicker {
    static readonly MARGIN = 8;

    static readonly GAP = 6;

    static readonly CLOSE_MS = 140;

    static readonly MINUTE_STEP = 5;

    static readonly DEFAULT_HOUR = 9;

    private static current: DateTimePicker | undefined = undefined;

    private readonly panel = Dom.element("div", "picker");
    private readonly month_title = Dom.element("div", "picker-month");
    private readonly grid = Dom.element("div", "picker-grid");
    private readonly time_switch = Dom.element("button", "switch");
    private readonly wheels = Dom.element("div", "picker-wheels");
    private readonly is_twelve_hour = DateTimePicker.uses_twelve_hour();
    private readonly hour_wheel: TimeWheel;
    private readonly minute_wheel: TimeWheel;
    private readonly period_wheel: TimeWheel | undefined;
    private day: string | null;
    private clock: string;
    private shown_month: Date;
    private readonly on_pointer = (event: PointerEvent): void => {
        if (event.target instanceof Node && !this.panel.contains(event.target) && !this.anchor.contains(event.target)) {
            this.close();
        }
    };
    private readonly on_key = (event: KeyboardEvent): void => {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            this.close();
        }
    };

    private constructor(private readonly anchor: HTMLElement, private readonly options: DateTimePickerOptions) {
        this.day = options.value === null ? null : TaskTime.day_of(options.value);
        this.clock = options.value === null ? "" : TaskTime.clock_of(options.value);
        const shown_day = TaskTime.parse(this.day ?? options.suggested_day).date;
        this.shown_month = new Date(shown_day.getFullYear(), shown_day.getMonth(), 1);
        const list_hours = this.is_twelve_hour
            ? Array.from({ length: 12 }, (_, index: number) => String(index === 0 ? 12 : index))
            : Array.from({ length: 24 }, (_, index: number) => String(index).padStart(2, "0"));
        this.hour_wheel = new TimeWheel(list_hours, "Hour", () => this.wheel_settled());
        const list_minutes = Array.from({ length: 60 / DateTimePicker.MINUTE_STEP }, (_, index: number) => String(index * DateTimePicker.MINUTE_STEP).padStart(2, "0"));
        this.minute_wheel = new TimeWheel(list_minutes, "Minute", () => this.wheel_settled());
        this.period_wheel = this.is_twelve_hour ? new TimeWheel(DateTimePicker.period_labels(), "AM or PM", () => this.wheel_settled()) : undefined;
        this.build();
    }

    /**
     * Open a picker under a field, closing any other.
     *
     * @param anchor - the field it opens from
     * @param options - its value and what it tells
     */
    static open(anchor: HTMLElement, options: DateTimePickerOptions): void {
        const was_open_here = DateTimePicker.current?.anchor === anchor;
        DateTimePicker.current?.close();
        if (was_open_here) {
            return;
        }
        const picker = new DateTimePicker(anchor, options);
        DateTimePicker.current = picker;
        picker.show();
    }

    /** @returns whether a picker is open from a field */
    static is_open_from(anchor: HTMLElement): boolean {
        return DateTimePicker.current?.anchor === anchor;
    }

    private static uses_twelve_hour(): boolean {
        return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
    }

    private static period_labels(): string[] {
        const format = (hour: number): string => {
            const part = new Intl.DateTimeFormat(undefined, { hour: "numeric", hour12: true })
                .formatToParts(new Date(2026, 0, 1, hour))
                .find((piece: Intl.DateTimeFormatPart) => piece.type === "dayPeriod");
            return part?.value ?? (hour < 12 ? "AM" : "PM");
        };
        return [format(9), format(15)];
    }

    private build(): void {
        this.panel.setAttribute("role", "dialog");
        this.panel.setAttribute("aria-label", "Date and time");
        const header = Dom.element("div", "picker-header");
        const previous = Dom.icon_button(Icons.CHEVRON_LEFT, "Previous month", "icon-button small");
        previous.addEventListener("click", () => this.step_month(-1));
        const next = Dom.icon_button(Icons.CHEVRON_RIGHT, "Next month", "icon-button small");
        next.addEventListener("click", () => this.step_month(1));
        const today = Dom.element("button", "picker-today", "Today");
        today.type = "button";
        today.addEventListener("click", () => this.pick_day(TaskTime.day_key(new Date())));
        header.append(this.month_title, today, previous, next);

        const weekdays = Dom.element("div", "picker-weekdays");
        const first_weekday = DateTimePicker.first_weekday();
        for (let offset = 0; offset < 7; offset += 1) {
            const date = new Date(2026, 1, 1 + ((first_weekday + offset) % 7));
            weekdays.append(Dom.element("span", "", date.toLocaleDateString(undefined, { weekday: "narrow" })));
        }

        const time_row = Dom.element("div", "picker-time-row");
        const time_label = Dom.element("span", "picker-time-label");
        time_label.append(Dom.icon(Icons.CALENDAR_CLOCK, "picker-time-icon"), Dom.element("span", "", "Time"));
        this.time_switch.type = "button";
        this.time_switch.setAttribute("role", "switch");
        this.time_switch.setAttribute("aria-label", "Set a time of day");
        this.time_switch.append(Dom.element("span", "switch-knob"));
        this.time_switch.addEventListener("click", () => this.toggle_time());
        time_row.append(time_label, this.time_switch);

        const band = Dom.element("div", "wheel-band");
        const columns = Dom.element("div", "wheel-columns");
        columns.append(this.hour_wheel.element, Dom.element("span", "wheel-colon", ":"), this.minute_wheel.element);
        if (this.period_wheel !== undefined) {
            columns.append(this.period_wheel.element);
        }
        this.wheels.append(band, columns);

        const footer = Dom.element("div", "picker-footer");
        const remove = Dom.element("button", "picker-remove", "Remove");
        remove.type = "button";
        remove.addEventListener("click", () => {
            this.options.on_change(null);
            this.close();
        });
        const done = Dom.element("button", "rr-primary picker-done", "Done");
        done.type = "button";
        done.addEventListener("click", () => this.close());
        footer.append(remove, done);
        remove.hidden = this.options.value === null;

        this.panel.append(header, weekdays, this.grid, time_row, this.wheels, footer);
        this.draw_month();
        this.draw_time(false);
    }

    private static first_weekday(): number {
        const locale = new Intl.Locale(navigator.language) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
        const info = locale.getWeekInfo?.() ?? locale.weekInfo;
        return info === undefined ? 0 : info.firstDay % 7;
    }

    private show(): void {
        document.body.append(this.panel);
        this.place();
        this.anchor.setAttribute("aria-expanded", "true");
        requestAnimationFrame(() => this.panel.classList.add("is-open"));
        document.addEventListener("pointerdown", this.on_pointer, true);
        document.addEventListener("keydown", this.on_key, true);
        if (this.clock !== "") {
            this.place_wheels();
        }
    }

    private place(): void {
        const rect = this.anchor.getBoundingClientRect();
        const width = this.panel.offsetWidth;
        const height = this.panel.offsetHeight;
        let top = rect.bottom + DateTimePicker.GAP;
        if (top + height > window.innerHeight - DateTimePicker.MARGIN) {
            top = Math.max(DateTimePicker.MARGIN, Math.min(rect.top - DateTimePicker.GAP - height, window.innerHeight - height - DateTimePicker.MARGIN));
        }
        const left = Math.max(DateTimePicker.MARGIN, Math.min(rect.left, window.innerWidth - width - DateTimePicker.MARGIN));
        this.panel.style.left = `${left}px`;
        this.panel.style.top = `${top}px`;
    }

    private close(): void {
        if (DateTimePicker.current === this) {
            DateTimePicker.current = undefined;
        }
        document.removeEventListener("pointerdown", this.on_pointer, true);
        document.removeEventListener("keydown", this.on_key, true);
        this.anchor.setAttribute("aria-expanded", "false");
        const panel = this.panel;
        panel.classList.remove("is-open");
        panel.style.pointerEvents = "none";
        setTimeout(() => panel.remove(), Dom.is_reduced_motion() ? 0 : DateTimePicker.CLOSE_MS);
    }

    private step_month(step: number): void {
        this.shown_month = new Date(this.shown_month.getFullYear(), this.shown_month.getMonth() + step, 1);
        this.draw_month();
    }

    private draw_month(): void {
        this.month_title.textContent = this.shown_month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
        const first_weekday = DateTimePicker.first_weekday();
        const lead = (this.shown_month.getDay() - first_weekday + 7) % 7;
        const start = TaskTime.add_days(this.shown_month, -lead);
        const today = TaskTime.day_key(new Date());
        const list_days: HTMLElement[] = [];
        for (let index = 0; index < 42; index += 1) {
            const date = TaskTime.add_days(start, index);
            const key = TaskTime.day_key(date);
            const button = Dom.element("button", "picker-day", String(date.getDate()));
            button.type = "button";
            button.classList.toggle("is-outside", date.getMonth() !== this.shown_month.getMonth());
            button.classList.toggle("is-today", key === today);
            button.setAttribute("aria-pressed", String(key === this.day));
            button.setAttribute("aria-label", date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }));
            button.addEventListener("click", () => this.pick_day(key));
            list_days.push(button);
        }
        this.grid.replaceChildren(...list_days);
    }

    private pick_day(key: string): void {
        this.day = key;
        const date = TaskTime.parse(key).date;
        if (date.getMonth() !== this.shown_month.getMonth() || date.getFullYear() !== this.shown_month.getFullYear()) {
            this.shown_month = new Date(date.getFullYear(), date.getMonth(), 1);
        }
        this.draw_month();
        this.commit();
    }

    private toggle_time(): void {
        if (this.clock === "") {
            const now = new Date();
            const is_today = (this.day ?? this.options.suggested_day) === TaskTime.day_key(now);
            const hour = is_today ? Math.min(now.getHours() + 1, 23) : DateTimePicker.DEFAULT_HOUR;
            this.clock = `${String(hour).padStart(2, "0")}:00`;
        } else {
            this.clock = "";
        }
        this.draw_time(true);
        if (this.clock !== "") {
            this.place_wheels();
        }
        this.commit();
    }

    private draw_time(is_animated: boolean): void {
        const is_on = this.clock !== "";
        this.time_switch.setAttribute("aria-checked", String(is_on));
        this.wheels.classList.toggle("is-open", is_on);
        this.wheels.inert = !is_on;
        if (!is_animated) {
            this.wheels.classList.add("no-motion");
            requestAnimationFrame(() => this.wheels.classList.remove("no-motion"));
        }
        requestAnimationFrame(() => this.place());
    }

    private place_wheels(): void {
        const [hour_text, minute_text] = this.clock.split(":");
        const hour = Number(hour_text ?? "0");
        const minute = Math.round(Number(minute_text ?? "0") / DateTimePicker.MINUTE_STEP) % (60 / DateTimePicker.MINUTE_STEP);
        if (this.is_twelve_hour) {
            this.hour_wheel.place(hour % 12);
            this.period_wheel?.place(hour < 12 ? 0 : 1);
        } else {
            this.hour_wheel.place(hour);
        }
        this.minute_wheel.place(minute);
    }

    private wheel_settled(): void {
        if (this.clock === "") {
            return;
        }
        const hour_index = this.hour_wheel.chosen_index;
        const minute_index = this.minute_wheel.chosen_index;
        const hour = this.period_wheel === undefined
            ? hour_index
            : (hour_index % 12) + (this.period_wheel.chosen_index === 1 ? 12 : 0);
        const clock = `${String(hour).padStart(2, "0")}:${String(minute_index * DateTimePicker.MINUTE_STEP).padStart(2, "0")}`;
        if (clock !== this.clock) {
            this.clock = clock;
            this.commit();
        }
    }

    private commit(): void {
        const day = this.day ?? this.options.suggested_day;
        this.day = day;
        this.draw_month();
        this.options.on_change(TaskTime.compose(day, this.clock));
        this.panel.querySelector<HTMLElement>(".picker-remove")?.removeAttribute("hidden");
    }
}
