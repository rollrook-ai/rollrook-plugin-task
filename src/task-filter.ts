import type { Task, TaskDocument } from "./task-model.js";
import { TaskModel } from "./task-model.js";
import { TaskTime } from "./task-time.js";

/** Which tasks a list shows. */
export type TaskFilterKind = "all" | "today" | "upcoming" | "overdue" | "completed";

/** Where a list looks: one group, or every group. */
export type TaskScope = { kind: "group"; group_id: string } | { kind: "everywhere" };

/** One row of a list: a task and how deep it sits under the tasks shown above it. */
export type TaskRow = {
    task: Task;
    depth: number;
    /** How many subtasks it has, open and done. */
    child_count: number;
    done_child_count: number;
};

/** A run of rows under a heading: a group, a day, or none. */
export type TaskSection = {
    key: string;
    /** The heading, or empty for none. */
    title: string;
    /** The group the section is, when it is one. */
    group_id: string | null;
    list_rows: TaskRow[];
};

/**
 * The lists the views show. `all` is the tree of a group's open tasks with
 * their subtasks, folded where the user folded them, and the group's
 * finished top-level tasks after it; the others are flat lists of every
 * matching task and subtask: due today or running through today, coming
 * later by day, overdue, or done most recent first.
 */
export class TaskFilter {
    static readonly LIST_KINDS: readonly TaskFilterKind[] = ["all", "today", "upcoming", "overdue", "completed"];

    static readonly map_titles: Record<TaskFilterKind, string> = {
        all: "All",
        today: "Today",
        upcoming: "Upcoming",
        overdue: "Overdue",
        completed: "Completed",
    };

    /** The key of the section of finished tasks below a group's tree. */
    static readonly COMPLETED_SECTION_KEY = "completed";

    /**
     * @param value - anything
     * @returns whether it is a filter
     */
    static is_kind(value: unknown): value is TaskFilterKind {
        return TaskFilter.LIST_KINDS.some((kind: TaskFilterKind) => kind === value);
    }

    /**
     * Whether a task belongs in a flat filter's list.
     *
     * @param task - the task
     * @param kind - the filter
     * @param now - the current moment
     * @returns true when it matches
     */
    static matches(task: Task, kind: TaskFilterKind, now: Date): boolean {
        const today = TaskTime.day_key(now);
        const start_day = task.start === null ? null : TaskTime.day_of(task.start);
        const due_day = task.due === null ? null : TaskTime.day_of(task.due);
        switch (kind) {
            case "all":
                return !TaskModel.is_done(task);
            case "completed":
                return TaskModel.is_done(task);
            case "overdue":
                return !TaskModel.is_done(task) && task.due !== null && TaskTime.is_past(task.due, now);
            case "today":
                if (TaskModel.is_done(task)) {
                    return false;
                }
                if (due_day === today || (due_day === null && start_day === today)) {
                    return true;
                }
                return start_day !== null && due_day !== null && start_day <= today && due_day > today;
            case "upcoming": {
                const first_day = start_day ?? due_day;
                return !TaskModel.is_done(task) && first_day !== null && first_day > today;
            }
        }
    }

    /**
     * The sections a list shows.
     *
     * @param document - the document
     * @param scope - one group or every group
     * @param kind - the filter
     * @param set_folded - the tasks whose subtasks are folded away
     * @param now - the current moment
     * @returns the sections, empty ones left out
     */
    static sections(
        document: TaskDocument,
        scope: TaskScope,
        kind: TaskFilterKind,
        set_folded: ReadonlySet<string>,
        now: Date,
    ): TaskSection[] {
        const list_groups = scope.kind === "group"
            ? TaskModel.groups(document).filter((group) => group.id === scope.group_id)
            : TaskModel.groups(document);
        if (kind === "all") {
            const list_sections: TaskSection[] = [];
            for (const group of list_groups) {
                const list_rows: TaskRow[] = [];
                for (const task of TaskModel.children(document, group.id, null)) {
                    if (!TaskModel.is_done(task)) {
                        TaskFilter.add_tree(document, task, 0, set_folded, list_rows);
                    }
                }
                if (list_rows.length > 0 || scope.kind === "group") {
                    list_sections.push({
                        key: group.id,
                        title: scope.kind === "group" ? "" : group.title,
                        group_id: group.id,
                        list_rows,
                    });
                }
            }
            if (scope.kind === "group") {
                const group_id = scope.group_id;
                const list_done = TaskModel.children(document, group_id, null).filter((task: Task) => TaskModel.is_done(task));
                list_done.sort(TaskFilter.by_done_at);
                if (list_done.length > 0) {
                    list_sections.push({
                        key: TaskFilter.COMPLETED_SECTION_KEY,
                        title: TaskFilter.map_titles.completed,
                        group_id: null,
                        list_rows: list_done.map((task: Task) => TaskFilter.row(document, task, 0)),
                    });
                }
            }
            return list_sections;
        }
        const set_group_ids = new Set(list_groups.map((group) => group.id));
        const list_tasks = document.list_tasks.filter(
            (task: Task) => set_group_ids.has(task.group_id) && TaskFilter.matches(task, kind, now),
        );
        if (kind === "completed") {
            list_tasks.sort(TaskFilter.by_done_at);
            return TaskFilter.single_section(document, kind, list_tasks);
        }
        const is_upcoming = kind === "upcoming";
        list_tasks.sort((first: Task, second: Task) => TaskFilter.compare_by_time(document, first, second, is_upcoming));
        if (!is_upcoming) {
            return TaskFilter.single_section(document, kind, list_tasks);
        }
        const map_days = new Map<string, Task[]>();
        for (const task of list_tasks) {
            const time = task.start ?? task.due;
            const day = time === null ? "" : TaskTime.day_of(time);
            const list_day = map_days.get(day) ?? [];
            list_day.push(task);
            map_days.set(day, list_day);
        }
        return [...map_days.entries()].map(([day, list_day]) => ({
            key: day,
            title: TaskTime.day_heading(day, now),
            group_id: null,
            list_rows: list_day.map((task: Task) => TaskFilter.row(document, task, 0)),
        }));
    }

    /**
     * @param document - the document
     * @param task - a task
     * @param depth - how deep it is shown
     * @returns its row
     */
    static row(document: TaskDocument, task: Task, depth: number): TaskRow {
        const list_children = TaskModel.children(document, task.group_id, task.id);
        return {
            task,
            depth,
            child_count: list_children.length,
            done_child_count: list_children.filter((child: Task) => TaskModel.is_done(child)).length,
        };
    }

    private static single_section(document: TaskDocument, kind: TaskFilterKind, list_tasks: Task[]): TaskSection[] {
        if (list_tasks.length === 0) {
            return [];
        }
        return [{
            key: kind,
            title: "",
            group_id: null,
            list_rows: list_tasks.map((task: Task) => TaskFilter.row(document, task, 0)),
        }];
    }

    private static add_tree(
        document: TaskDocument,
        task: Task,
        depth: number,
        set_folded: ReadonlySet<string>,
        list_rows: TaskRow[],
    ): void {
        list_rows.push(TaskFilter.row(document, task, depth));
        if (set_folded.has(task.id)) {
            return;
        }
        for (const child of TaskModel.children(document, task.group_id, task.id)) {
            TaskFilter.add_tree(document, child, depth + 1, set_folded, list_rows);
        }
    }

    private static by_done_at(first: Task, second: Task): number {
        return (second.done_at ?? "").localeCompare(first.done_at ?? "");
    }

    private static compare_by_time(document: TaskDocument, first: Task, second: Task, is_by_start: boolean): number {
        const first_time = is_by_start ? first.start ?? first.due : first.due ?? first.start;
        const second_time = is_by_start ? second.start ?? second.due : second.due ?? second.start;
        if (first_time !== null && second_time !== null) {
            const difference = TaskTime.compare(first_time, second_time);
            if (difference !== 0) {
                return difference;
            }
        }
        const first_group = TaskModel.group(document, first.group_id)?.order ?? 0;
        const second_group = TaskModel.group(document, second.group_id)?.order ?? 0;
        return first_group - second_group || first.order - second.order;
    }
}
