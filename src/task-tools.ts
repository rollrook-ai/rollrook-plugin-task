import { InvalidParamsError } from "@rollrook-ai/sdk";
import type { JsonObject, JsonValue, ToolContext, ToolPreview, ToolResult, WindowGroup } from "@rollrook-ai/sdk";
import type { GroupChanges, Task, TaskChanges, TaskDocument, TaskGroup, TaskOp, TaskStatus } from "./task-model.js";
import { TaskError } from "./task-error.js";
import { TaskModel } from "./task-model.js";
import { TaskTime } from "./task-time.js";

/** What the tools read and change: the background view's store. */
export interface TaskRepository {
    /** The current document. */
    document(): TaskDocument;
    /** Apply a change, keep it and tell the views. */
    apply(op: TaskOp): Promise<TaskDocument>;
    /** The group a task goes to when none is named, or null. */
    default_group_id(): string | null;
    /** The current moment. */
    now(): Date;
    /** RollRook's window groups as last heard, in the sidebar's order; empty without the groups feature. */
    window_groups(): WindowGroup[];
}

/** What a group name in a tool's input names: a list there is, or a window group without a list yet. */
export type GroupTarget =
    | { kind: "list"; group: TaskGroup }
    | { kind: "window_group"; window_group: WindowGroup };

/**
 * The tools RollRook's assistant uses on the tasks, as the manifest declares
 * them under `contributes.raven.tools`. Each change returns the task or group
 * as it is now and an `undo` that reverses it; deletions are previewed for
 * the user's approval first and can be restored from the trash. A group may
 * be named by a window group's name or id too, and a task added without one
 * goes to the list of the window group the request came from, made then if
 * it has none yet.
 */
export class TaskTools {
    /** The tools that change nothing. */
    static readonly LIST_READ_TOOLS = ["list_groups", "list_tasks"];

    /** The tools that ask the user before they run. */
    static readonly LIST_CONFIRMED_TOOLS = ["delete_task", "delete_group"];

    /** Every tool, as the manifest names them. */
    static readonly LIST_TOOLS = [
        "list_groups",
        "list_tasks",
        "add_task",
        "update_task",
        "add_group",
        "update_group",
        "delete_task",
        "delete_group",
        "restore_deleted",
    ];

    static readonly LIST_DEFAULT_LIMIT = 100;

    static readonly LIST_MAX_LIMIT = 500;

    private readonly repository: TaskRepository;

    /**
     * @param repository - the store the tools act on
     */
    constructor(repository: TaskRepository) {
        this.repository = repository;
    }

    /** Where a request comes from when RollRook says nothing of it. */
    static readonly NO_CONTEXT: ToolContext = { conversation_id: null, group: null };

    /**
     * Run a tool.
     *
     * @param name - the tool's name
     * @param input - its input
     * @param context - the conversation and the window group the request came from
     * @returns what the assistant reads, with `undo` for a change
     * @throws InvalidParamsError for bad input, TaskError when the change cannot be made
     */
    async run(name: string, input: JsonObject, context: ToolContext = TaskTools.NO_CONTEXT): Promise<ToolResult> {
        switch (name) {
            case "list_groups":
                return this.list_groups();
            case "list_tasks":
                return this.list_tasks(input);
            case "add_task":
                return this.add_task(input, context);
            case "update_task":
                return this.update_task(input);
            case "add_group":
                return this.add_group(input);
            case "update_group":
                return this.update_group(input);
            case "delete_task":
                return this.delete_task(input);
            case "delete_group":
                return this.delete_group(input);
            case "restore_deleted":
                return this.restore_deleted(input);
            default:
                throw new InvalidParamsError(`there is no tool ${name}`);
        }
    }

    /**
     * Say what a deletion would remove, for the approval card.
     *
     * @param name - `delete_task` or `delete_group`
     * @param input - its input
     * @returns one line naming what goes
     */
    preview(name: string, input: JsonObject): ToolPreview {
        const document = this.repository.document();
        if (name === "delete_task") {
            const task = this.require_task(document, TaskTools.string(input, "id"));
            const group = TaskModel.group(document, task.group_id);
            const subtask_count = TaskModel.descendants(document, task.id).length;
            const place = group === undefined ? "" : ` from ${group.title}`;
            const subtasks = subtask_count === 0 ? "" : `, with its ${TaskTools.count_text(subtask_count, "subtask")}`;
            return { summary: `Delete “${task.title}”${place}${subtasks}.` };
        }
        if (name === "delete_group") {
            const group = this.require_group(document, TaskTools.string(input, "group"));
            const task_count = document.list_tasks.filter((task: Task) => task.group_id === group.id).length;
            return {
                summary: task_count === 0
                    ? `Delete the empty group “${group.title}”.`
                    : `Delete the group “${group.title}” and its ${TaskTools.count_text(task_count, "task")}.`,
            };
        }
        throw new InvalidParamsError(`${name} runs without a preview`);
    }

    private list_groups(): ToolResult {
        const document = this.repository.document();
        const list_groups = TaskModel.groups(document);
        const list_unfiled = this.repository.window_groups()
            .filter((window_group: WindowGroup) => TaskModel.window_group_list(document, window_group.id) === undefined);
        return {
            summary: `Looked at ${TaskTools.count_text(list_groups.length, "group")}`,
            ...this.clock(),
            default_group_id: this.default_group(document)?.id ?? null,
            groups: list_groups.map((group: TaskGroup) => this.group_view(document, group)),
            window_groups_without_list: list_unfiled.map((window_group: WindowGroup) => ({ id: window_group.id, name: window_group.name })),
        };
    }

    private list_tasks(input: JsonObject): ToolResult {
        const document = this.repository.document();
        const group_text = TaskTools.optional_string(input, "group");
        const target = group_text === undefined ? undefined : this.require_target(document, group_text);
        const group_id = target === undefined ? undefined : TaskTools.target_id(target);
        const text = TaskTools.optional_string(input, "text")?.toLocaleLowerCase();
        const due_from = TaskTools.optional_time(input, "due_from");
        const due_to = TaskTools.optional_time(input, "due_to");
        const status = TaskTools.optional_status(input);
        const is_including_done = (TaskTools.optional_boolean(input, "include_done") ?? false) || status === "done";
        const parent = TaskTools.optional_string(input, "parent");
        const limit = Math.min(TaskTools.optional_integer(input, "limit") ?? TaskTools.LIST_DEFAULT_LIMIT, TaskTools.LIST_MAX_LIMIT);
        if (parent !== undefined && parent !== "none") {
            this.require_task(document, parent);
        }
        const from_time = due_from === null ? null : TaskTime.parse(due_from).date.getTime();
        const to_moment = due_to === null ? null : TaskTime.parse(due_to);
        const to_time = to_moment === null
            ? null
            : (to_moment.is_all_day ? TaskTime.add_days(to_moment.date, 1).getTime() - 1 : to_moment.date.getTime());
        const list_matches = document.list_tasks.filter((task: Task) => {
            if (group_id !== undefined && task.group_id !== group_id) {
                return false;
            }
            if (!is_including_done && TaskModel.is_done(task)) {
                return false;
            }
            if (status !== undefined && task.status !== status) {
                return false;
            }
            if (parent === "none" && task.parent_id !== null) {
                return false;
            }
            if (parent !== undefined && parent !== "none" && task.parent_id !== parent) {
                return false;
            }
            if (text !== undefined && !`${task.title}\n${task.notes}`.toLocaleLowerCase().includes(text)) {
                return false;
            }
            if (from_time !== null || to_time !== null) {
                if (task.due === null) {
                    return false;
                }
                const due_time = TaskTime.parse(task.due).date.getTime();
                if ((from_time !== null && due_time < from_time) || (to_time !== null && due_time > to_time)) {
                    return false;
                }
            }
            return true;
        });
        list_matches.sort((first: Task, second: Task) => TaskTools.compare_tasks(document, first, second));
        return {
            summary: `Found ${TaskTools.count_text(list_matches.length, "task")}${target === undefined ? "" : ` in ${TaskTools.target_title(target)}`}`,
            ...this.clock(),
            count: list_matches.length,
            is_truncated: list_matches.length > limit,
            tasks: list_matches.slice(0, limit).map((task: Task) => this.task_view(document, task)),
        };
    }

    private async add_task(input: JsonObject, context: ToolContext): Promise<ToolResult> {
        const document = this.repository.document();
        const parent_id = TaskTools.optional_string(input, "parent") ?? null;
        const parent = parent_id === null ? undefined : this.require_task(document, parent_id);
        const group_text = TaskTools.optional_string(input, "group");
        let group: TaskGroup;
        if (parent !== undefined) {
            group = this.require_group(document, parent.group_id);
            if (group_text !== undefined && TaskTools.target_id(this.require_target(document, group_text)) !== group.id) {
                throw new InvalidParamsError(`a subtask goes in its parent's group, ${group.title}`);
            }
        } else if (group_text !== undefined) {
            group = await this.filed_group(this.require_target(document, group_text));
        } else if (context.group !== null) {
            group = await this.filed_group(TaskTools.window_group_target(document, context.group));
        } else {
            group = this.implied_group(document);
        }
        const id = TaskModel.new_id("t");
        let next = await this.repository.apply({
            kind: "add_task",
            id,
            group_id: group.id,
            parent_id,
            title: TaskTools.string(input, "title"),
            notes: TaskTools.optional_string(input, "notes") ?? "",
            start: TaskTools.optional_time(input, "start"),
            due: TaskTools.optional_time(input, "due"),
            index: null,
        });
        const status = TaskTools.status_input(input);
        if (status !== undefined && status !== "todo") {
            next = await this.repository.apply({ kind: "update_task", id, changes: { status } });
        }
        const added = this.require_task(next, id);
        const place = parent === undefined ? group.title : `“${parent.title}”`;
        return {
            summary: `Added “${added.title}” to ${place}`,
            task: this.task_view(next, added),
            undo: { tool: "delete_task", input: { id } },
        };
    }

    private async update_task(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const task = this.require_task(document, TaskTools.string(input, "id"));
        const changes: TaskChanges = {};
        const undo_input: JsonObject = { id: task.id };
        const title = TaskTools.optional_string(input, "title");
        if (title !== undefined) {
            changes.title = title;
            undo_input["title"] = task.title;
        }
        if ("notes" in input) {
            changes.notes = TaskTools.optional_string(input, "notes") ?? "";
            undo_input["notes"] = task.notes;
        }
        if ("start" in input) {
            changes.start = TaskTools.optional_time(input, "start");
            undo_input["start"] = task.start;
        }
        if ("due" in input) {
            changes.due = TaskTools.optional_time(input, "due");
            undo_input["due"] = task.due;
        }
        const status = TaskTools.status_input(input);
        if (status !== undefined) {
            changes.status = status;
            undo_input["status"] = task.status;
        }
        const move = await this.task_move(document, task, input);
        if (Object.keys(changes).length === 0 && move === undefined) {
            throw new InvalidParamsError("update_task needs at least one field to change");
        }
        let next = this.repository.document();
        if (Object.keys(changes).length > 0) {
            next = await this.repository.apply({ kind: "update_task", id: task.id, changes });
        }
        if (move !== undefined) {
            next = await this.repository.apply(move);
            undo_input["group"] = task.group_id;
            undo_input["parent"] = task.parent_id;
            undo_input["position"] = task.order;
        }
        const updated = this.require_task(next, task.id);
        return {
            summary: TaskTools.update_summary(next, task, updated, changes, move !== undefined),
            task: this.task_view(next, updated),
            undo: { tool: "update_task", input: undo_input },
        };
    }

    private async task_move(document: TaskDocument, task: Task, input: JsonObject): Promise<TaskOp | undefined> {
        const has_group = "group" in input && input["group"] !== null;
        const has_parent = "parent" in input;
        const position = TaskTools.optional_integer(input, "position");
        if (!has_group && !has_parent && position === undefined) {
            return undefined;
        }
        const parent_id = has_parent ? TaskTools.optional_string(input, "parent") ?? null : (has_group ? null : task.parent_id);
        let group_id = task.group_id;
        if (parent_id !== null) {
            if (parent_id === task.id || TaskModel.descendants(document, task.id).some((child: Task) => child.id === parent_id)) {
                throw new TaskError("a task cannot go under itself or one of its subtasks");
            }
            group_id = this.require_task(document, parent_id).group_id;
        } else if (has_group) {
            group_id = (await this.filed_group(this.require_target(document, TaskTools.string(input, "group")))).id;
        }
        return {
            kind: "move_task",
            id: task.id,
            group_id,
            parent_id,
            index: position ?? null,
        };
    }

    private async add_group(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const title = TaskTools.string(input, "title").trim();
        if (document.list_groups.some((group: TaskGroup) => group.title.toLocaleLowerCase() === title.toLocaleLowerCase())) {
            throw new TaskError(`a group called ${title} exists`);
        }
        const id = TaskModel.new_id("g");
        const next = await this.repository.apply({
            kind: "add_group",
            id,
            title,
            index: null,
        });
        return {
            summary: `Added the group “${this.require_group(next, id).title}”`,
            group: this.group_view(next, this.require_group(next, id)),
            undo: { tool: "delete_group", input: { group: id } },
        };
    }

    private async update_group(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const group = this.require_group(document, TaskTools.string(input, "group"));
        const changes: GroupChanges = {};
        const undo_input: JsonObject = { group: group.id };
        const title = TaskTools.optional_string(input, "title");
        if (title !== undefined) {
            const is_taken = document.list_groups.some(
                (other: TaskGroup) => other.id !== group.id && other.title.toLocaleLowerCase() === title.trim().toLocaleLowerCase(),
            );
            if (is_taken) {
                throw new TaskError(`a group called ${title.trim()} exists`);
            }
            changes.title = title;
            undo_input["title"] = group.title;
        }
        const position = TaskTools.optional_integer(input, "position");
        if (Object.keys(changes).length === 0 && position === undefined) {
            throw new InvalidParamsError("update_group needs a title or a position");
        }
        let next = document;
        if (Object.keys(changes).length > 0) {
            next = await this.repository.apply({ kind: "update_group", id: group.id, changes });
        }
        if (position !== undefined) {
            next = await this.repository.apply({ kind: "move_group", id: group.id, index: position });
            undo_input["position"] = group.order;
        }
        const updated = this.require_group(next, group.id);
        return {
            summary: changes.title !== undefined && updated.title !== group.title
                ? `Renamed the group “${group.title}” to “${updated.title}”`
                : `Updated the group “${updated.title}”`,
            group: this.group_view(next, updated),
            undo: { tool: "update_group", input: undo_input },
        };
    }

    private async delete_task(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const task = this.require_task(document, TaskTools.string(input, "id"));
        const subtask_count = TaskModel.descendants(document, task.id).length;
        const trash_id = TaskModel.new_id("x");
        await this.repository.apply({ kind: "delete_task", id: task.id, trash_id });
        return {
            summary: `Deleted “${task.title}”${subtask_count === 0 ? "" : ` and its ${TaskTools.count_text(subtask_count, "subtask")}`}`,
            deleted: { id: task.id, title: task.title, subtask_count },
            undo: { tool: "restore_deleted", input: { trash_id } },
        };
    }

    private async delete_group(input: JsonObject): Promise<ToolResult> {
        const document = this.repository.document();
        const group = this.require_group(document, TaskTools.string(input, "group"));
        const task_count = document.list_tasks.filter((task: Task) => task.group_id === group.id).length;
        const trash_id = TaskModel.new_id("x");
        await this.repository.apply({ kind: "delete_group", id: group.id, trash_id });
        return {
            summary: `Deleted the group “${group.title}”${task_count === 0 ? "" : ` and its ${TaskTools.count_text(task_count, "task")}`}`,
            deleted: { id: group.id, title: group.title, task_count },
            undo: { tool: "restore_deleted", input: { trash_id } },
        };
    }

    private async restore_deleted(input: JsonObject): Promise<ToolResult> {
        const trash_id = TaskTools.string(input, "trash_id");
        const entry = this.repository.document().list_trash.find((candidate) => candidate.id === trash_id);
        await this.repository.apply({ kind: "restore", trash_id });
        const first_group = entry?.list_groups[0];
        const first_task = entry?.list_tasks[0];
        const what = first_group !== undefined
            ? `the group “${first_group.title}”`
            : first_task !== undefined ? `“${first_task.title}”` : "what was deleted";
        return {
            summary: `Restored ${what}`,
            restored: {
                group_count: entry?.list_groups.length ?? 0,
                task_count: entry?.list_tasks.length ?? 0,
            },
        };
    }

    private clock(): JsonObject {
        const now = this.repository.now();
        return {
            now: TaskTime.local_text(now),
            time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        };
    }

    private implied_group(document: TaskDocument): TaskGroup {
        const group = this.default_group(document);
        if (group !== undefined) {
            return group;
        }
        const list_groups = TaskModel.groups(document);
        const list_user_groups = TaskModel.user_groups(document);
        const only = list_user_groups.length === 1
            ? list_user_groups[0]
            : list_groups.length === 1 ? list_groups[0] : undefined;
        if (only !== undefined) {
            return only;
        }
        if (list_groups.length === 0) {
            throw new TaskError("there are no groups yet; add one with add_group first");
        }
        throw new InvalidParamsError(
            `say which group: ${list_groups.map((candidate: TaskGroup) => candidate.title).join(", ")}`,
        );
    }

    private default_group(document: TaskDocument): TaskGroup | undefined {
        const id = this.repository.default_group_id();
        return id === null ? undefined : TaskModel.group(document, id);
    }

    /**
     * Find what a group name names: a list by id or title first, then a
     * window group without a list by its id or name.
     */
    private require_target(document: TaskDocument, text: string): GroupTarget {
        const group = TaskModel.find_group(document, text)
            ?? document.list_groups.find((candidate: TaskGroup) => candidate.window_group_id === text.trim());
        if (group !== undefined) {
            return { kind: "list", group };
        }
        const wanted = text.trim().toLocaleLowerCase();
        const list_window_groups = this.repository.window_groups();
        const window_group = list_window_groups.find((candidate: WindowGroup) => candidate.id === text.trim())
            ?? list_window_groups.find((candidate: WindowGroup) => candidate.name.trim().toLocaleLowerCase() === wanted);
        if (window_group !== undefined) {
            return TaskTools.window_group_target(document, window_group);
        }
        const list_titles = [
            ...TaskModel.groups(document).map((candidate: TaskGroup) => candidate.title),
            ...list_window_groups
                .filter((candidate: WindowGroup) => TaskModel.window_group_list(document, candidate.id) === undefined)
                .map((candidate: WindowGroup) => candidate.name),
        ];
        throw new TaskError(`there is no group ${text}; the groups are ${list_titles.join(", ") || "none yet"}`);
    }

    /** The list a target names, made first for a window group that has none. */
    private async filed_group(target: GroupTarget): Promise<TaskGroup> {
        if (target.kind === "list") {
            return target.group;
        }
        const next = await this.repository.apply({ kind: "open_window_group", window_group: target.window_group });
        const group = TaskModel.window_group_list(next, target.window_group.id);
        if (group === undefined) {
            throw new TaskError(`the list of ${target.window_group.name} could not be made`);
        }
        return group;
    }

    private static window_group_target(document: TaskDocument, window_group: WindowGroup): GroupTarget {
        const group = TaskModel.window_group_list(document, window_group.id);
        return group === undefined ? { kind: "window_group", window_group } : { kind: "list", group };
    }

    private static target_id(target: GroupTarget): string {
        return target.kind === "list" ? target.group.id : TaskModel.window_group_list_id(target.window_group.id);
    }

    private static target_title(target: GroupTarget): string {
        return target.kind === "list" ? target.group.title : target.window_group.name;
    }

    private require_group(document: TaskDocument, text: string): TaskGroup {
        const group = TaskModel.find_group(document, text);
        if (group === undefined) {
            const list_titles = TaskModel.groups(document).map((candidate: TaskGroup) => candidate.title);
            throw new TaskError(`there is no group ${text}; the groups are ${list_titles.join(", ") || "none yet"}`);
        }
        return group;
    }

    private require_task(document: TaskDocument, id: string): Task {
        const task = TaskModel.task(document, id);
        if (task === undefined) {
            throw new TaskError(`there is no task with the id ${id}; find it with list_tasks`);
        }
        return task;
    }

    private group_view(document: TaskDocument, group: TaskGroup): JsonObject {
        const list_tasks = document.list_tasks.filter((task: Task) => task.group_id === group.id);
        return {
            id: group.id,
            title: group.title,
            position: group.order,
            window_group: group.window_group_id === null ? null : { id: group.window_group_id, name: group.title },
            open_count: list_tasks.filter((task: Task) => !TaskModel.is_done(task)).length,
            done_count: list_tasks.filter((task: Task) => TaskModel.is_done(task)).length,
        };
    }

    private task_view(document: TaskDocument, task: Task): JsonObject {
        const group = TaskModel.group(document, task.group_id);
        const parent = task.parent_id === null ? undefined : TaskModel.task(document, task.parent_id);
        const list_children = TaskModel.children(document, task.group_id, task.id);
        const view: JsonObject = {
            id: task.id,
            title: task.title,
            group: { id: task.group_id, title: group?.title ?? "" },
            parent: parent === undefined ? null : { id: parent.id, title: parent.title },
            position: task.order,
            start: task.start,
            due: task.due,
            status: task.status,
            done_at: task.done_at,
            subtask_count: list_children.length,
            open_subtask_count: list_children.filter((child: Task) => !TaskModel.is_done(child)).length,
        };
        if (task.notes !== "") {
            view["notes"] = task.notes;
        }
        if (task.due !== null && !TaskModel.is_done(task) && TaskTime.is_past(task.due, this.repository.now())) {
            view["overdue"] = true;
        }
        return view;
    }

    private static update_summary(
        document: TaskDocument,
        before: Task,
        after: Task,
        changes: TaskChanges,
        is_moved: boolean,
    ): string {
        const title = `“${after.title}”`;
        if (changes.status !== undefined && changes.status !== before.status && Object.keys(changes).length === 1 && !is_moved) {
            return TaskTools.status_summary(before.status, changes.status, title);
        }
        if (is_moved && Object.keys(changes).length === 0) {
            const parent = after.parent_id === null ? undefined : TaskModel.task(document, after.parent_id);
            const group = TaskModel.group(document, after.group_id);
            if (parent !== undefined && after.parent_id !== before.parent_id) {
                return `Moved ${title} under “${parent.title}”`;
            }
            if (after.group_id !== before.group_id && group !== undefined) {
                return `Moved ${title} to ${group.title}`;
            }
            return `Moved ${title}`;
        }
        if (changes.title !== undefined && changes.title.trim() !== before.title && Object.keys(changes).length === 1 && !is_moved) {
            return `Renamed “${before.title}” to ${title}`;
        }
        if (Object.keys(changes).length === 1 && changes.due !== undefined && !is_moved) {
            return after.due === null ? `Cleared the due date of ${title}` : `Set ${title} due ${TaskTools.time_words(after.due)}`;
        }
        return `Updated ${title}`;
    }

    private static status_summary(before: TaskStatus, after: TaskStatus, title: string): string {
        switch (after) {
            case "done":
                return `Completed ${title}`;
            case "in_progress":
                return `Started ${title}`;
            case "blocked":
                return `Marked ${title} blocked`;
            case "todo":
                return before === "done" ? `Reopened ${title}` : `Marked ${title} to do`;
        }
    }

    private static time_words(text: string): string {
        const moment = TaskTime.parse(text);
        const day = moment.date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
        return moment.is_all_day ? day : `${day}, ${TaskTime.clock_label(moment.date)}`;
    }

    private static compare_tasks(document: TaskDocument, first: Task, second: Task): number {
        const first_group = TaskModel.group(document, first.group_id)?.order ?? 0;
        const second_group = TaskModel.group(document, second.group_id)?.order ?? 0;
        if (first_group !== second_group) {
            return first_group - second_group;
        }
        const first_path = TaskTools.path(document, first);
        const second_path = TaskTools.path(document, second);
        for (let index = 0; index < Math.min(first_path.length, second_path.length); index += 1) {
            const difference = (first_path[index] ?? 0) - (second_path[index] ?? 0);
            if (difference !== 0) {
                return difference;
            }
        }
        return first_path.length - second_path.length;
    }

    private static path(document: TaskDocument, task: Task): number[] {
        return [...TaskModel.ancestors(document, task.id).reverse(), task].map((step: Task) => step.order);
    }

    private static count_text(count: number, noun: string): string {
        return `${count} ${noun}${count === 1 ? "" : "s"}`;
    }

    private static string(input: JsonObject, key: string): string {
        const value = TaskTools.optional_string(input, key);
        if (value === undefined || value.trim() === "") {
            throw new InvalidParamsError(`${key} is required`);
        }
        return value;
    }

    private static optional_string(input: JsonObject, key: string): string | undefined {
        const value: JsonValue | undefined = input[key];
        if (value === undefined || value === null) {
            return undefined;
        }
        if (typeof value !== "string") {
            throw new InvalidParamsError(`${key} is a string`);
        }
        return value;
    }

    private static optional_time(input: JsonObject, key: string): string | null {
        const value = TaskTools.optional_string(input, key);
        if (value === undefined || value.trim() === "") {
            return null;
        }
        try {
            return TaskTime.normalize(value);
        } catch (err: unknown) {
            if (err instanceof TaskError) {
                throw new InvalidParamsError(`${key}: ${err.message}`);
            }
            throw err;
        }
    }

    private static optional_boolean(input: JsonObject, key: string): boolean | undefined {
        const value: JsonValue | undefined = input[key];
        if (value === undefined || value === null) {
            return undefined;
        }
        if (typeof value !== "boolean") {
            throw new InvalidParamsError(`${key} is true or false`);
        }
        return value;
    }

    /** The status a change asks for: `status`, or the older `done` read as done or to do. */
    private static status_input(input: JsonObject): TaskStatus | undefined {
        const status = TaskTools.optional_status(input);
        if (status !== undefined) {
            return status;
        }
        const is_done = TaskTools.optional_boolean(input, "done");
        if (is_done === undefined) {
            return undefined;
        }
        return is_done ? "done" : "todo";
    }

    private static optional_status(input: JsonObject): TaskStatus | undefined {
        const value = TaskTools.optional_string(input, "status");
        if (value === undefined) {
            return undefined;
        }
        if (!TaskModel.is_status(value)) {
            throw new InvalidParamsError(`status is one of ${TaskModel.LIST_STATUSES.join(", ")}`);
        }
        return value;
    }

    private static optional_integer(input: JsonObject, key: string): number | undefined {
        const value: JsonValue | undefined = input[key];
        if (value === undefined || value === null) {
            return undefined;
        }
        if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
            throw new InvalidParamsError(`${key} is a whole number from 0`);
        }
        return value;
    }
}
