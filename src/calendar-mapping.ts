import type { CalendarItem, CalendarMove } from "@rollrook/sdk";
import type { Task, TaskChanges, TaskDocument } from "./task-model.js";
import { TaskModel } from "./task-model.js";
import { TaskTime } from "./task-time.js";

/**
 * Tasks on RollRook's calendar. A task from a start to a due on another day,
 * or over whole days, is one bar in the all-day row across every day it
 * covers; within one day it is a block on the hours. A due alone is a
 * deadline marker; a start alone a block of an hour, or of the day. The
 * calendar counts an end as exclusive, so a bar ends the day after its due.
 * Done tasks are drawn as done, or left out when the user hides them.
 */
export class CalendarMapping {
    /** The most items RollRook takes from one plugin. */
    static readonly ITEM_LIMIT = 2000;

    /** How long a task with a start and no due is drawn. */
    static readonly START_ONLY_MS = 3_600_000;

    /** A day, for counting whole days between two local midnights. */
    static readonly DAY_MS = 86_400_000;

    /**
     * @param document - the tasks
     * @param is_showing_done - whether done tasks are shown
     * @returns the items to publish
     */
    static items(document: TaskDocument, is_showing_done: boolean): CalendarItem[] {
        const list_items: CalendarItem[] = [];
        for (const task of document.list_tasks) {
            if (task.is_done && !is_showing_done) {
                continue;
            }
            const item = CalendarMapping.item(document, task);
            if (item !== undefined) {
                list_items.push(item);
            }
        }
        if (list_items.length <= CalendarMapping.ITEM_LIMIT) {
            return list_items;
        }
        const now = Date.now();
        const distance = (item: CalendarItem): number => {
            const time = item.start ?? item.due ?? "";
            return Math.abs(new Date(time).getTime() - now);
        };
        return [...list_items].sort((first, second) => distance(first) - distance(second)).slice(0, CalendarMapping.ITEM_LIMIT);
    }

    /**
     * @param document - the tasks
     * @param task - one of them
     * @returns its calendar item, or undefined when it has no time
     */
    static item(document: TaskDocument, task: Task): CalendarItem | undefined {
        const group = TaskModel.group(document, task.group_id);
        const base: CalendarItem = {
            id: task.id,
            title: task.title,
            is_done: task.is_done,
        };
        if (group !== undefined) {
            base.color = TaskModel.map_group_colors[group.color];
        }
        if (task.start === null && task.due === null) {
            return undefined;
        }
        if (task.start === null && task.due !== null) {
            const due = TaskTime.parse(task.due);
            return {
                ...base,
                due: due.is_all_day ? TaskTime.day_key(due.date) : TaskTime.local_text(due.date),
                is_all_day: due.is_all_day,
            };
        }
        const start = TaskTime.parse(task.start ?? "");
        if (task.due === null) {
            const end = start.is_all_day
                ? TaskTime.add_days(start.date, 1)
                : new Date(start.date.getTime() + CalendarMapping.START_ONLY_MS);
            return CalendarMapping.block(base, start.date, end, start.is_all_day);
        }
        if (CalendarMapping.is_bar(task)) {
            const first_day = TaskTime.parse(TaskTime.day_of(task.start ?? "")).date;
            const last_day = TaskTime.parse(TaskTime.day_of(task.due)).date;
            return CalendarMapping.block(base, first_day, TaskTime.add_days(last_day, 1), true);
        }
        return CalendarMapping.block(base, start.date, TaskTime.parse(task.due).date, false);
    }

    /**
     * Whether a task is drawn as a bar across days: it has a start and a due,
     * and they are on different days or either is a whole day.
     *
     * @param task - the task
     * @returns true for a bar
     */
    static is_bar(task: Task): boolean {
        if (task.start === null || task.due === null) {
            return false;
        }
        const start = TaskTime.parse(task.start);
        const due = TaskTime.parse(task.due);
        return start.is_all_day || due.is_all_day || TaskTime.day_key(start.date) !== TaskTime.day_key(due.date);
    }

    /**
     * The change a drag on the calendar makes to a task, keeping whole days whole.
     *
     * @param task - the task the item is
     * @param move - the item's new times, as RollRook sends them
     * @returns the task's new start and due
     */
    static changes(task: Task, move: CalendarMove): TaskChanges {
        const changes: TaskChanges = {};
        if (CalendarMapping.is_bar(task) && move.start !== undefined && task.start !== null && task.due !== null) {
            const from_day = TaskTime.parse(TaskTime.day_of(task.start)).date;
            const to_day = TaskTime.parse(TaskTime.day_of(TaskTime.normalize(move.start))).date;
            const day_count = Math.round((to_day.getTime() - from_day.getTime()) / CalendarMapping.DAY_MS);
            if (day_count !== 0) {
                changes.start = CalendarMapping.shifted(task.start, day_count);
                changes.due = CalendarMapping.shifted(task.due, day_count);
            }
            return changes;
        }
        if (move.start !== undefined && task.start !== null) {
            changes.start = CalendarMapping.moved_time(task.start, move.start);
        }
        if (move.start !== undefined && move.end !== undefined && task.due !== null) {
            changes.due = CalendarMapping.moved_time(task.due, move.end);
        }
        if (move.due !== undefined && task.due !== null && task.start === null) {
            changes.due = CalendarMapping.moved_time(task.due, move.due);
        }
        return changes;
    }

    private static shifted(text: string, day_count: number): string {
        const moment = TaskTime.parse(text);
        const date = TaskTime.add_days(moment.date, day_count);
        return moment.is_all_day ? TaskTime.day_key(date) : TaskTime.local_text(date);
    }

    private static moved_time(previous: string, moved: string): string {
        const moment = TaskTime.parse(TaskTime.normalize(moved));
        if (TaskTime.parse(previous).is_all_day) {
            return TaskTime.day_key(moment.date);
        }
        return TaskTime.local_text(moment.date);
    }

    private static block(base: CalendarItem, start: Date, end: Date, is_all_day: boolean): CalendarItem {
        return {
            ...base,
            start: is_all_day ? TaskTime.day_key(start) : TaskTime.local_text(start),
            end: is_all_day ? TaskTime.day_key(end) : TaskTime.local_text(end),
            is_all_day,
        };
    }
}
