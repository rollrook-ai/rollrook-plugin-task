import { settings, storage, ui } from "@rollrook-ai/sdk";
import type { JsonValue } from "@rollrook-ai/sdk";
import { TaskClient } from "../task-client.js";
import { TaskError } from "../task-error.js";
import type { TaskFilterKind, TaskScope, TaskSection } from "../task-filter.js";
import { TaskFilter } from "../task-filter.js";
import type { Task, TaskChanges, TaskDocument, TaskGroup, TaskOp, TaskStatus } from "../task-model.js";
import { TaskModel } from "../task-model.js";
import { TaskSync } from "../task-sync.js";
import { TaskTime } from "../task-time.js";
import { Dialog } from "./dialog.js";

/** Which view a board draws: the compact dock or the full page. */
export type BoardLayout = "dock" | "page";

/** Where a dragged task lands: before or after a row, or inside it as a subtask. */
export type DropPlace = "before" | "after" | "inside";

/**
 * The state and the actions of one view of the tasks: which group and filter
 * it shows, which task is open, and every change the user makes, sent
 * through the client. Its parts listen and draw.
 */
export class TaskBoard {
    /** How long a checked task stays in place before it moves to the completed tasks. */
    static readonly CHECK_DELAY_MS = 420;

    /** How long the revealed task's row glows. */
    static readonly REVEAL_MS = 1400;

    readonly layout: BoardLayout;
    readonly client: TaskClient;
    scope: TaskScope = { kind: "everywhere" };
    filter: TaskFilterKind = "all";
    selected_id: string | null = null;
    is_completed_open = false;
    /** The task whose row glows after `reveal`, or null. */
    revealed_id: string | null = null;
    /** The task being dragged, or null. */
    dragged_id: string | null = null;
    private readonly set_listeners = new Set<() => void>();
    private readonly set_checking = new Set<string>();
    private is_render_queued = false;
    private reveal_timer: ReturnType<typeof setTimeout> | undefined = undefined;

    /**
     * @param layout - the dock or the page
     */
    constructor(layout: BoardLayout) {
        this.layout = layout;
        this.client = new TaskClient((message: string) => {
            ui.toast(TaskBoard.sentence(message)).catch((err: unknown) => console.error(err));
        });
    }

    /** Read the tasks and the view's last place, and draw on every change. */
    async start(): Promise<void> {
        this.client.listen(() => this.changed());
        await this.client.start();
        const stored = await storage.get(this.state_key());
        this.restore(stored);
        this.changed();
    }

    /**
     * @param listener - called, once a frame at most, after any change
     */
    listen(listener: () => void): void {
        this.set_listeners.add(listener);
    }

    /** The tasks as shown. */
    get document(): TaskDocument {
        return this.client.document;
    }

    /** The sections the list shows now. */
    sections(): TaskSection[] {
        return TaskFilter.sections(this.document, this.scope, this.filter, this.client.folded, new Date());
    }

    /** The group the scope is, or undefined for every group. */
    scope_group(): TaskGroup | undefined {
        return this.scope.kind === "group" ? TaskModel.group(this.document, this.scope.group_id) : undefined;
    }

    /** The title of what the list shows. */
    scope_title(): string {
        return this.scope_group()?.title ?? "All tasks";
    }

    /** The open task, if it still exists. */
    selected_task(): Task | undefined {
        return this.selected_id === null ? undefined : TaskModel.task(this.document, this.selected_id);
    }

    /** Whether a task's check is drawn while its change waits. */
    is_checking(task_id: string): boolean {
        return this.set_checking.has(task_id);
    }

    /**
     * @param task - a task
     * @returns its status as drawn: done while its check is being kept
     */
    shown_status(task: Task): TaskStatus {
        return this.set_checking.has(task.id) ? "done" : task.status;
    }

    /**
     * @param scope - the group, or every group
     */
    show_scope(scope: TaskScope): void {
        this.scope = scope;
        this.changed();
        this.save_state();
    }

    /**
     * @param filter - the filter
     */
    show_filter(filter: TaskFilterKind): void {
        this.filter = filter;
        this.changed();
        this.save_state();
    }

    /**
     * @param task_id - the task to open, or null to close it
     */
    select(task_id: string | null): void {
        this.selected_id = task_id;
        this.changed();
        this.save_state();
    }

    /** Show or hide the completed tasks under a group's list. */
    toggle_completed(): void {
        this.is_completed_open = !this.is_completed_open;
        this.changed();
        this.save_state();
    }

    /**
     * Open a task from elsewhere, as the calendar does: its group, every
     * parent unfolded, the task open and its row glowing a moment.
     *
     * @param task_id - the task
     * @returns whether the task exists
     */
    reveal(task_id: string): boolean {
        const task = TaskModel.task(this.document, task_id);
        if (task === undefined) {
            return false;
        }
        for (const ancestor of TaskModel.ancestors(this.document, task_id)) {
            if (this.client.folded.has(ancestor.id)) {
                this.client.fold(ancestor.id, false);
            }
        }
        this.scope = { kind: "group", group_id: task.group_id };
        this.filter = TaskModel.is_done(task) && task.parent_id === null ? "completed" : "all";
        this.selected_id = task_id;
        this.revealed_id = task_id;
        clearTimeout(this.reveal_timer);
        this.reveal_timer = setTimeout(() => {
            this.revealed_id = null;
            this.changed();
        }, TaskBoard.REVEAL_MS);
        this.changed();
        this.save_state();
        return true;
    }

    /** The group a new task goes to from this view. */
    target_group_id(): string | undefined {
        return this.scope.kind === "group" ? this.scope.group_id : TaskSync.default_group_id(this.document, this.client.settings);
    }

    /**
     * Add a task to the shown group, or under a parent.
     *
     * @param title - its title
     * @param parent_id - the parent, or null
     * @returns the new task's id, or undefined when it could not be added
     */
    add_task(title: string, parent_id: string | null): string | undefined {
        const parent = parent_id === null ? undefined : TaskModel.task(this.document, parent_id);
        const group_id = parent?.group_id ?? this.target_group_id();
        if (group_id === undefined || title.trim() === "") {
            return undefined;
        }
        const id = TaskModel.new_id("t");
        const due = this.filter === "today" && parent === undefined ? TaskTime.day_key(new Date()) : null;
        const is_sent = this.send({
            kind: "add_task",
            id,
            group_id,
            parent_id,
            title,
            notes: "",
            start: null,
            due,
            index: null,
        });
        if (is_sent && parent_id !== null && this.client.folded.has(parent_id)) {
            this.client.fold(parent_id, false);
        }
        return is_sent ? id : undefined;
    }

    /**
     * Check a task that is not done, whatever its status, or uncheck a done
     * one back to to do; a check is drawn at once and kept a moment later.
     *
     * @param task_id - the task
     */
    toggle_done(task_id: string): void {
        const task = TaskModel.task(this.document, task_id);
        if (task === undefined) {
            return;
        }
        this.change_status(task_id, TaskModel.is_done(task) ? "todo" : "done");
    }

    /**
     * Give a task a status; done is drawn at once and kept a moment later,
     * so the row stays in place while its check fills.
     *
     * @param task_id - the task
     * @param status - its new status
     */
    change_status(task_id: string, status: TaskStatus): void {
        const task = TaskModel.task(this.document, task_id);
        if (task === undefined || this.set_checking.has(task_id) || task.status === status) {
            return;
        }
        if (status !== "done") {
            this.update_task(task_id, { status });
            return;
        }
        this.set_checking.add(task_id);
        this.changed();
        setTimeout(() => {
            this.set_checking.delete(task_id);
            this.update_task(task_id, { status: "done" });
        }, TaskBoard.CHECK_DELAY_MS);
    }

    /**
     * @param task_id - the task
     * @param changes - its new fields
     */
    update_task(task_id: string, changes: TaskChanges): void {
        this.send({ kind: "update_task", id: task_id, changes });
    }

    /**
     * Move a task, with its subtasks, to a group's top level.
     *
     * @param task_id - the task
     * @param group_id - the group
     */
    move_to_group(task_id: string, group_id: string): void {
        this.send({ kind: "move_task", id: task_id, group_id, parent_id: null, index: null });
    }

    /**
     * Whether a dragged task may land on a row.
     *
     * @param task_id - the dragged task
     * @param target_id - the row's task
     * @returns false for the task itself and its subtasks
     */
    may_drop(task_id: string, target_id: string): boolean {
        return task_id !== target_id && !TaskModel.descendants(this.document, task_id).some((task: Task) => task.id === target_id);
    }

    /**
     * Drop a dragged task beside or inside another.
     *
     * @param task_id - the dragged task
     * @param target_id - the task it lands on
     * @param place - before, after, or inside as its last subtask
     */
    drop(task_id: string, target_id: string, place: DropPlace): void {
        const target = TaskModel.task(this.document, target_id);
        if (target === undefined || !this.may_drop(task_id, target_id)) {
            return;
        }
        if (place === "inside") {
            this.send({ kind: "move_task", id: task_id, group_id: target.group_id, parent_id: target.id, index: null });
            if (this.client.folded.has(target.id)) {
                this.client.fold(target.id, false);
            }
            return;
        }
        const list_siblings = TaskModel.children(this.document, target.group_id, target.parent_id).filter((task: Task) => task.id !== task_id);
        const index = list_siblings.findIndex((task: Task) => task.id === target.id) + (place === "after" ? 1 : 0);
        this.send({ kind: "move_task", id: task_id, group_id: target.group_id, parent_id: target.parent_id, index });
    }

    /**
     * Ask, then delete a task with its subtasks.
     *
     * @param task_id - the task
     */
    async delete_task(task_id: string): Promise<void> {
        const task = TaskModel.task(this.document, task_id);
        if (task === undefined) {
            return;
        }
        const subtask_count = TaskModel.descendants(this.document, task_id).length;
        const is_confirmed = await Dialog.confirm({
            title: `Delete “${TaskBoard.shortened(task.title)}”?`,
            message: subtask_count === 0
                ? "The task will be removed."
                : `The task and its ${subtask_count === 1 ? "subtask" : `${subtask_count} subtasks`} will be removed.`,
            confirm_label: "Delete",
            is_destructive: true,
        });
        if (!is_confirmed) {
            return;
        }
        if (this.selected_id === task_id) {
            this.selected_id = task.parent_id;
        }
        this.send({ kind: "delete_task", id: task_id, trash_id: TaskModel.new_id("x") });
    }

    /**
     * Add a group and show it.
     *
     * @param title - its title
     * @returns the new group's id, or undefined when it could not be added
     */
    add_group(title: string): string | undefined {
        const id = TaskModel.new_id("g");
        const is_sent = this.send({
            kind: "add_group",
            id,
            title,
            index: null,
        });
        if (!is_sent) {
            return undefined;
        }
        this.show_scope({ kind: "group", group_id: id });
        return id;
    }

    /**
     * @param group_id - the group
     * @param title - its new title
     */
    rename_group(group_id: string, title: string): void {
        if (title.trim() !== "") {
            this.send({ kind: "update_group", id: group_id, changes: { title } });
        }
    }

    /**
     * @param group_id - the group
     * @param index - its new place among the groups
     */
    move_group(group_id: string, index: number): void {
        this.send({ kind: "move_group", id: group_id, index });
    }

    /**
     * Make a group the one new tasks go to from anywhere.
     *
     * @param group_id - the group
     */
    make_default_group(group_id: string): void {
        settings.set(TaskSync.DEFAULT_GROUP_KEY, group_id).catch((err: unknown) => {
            ui.toast("The default group could not be changed").catch(() => undefined);
            console.error(err);
        });
    }

    /**
     * Ask, then delete a group with its tasks.
     *
     * @param group_id - the group
     */
    async delete_group(group_id: string): Promise<void> {
        const group = TaskModel.group(this.document, group_id);
        if (group === undefined) {
            return;
        }
        const task_count = this.document.list_tasks.filter((task: Task) => task.group_id === group_id).length;
        const is_confirmed = await Dialog.confirm({
            title: `Delete the group “${TaskBoard.shortened(group.title)}”?`,
            message: task_count === 0
                ? "The group is empty."
                : `Its ${task_count === 1 ? "task" : `${task_count} tasks`} will be removed with it.`,
            confirm_label: "Delete group",
            is_destructive: true,
        });
        if (!is_confirmed) {
            return;
        }
        if (this.scope.kind === "group" && this.scope.group_id === group_id) {
            this.scope = { kind: "everywhere" };
        }
        if (this.selected_task()?.group_id === group_id) {
            this.selected_id = null;
        }
        this.send({ kind: "delete_group", id: group_id, trash_id: TaskModel.new_id("x") });
        this.save_state();
    }

    /**
     * Send a change, telling the user when it is refused.
     *
     * @param op - the change
     * @returns whether it was made
     */
    send(op: TaskOp): boolean {
        try {
            this.client.send(op);
            return true;
        } catch (err: unknown) {
            if (err instanceof TaskError) {
                ui.toast(TaskBoard.sentence(err.message)).catch((toast_err: unknown) => console.error(toast_err));
                return false;
            }
            throw err;
        }
    }

    /** Draw again on the next frame. */
    changed(): void {
        if (this.is_render_queued) {
            return;
        }
        this.is_render_queued = true;
        requestAnimationFrame(() => {
            this.is_render_queued = false;
            this.normalize();
            for (const listener of this.set_listeners) {
                listener();
            }
        });
    }

    private normalize(): void {
        if (this.scope.kind === "group" && TaskModel.group(this.document, this.scope.group_id) === undefined) {
            this.scope = { kind: "everywhere" };
        }
        if (this.selected_id !== null && TaskModel.task(this.document, this.selected_id) === undefined) {
            this.selected_id = null;
        }
    }

    private state_key(): string {
        return `view.${this.layout}`;
    }

    private restore(stored: JsonValue | undefined): void {
        if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
            const first = TaskSync.default_group_id(this.document, this.client.settings);
            this.scope = first === undefined ? { kind: "everywhere" } : { kind: "group", group_id: first };
            return;
        }
        const group_id = stored["group_id"];
        this.scope = typeof group_id === "string" ? { kind: "group", group_id } : { kind: "everywhere" };
        const filter = stored["filter"];
        this.filter = TaskFilter.is_kind(filter) ? filter : "all";
        const selected_id = stored["selected_id"];
        this.selected_id = typeof selected_id === "string" ? selected_id : null;
        this.is_completed_open = stored["is_completed_open"] === true;
    }

    private save_state(): void {
        storage.set(this.state_key(), {
            group_id: this.scope.kind === "group" ? this.scope.group_id : null,
            filter: this.filter,
            selected_id: this.selected_id,
            is_completed_open: this.is_completed_open,
        }).catch((err: unknown) => console.error(err));
    }

    private static shortened(title: string): string {
        const limit = 48;
        return title.length > limit ? `${title.slice(0, limit - 1)}…` : title;
    }

    private static sentence(message: string): string {
        return message === "" ? message : `${message.charAt(0).toUpperCase()}${message.slice(1)}`;
    }
}
