import { TaskError } from "./task-error.js";
import { TaskTime } from "./task-time.js";

/** The colors a group may take; each reads well on the light and the dark theme. */
export type GroupColor = "blue" | "indigo" | "violet" | "pink" | "red" | "green" | "teal" | "navy";

/** A task list. */
export type TaskGroup = {
    id: string;
    title: string;
    color: GroupColor;
    /** Its place among the groups, from 0. */
    order: number;
};

/** A task, or a subtask when it has a parent. */
export type Task = {
    id: string;
    group_id: string;
    /** The task it belongs under, or null at the top of its group. */
    parent_id: string | null;
    title: string;
    notes: string;
    /** A date (`2026-12-05`) or a date and time with its offset, or null. */
    start: string | null;
    /** A date or a date and time with its offset, or null. */
    due: string | null;
    is_done: boolean;
    /** When it was marked done, or null while open. */
    done_at: string | null;
    /** Its place among the tasks of the same group and parent, from 0. */
    order: number;
    created_at: string;
    updated_at: string;
};

/** What a deletion removed, kept so the assistant's Undo can bring it back. */
export type TrashEntry = {
    id: string;
    deleted_at: string;
    list_groups: TaskGroup[];
    list_tasks: Task[];
};

/** Every group and task, as the background view keeps them in `tasks.json`. */
export type TaskDocument = {
    version: number;
    /** Counts the changes applied, so views take only newer states. */
    revision: number;
    list_groups: TaskGroup[];
    list_tasks: Task[];
    list_trash: TrashEntry[];
};

/** Fields of a task a change may set; a time set to null is cleared. */
export type TaskChanges = {
    title?: string;
    notes?: string;
    start?: string | null;
    due?: string | null;
    is_done?: boolean;
};

/** Fields of a group a change may set. */
export type GroupChanges = {
    title?: string;
    color?: GroupColor;
};

/** One change to the document, as views send them to the background view. */
export type TaskOp =
    | { kind: "add_group"; id: string; title: string; color: GroupColor; index: number | null }
    | { kind: "update_group"; id: string; changes: GroupChanges }
    | { kind: "move_group"; id: string; index: number }
    | { kind: "delete_group"; id: string; trash_id: string }
    | {
        kind: "add_task";
        id: string;
        group_id: string;
        parent_id: string | null;
        title: string;
        notes: string;
        start: string | null;
        due: string | null;
        index: number | null;
    }
    | { kind: "update_task"; id: string; changes: TaskChanges }
    | { kind: "move_task"; id: string; group_id: string; parent_id: string | null; index: number | null }
    | { kind: "delete_task"; id: string; trash_id: string }
    | { kind: "restore"; trash_id: string };

/**
 * The tasks and their groups, and every change to them. Changes are pure:
 * `apply` returns a new document and leaves the one given as it was.
 */
export class TaskModel {
    static readonly DOCUMENT_VERSION = 1;

    static readonly LIST_GROUP_COLORS: readonly GroupColor[] = ["blue", "indigo", "violet", "pink", "red", "green", "teal", "navy"];

    /** Each group color as a CSS color, for the views and the calendar. */
    static readonly map_group_colors: Record<GroupColor, string> = {
        blue: "#3b82f6",
        indigo: "#6366f1",
        violet: "#8b5cf6",
        pink: "#e5508a",
        red: "#e5484d",
        green: "#30a46c",
        teal: "#12a594",
        navy: "#3d5a9e",
    };

    static readonly DEFAULT_GROUP_TITLE = "Tasks";

    /** How many deletions the trash remembers. */
    static readonly TRASH_LIMIT = 20;

    static readonly TITLE_MAX_LENGTH = 500;

    static readonly NOTES_MAX_LENGTH = 20_000;

    static readonly ID_LENGTH = 10;

    /**
     * @param now - when the document is made
     * @returns a document with one empty group
     */
    static initial(now: Date): TaskDocument {
        return TaskModel.apply(TaskModel.empty(), {
            kind: "add_group",
            id: TaskModel.new_id("g"),
            title: TaskModel.DEFAULT_GROUP_TITLE,
            color: "blue",
            index: null,
        }, now);
    }

    /**
     * @returns a document with nothing in it
     */
    static empty(): TaskDocument {
        return {
            version: TaskModel.DOCUMENT_VERSION,
            revision: 0,
            list_groups: [],
            list_tasks: [],
            list_trash: [],
        };
    }

    /**
     * @param prefix - `t` for a task, `g` for a group, `x` for a trash entry
     * @returns a new random id
     */
    static new_id(prefix: string): string {
        const list_bytes = crypto.getRandomValues(new Uint8Array(TaskModel.ID_LENGTH));
        const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
        return `${prefix}_${[...list_bytes].map((byte: number) => alphabet[byte % alphabet.length]).join("")}`;
    }

    /**
     * Apply one change.
     *
     * @param document - the current document
     * @param op - the change
     * @param now - when it happens
     * @returns the new document, its revision one higher
     * @throws TaskError when the change names something missing or breaks a rule
     */
    static apply(document: TaskDocument, op: TaskOp, now: Date): TaskDocument {
        const next = structuredClone(document);
        const stamp = TaskTime.local_text(now);
        switch (op.kind) {
            case "add_group":
                TaskModel.add_group(next, op.id, op.title, op.color, op.index);
                break;
            case "update_group":
                TaskModel.update_group(next, op.id, op.changes);
                break;
            case "move_group":
                TaskModel.move_group(next, op.id, op.index);
                break;
            case "delete_group":
                TaskModel.delete_group(next, op.id, op.trash_id, stamp);
                break;
            case "add_task":
                TaskModel.add_task(next, op, stamp);
                break;
            case "update_task":
                TaskModel.update_task(next, op.id, op.changes, stamp);
                break;
            case "move_task":
                TaskModel.move_task(next, op, stamp);
                break;
            case "delete_task":
                TaskModel.delete_task(next, op.id, op.trash_id, stamp);
                break;
            case "restore":
                TaskModel.restore(next, op.trash_id);
                break;
        }
        next.revision = document.revision + 1;
        return next;
    }

    /**
     * @param document - the document
     * @returns the groups in their order
     */
    static groups(document: TaskDocument): TaskGroup[] {
        return [...document.list_groups].sort((first: TaskGroup, second: TaskGroup) => first.order - second.order);
    }

    /**
     * @param document - the document
     * @param group_id - a group's id
     * @returns the group, or undefined
     */
    static group(document: TaskDocument, group_id: string): TaskGroup | undefined {
        return document.list_groups.find((group: TaskGroup) => group.id === group_id);
    }

    /**
     * @param document - the document
     * @param task_id - a task's id
     * @returns the task, or undefined
     */
    static task(document: TaskDocument, task_id: string): Task | undefined {
        return document.list_tasks.find((task: Task) => task.id === task_id);
    }

    /**
     * @param document - the document
     * @param group_id - the group
     * @param parent_id - the parent, or null for the top of the group
     * @returns the tasks directly under it, in their order
     */
    static children(document: TaskDocument, group_id: string, parent_id: string | null): Task[] {
        return document.list_tasks
            .filter((task: Task) => task.group_id === group_id && task.parent_id === parent_id)
            .sort((first: Task, second: Task) => first.order - second.order);
    }

    /**
     * @param document - the document
     * @param task_id - a task
     * @returns its subtasks at every depth, each before its own subtasks
     */
    static descendants(document: TaskDocument, task_id: string): Task[] {
        const task = TaskModel.task(document, task_id);
        if (task === undefined) {
            return [];
        }
        const list_result: Task[] = [];
        for (const child of TaskModel.children(document, task.group_id, task.id)) {
            list_result.push(child, ...TaskModel.descendants(document, child.id));
        }
        return list_result;
    }

    /**
     * @param document - the document
     * @param task_id - a task
     * @returns its parent, its parent's parent and so on, nearest first
     */
    static ancestors(document: TaskDocument, task_id: string): Task[] {
        const list_result: Task[] = [];
        const set_seen = new Set<string>([task_id]);
        let parent_id = TaskModel.task(document, task_id)?.parent_id ?? null;
        while (parent_id !== null && !set_seen.has(parent_id)) {
            const parent = TaskModel.task(document, parent_id);
            if (parent === undefined) {
                break;
            }
            set_seen.add(parent_id);
            list_result.push(parent);
            parent_id = parent.parent_id;
        }
        return list_result;
    }

    /**
     * @param document - the document
     * @param group_id - a group
     * @returns how many of its tasks, subtasks included, are open
     */
    static open_count(document: TaskDocument, group_id: string): number {
        return document.list_tasks.filter((task: Task) => task.group_id === group_id && !task.is_done).length;
    }

    /**
     * @param document - the document
     * @param title - a group's title or id
     * @returns the group whose id is the text, or whose title it is, ignoring case
     */
    static find_group(document: TaskDocument, title: string): TaskGroup | undefined {
        const wanted = title.trim().toLocaleLowerCase();
        return document.list_groups.find((group: TaskGroup) => group.id === title.trim())
            ?? document.list_groups.find((group: TaskGroup) => group.title.toLocaleLowerCase() === wanted);
    }

    /**
     * @param document - the document
     * @returns the color the next new group takes: the first not in use, or the next in turn
     */
    static next_group_color(document: TaskDocument): GroupColor {
        const set_used = new Set(document.list_groups.map((group: TaskGroup) => group.color));
        const free = TaskModel.LIST_GROUP_COLORS.find((color: GroupColor) => !set_used.has(color));
        return free ?? TaskModel.LIST_GROUP_COLORS[document.list_groups.length % TaskModel.LIST_GROUP_COLORS.length] ?? "blue";
    }

    /**
     * @param value - anything
     * @returns whether it is a group color
     */
    static is_group_color(value: unknown): value is GroupColor {
        return TaskModel.LIST_GROUP_COLORS.some((color: GroupColor) => color === value);
    }

    private static add_group(
        document: TaskDocument,
        id: string,
        title: string,
        color: GroupColor,
        index: number | null,
    ): void {
        if (TaskModel.group(document, id) !== undefined) {
            throw new TaskError(`a group with the id ${id} exists`);
        }
        const list_groups = TaskModel.groups(document);
        list_groups.splice(TaskModel.clamp_index(index, list_groups.length), 0, {
            id,
            title: TaskModel.clean_title(title, "group"),
            color: TaskModel.checked_color(color),
            order: 0,
        });
        TaskModel.renumber(list_groups);
        document.list_groups = list_groups;
    }

    private static update_group(document: TaskDocument, id: string, changes: GroupChanges): void {
        const group = TaskModel.require_group(document, id);
        if (changes.title !== undefined) {
            group.title = TaskModel.clean_title(changes.title, "group");
        }
        if (changes.color !== undefined) {
            group.color = TaskModel.checked_color(changes.color);
        }
    }

    private static move_group(document: TaskDocument, id: string, index: number): void {
        const group = TaskModel.require_group(document, id);
        const list_groups = TaskModel.groups(document).filter((candidate: TaskGroup) => candidate.id !== id);
        list_groups.splice(TaskModel.clamp_index(index, list_groups.length), 0, group);
        TaskModel.renumber(list_groups);
        document.list_groups = list_groups;
    }

    private static delete_group(document: TaskDocument, id: string, trash_id: string, stamp: string): void {
        const group = TaskModel.require_group(document, id);
        const list_removed = document.list_tasks.filter((task: Task) => task.group_id === id);
        document.list_tasks = document.list_tasks.filter((task: Task) => task.group_id !== id);
        document.list_groups = TaskModel.groups(document).filter((candidate: TaskGroup) => candidate.id !== id);
        TaskModel.renumber(document.list_groups);
        TaskModel.add_trash(document, {
            id: trash_id,
            deleted_at: stamp,
            list_groups: [group],
            list_tasks: list_removed,
        });
    }

    private static add_task(document: TaskDocument, op: Extract<TaskOp, { kind: "add_task" }>, stamp: string): void {
        if (TaskModel.task(document, op.id) !== undefined) {
            throw new TaskError(`a task with the id ${op.id} exists`);
        }
        let group_id = op.group_id;
        if (op.parent_id !== null) {
            group_id = TaskModel.require_task(document, op.parent_id).group_id;
        }
        TaskModel.require_group(document, group_id);
        const start = TaskModel.clean_time(op.start);
        const due = TaskModel.clean_time(op.due);
        TaskModel.check_order(start, due);
        const list_siblings = TaskModel.children(document, group_id, op.parent_id);
        const task: Task = {
            id: op.id,
            group_id,
            parent_id: op.parent_id,
            title: TaskModel.clean_title(op.title, "task"),
            notes: TaskModel.clean_notes(op.notes),
            start,
            due,
            is_done: false,
            done_at: null,
            order: 0,
            created_at: stamp,
            updated_at: stamp,
        };
        list_siblings.splice(TaskModel.clamp_index(op.index, list_siblings.length), 0, task);
        TaskModel.renumber(list_siblings);
        document.list_tasks.push(task);
    }

    private static update_task(document: TaskDocument, id: string, changes: TaskChanges, stamp: string): void {
        const task = TaskModel.require_task(document, id);
        const start = changes.start === undefined ? task.start : TaskModel.clean_time(changes.start);
        const due = changes.due === undefined ? task.due : TaskModel.clean_time(changes.due);
        TaskModel.check_order(start, due);
        if (changes.title !== undefined) {
            task.title = TaskModel.clean_title(changes.title, "task");
        }
        if (changes.notes !== undefined) {
            task.notes = TaskModel.clean_notes(changes.notes);
        }
        task.start = start;
        task.due = due;
        if (changes.is_done !== undefined && changes.is_done !== task.is_done) {
            task.is_done = changes.is_done;
            task.done_at = changes.is_done ? stamp : null;
        }
        task.updated_at = stamp;
    }

    private static move_task(document: TaskDocument, op: Extract<TaskOp, { kind: "move_task" }>, stamp: string): void {
        const task = TaskModel.require_task(document, op.id);
        let group_id = op.group_id;
        if (op.parent_id !== null) {
            if (op.parent_id === task.id || TaskModel.descendants(document, task.id).some((child: Task) => child.id === op.parent_id)) {
                throw new TaskError("a task cannot go under itself or one of its subtasks");
            }
            group_id = TaskModel.require_task(document, op.parent_id).group_id;
        }
        TaskModel.require_group(document, group_id);
        const list_old_siblings = TaskModel.children(document, task.group_id, task.parent_id).filter((sibling: Task) => sibling.id !== task.id);
        TaskModel.renumber(list_old_siblings);
        for (const descendant of TaskModel.descendants(document, task.id)) {
            descendant.group_id = group_id;
        }
        const list_new_siblings = TaskModel.children(document, group_id, op.parent_id).filter((sibling: Task) => sibling.id !== task.id);
        task.group_id = group_id;
        task.parent_id = op.parent_id;
        task.updated_at = stamp;
        list_new_siblings.splice(TaskModel.clamp_index(op.index, list_new_siblings.length), 0, task);
        TaskModel.renumber(list_new_siblings);
    }

    private static delete_task(document: TaskDocument, id: string, trash_id: string, stamp: string): void {
        const task = TaskModel.require_task(document, id);
        const list_removed = [task, ...TaskModel.descendants(document, id)];
        const set_removed = new Set(list_removed.map((removed: Task) => removed.id));
        document.list_tasks = document.list_tasks.filter((candidate: Task) => !set_removed.has(candidate.id));
        TaskModel.renumber(TaskModel.children(document, task.group_id, task.parent_id));
        TaskModel.add_trash(document, {
            id: trash_id,
            deleted_at: stamp,
            list_groups: [],
            list_tasks: list_removed,
        });
    }

    private static restore(document: TaskDocument, trash_id: string): void {
        const entry = document.list_trash.find((candidate: TrashEntry) => candidate.id === trash_id);
        if (entry === undefined) {
            throw new TaskError(`nothing deleted is kept under ${trash_id}; it may be too old to restore`);
        }
        for (const group of entry.list_groups) {
            if (TaskModel.group(document, group.id) === undefined) {
                const list_groups = TaskModel.groups(document);
                list_groups.splice(TaskModel.clamp_index(group.order, list_groups.length), 0, { ...group });
                TaskModel.renumber(list_groups);
                document.list_groups = list_groups;
            }
        }
        const set_restored = new Set(entry.list_tasks.map((task: Task) => task.id));
        for (const task of entry.list_tasks) {
            if (TaskModel.task(document, task.id) !== undefined) {
                continue;
            }
            if (TaskModel.group(document, task.group_id) === undefined) {
                throw new TaskError(`the group of ${task.title} no longer exists`);
            }
            const is_parent_there = task.parent_id === null
                || set_restored.has(task.parent_id)
                || TaskModel.task(document, task.parent_id) !== undefined;
            document.list_tasks.push({ ...task, parent_id: is_parent_there ? task.parent_id : null });
        }
        for (const task of entry.list_tasks) {
            const restored = TaskModel.task(document, task.id);
            if (restored !== undefined) {
                const list_siblings = TaskModel.children(document, restored.group_id, restored.parent_id).filter((sibling: Task) => sibling.id !== restored.id);
                list_siblings.splice(TaskModel.clamp_index(task.order, list_siblings.length), 0, restored);
                TaskModel.renumber(list_siblings);
            }
        }
        document.list_trash = document.list_trash.filter((candidate: TrashEntry) => candidate.id !== trash_id);
    }

    private static add_trash(document: TaskDocument, entry: TrashEntry): void {
        document.list_trash = [entry, ...document.list_trash].slice(0, TaskModel.TRASH_LIMIT);
    }

    private static require_group(document: TaskDocument, id: string): TaskGroup {
        const group = TaskModel.group(document, id);
        if (group === undefined) {
            throw new TaskError(`there is no group with the id ${id}`);
        }
        return group;
    }

    private static require_task(document: TaskDocument, id: string): Task {
        const task = TaskModel.task(document, id);
        if (task === undefined) {
            throw new TaskError(`there is no task with the id ${id}`);
        }
        return task;
    }

    private static clean_title(title: string, what: string): string {
        const cleaned = title.replace(/\s+/g, " ").trim();
        if (cleaned === "") {
            throw new TaskError(`a ${what} needs a title`);
        }
        return cleaned.slice(0, TaskModel.TITLE_MAX_LENGTH);
    }

    private static clean_notes(notes: string): string {
        return notes.replace(/\s+$/, "").slice(0, TaskModel.NOTES_MAX_LENGTH);
    }

    private static clean_time(text: string | null): string | null {
        return text === null || text.trim() === "" ? null : TaskTime.normalize(text);
    }

    private static check_order(start: string | null, due: string | null): void {
        if (start === null || due === null) {
            return;
        }
        const due_moment = TaskTime.parse(due);
        const due_end = due_moment.is_all_day ? TaskTime.add_days(due_moment.date, 1) : due_moment.date;
        if (TaskTime.parse(start).date.getTime() > due_end.getTime()) {
            throw new TaskError("the start comes after the due");
        }
    }

    private static checked_color(color: string): GroupColor {
        if (!TaskModel.is_group_color(color)) {
            throw new TaskError(`${color} is not a group color: ${TaskModel.LIST_GROUP_COLORS.join(", ")}`);
        }
        return color;
    }

    private static clamp_index(index: number | null, length: number): number {
        if (index === null || !Number.isFinite(index)) {
            return length;
        }
        return Math.max(0, Math.min(length, Math.round(index)));
    }

    private static renumber(list_items: Array<{ order: number }>): void {
        list_items.forEach((item: { order: number }, index: number) => {
            item.order = index;
        });
    }
}
