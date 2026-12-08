import { Wire } from "@rollrook-ai/sdk";
import type { JsonValue, ViewGroup } from "@rollrook-ai/sdk";
import type { GroupChanges, Task, TaskChanges, TaskDocument, TaskGroup, TaskOp, TaskStatus, TrashEntry } from "./task-model.js";
import { TaskError } from "./task-error.js";
import { TaskModel } from "./task-model.js";

/**
 * Reads the document from `tasks.json` and changes from the views' messages,
 * checking every field; writes them back as JSON.
 */
export class TaskCodec {
    /**
     * @param value - a document or a change
     * @returns it as JSON the bridge carries
     */
    static json(value: TaskDocument | TaskOp): JsonValue {
        const parsed: unknown = JSON.parse(JSON.stringify(value));
        if (!Wire.is_json(parsed)) {
            throw new TaskError("the value is not JSON");
        }
        return parsed;
    }

    /**
     * Read a document, leaving out groups and tasks it cannot read. Groups
     * from version 1 are the user's own lists; a task whose group is gone
     * moves to the top of the first of the user's lists, made as "Tasks"
     * when there is none, and a task whose parent is gone to its group's top.
     *
     * @param raw - the parsed `tasks.json`, or a state a view received
     * @returns the document
     * @throws TaskError when it is not a document at all
     */
    static document(raw: unknown): TaskDocument {
        if (!Wire.is_record(raw) || !Array.isArray(raw["list_groups"]) || !Array.isArray(raw["list_tasks"])) {
            throw new TaskError("the tasks file is not a task document");
        }
        const list_groups = raw["list_groups"].flatMap((item: unknown) => {
            const group = TaskCodec.group(item);
            return group === undefined ? [] : [group];
        });
        const list_tasks = raw["list_tasks"].flatMap((item: unknown) => {
            const task = TaskCodec.task(item);
            return task === undefined ? [] : [task];
        });
        TaskCodec.adopt_orphans(list_groups, list_tasks);
        const list_trash = Array.isArray(raw["list_trash"])
            ? raw["list_trash"].flatMap((item: unknown) => {
                const entry = TaskCodec.trash_entry(item);
                return entry === undefined ? [] : [entry];
            })
            : [];
        return {
            version: TaskModel.DOCUMENT_VERSION,
            revision: typeof raw["revision"] === "number" ? raw["revision"] : 0,
            list_groups,
            list_tasks,
            list_trash,
        };
    }

    /**
     * Read a change a view sent.
     *
     * @param raw - the change as JSON
     * @returns the change
     * @throws TaskError when a field is missing or of the wrong type
     */
    static op(raw: unknown): TaskOp {
        if (!Wire.is_record(raw)) {
            throw new TaskError("a change is an object");
        }
        const kind = raw["kind"];
        switch (kind) {
            case "add_group":
                return {
                    kind,
                    id: TaskCodec.text(raw, "id"),
                    title: TaskCodec.text(raw, "title"),
                    index: TaskCodec.index(raw),
                };
            case "open_window_group":
                return { kind, window_group: TaskCodec.window_group(raw["window_group"]) };
            case "sync_window_groups":
                if (!Array.isArray(raw["list_window_groups"])) {
                    throw new TaskError("list_window_groups is an array");
                }
                return {
                    kind,
                    list_window_groups: raw["list_window_groups"].map((item: unknown) => TaskCodec.window_group(item)),
                    is_removing: raw["is_removing"] === true,
                };
            case "update_group":
                return { kind, id: TaskCodec.text(raw, "id"), changes: TaskCodec.group_changes(raw["changes"]) };
            case "move_group":
                return { kind, id: TaskCodec.text(raw, "id"), index: TaskCodec.index(raw) ?? 0 };
            case "delete_group":
            case "delete_task":
                return { kind, id: TaskCodec.text(raw, "id"), trash_id: TaskCodec.text(raw, "trash_id") };
            case "add_task":
                return {
                    kind,
                    id: TaskCodec.text(raw, "id"),
                    group_id: TaskCodec.text(raw, "group_id"),
                    parent_id: TaskCodec.nullable_text(raw, "parent_id"),
                    title: TaskCodec.text(raw, "title"),
                    notes: TaskCodec.nullable_text(raw, "notes") ?? "",
                    start: TaskCodec.nullable_text(raw, "start"),
                    due: TaskCodec.nullable_text(raw, "due"),
                    index: TaskCodec.index(raw),
                };
            case "update_task":
                return { kind, id: TaskCodec.text(raw, "id"), changes: TaskCodec.task_changes(raw["changes"]) };
            case "move_task":
                return {
                    kind,
                    id: TaskCodec.text(raw, "id"),
                    group_id: TaskCodec.text(raw, "group_id"),
                    parent_id: TaskCodec.nullable_text(raw, "parent_id"),
                    index: TaskCodec.index(raw),
                };
            case "restore":
                return { kind, trash_id: TaskCodec.text(raw, "trash_id") };
            default:
                throw new TaskError(`${String(kind)} is not a change`);
        }
    }

    /** Move tasks whose group is gone into the first of the user's lists, and tasks whose parent is gone to the top. */
    private static adopt_orphans(list_groups: TaskGroup[], list_tasks: Task[]): void {
        const set_group_ids = new Set(list_groups.map((group: TaskGroup) => group.id));
        const set_task_ids = new Set(list_tasks.map((task: Task) => task.id));
        const list_orphans = list_tasks.filter((task: Task) => !set_group_ids.has(task.group_id));
        if (list_orphans.length > 0) {
            const list_ordered = [...list_groups].sort((first: TaskGroup, second: TaskGroup) => first.order - second.order);
            let home = list_ordered.find((group: TaskGroup) => group.window_group_id === null);
            if (home === undefined) {
                home = {
                    id: TaskModel.new_id("g"),
                    title: TaskModel.DEFAULT_GROUP_TITLE,
                    order: list_groups.reduce((highest: number, group: TaskGroup) => Math.max(highest, group.order + 1), 0),
                    window_group_id: null,
                };
                list_groups.push(home);
            }
            const home_id = home.id;
            const set_orphan_ids = new Set(list_orphans.map((task: Task) => task.id));
            let next_order = list_tasks
                .filter((task: Task) => task.group_id === home_id && task.parent_id === null)
                .reduce((highest: number, task: Task) => Math.max(highest, task.order + 1), 0);
            for (const task of list_orphans) {
                const is_under_orphan = task.parent_id !== null && set_orphan_ids.has(task.parent_id);
                task.group_id = home_id;
                if (!is_under_orphan) {
                    task.parent_id = null;
                    task.order = next_order;
                    next_order += 1;
                }
            }
        }
        for (const task of list_tasks) {
            if (task.parent_id !== null && !set_task_ids.has(task.parent_id)) {
                task.parent_id = null;
            }
        }
    }

    private static group(raw: unknown): TaskGroup | undefined {
        if (
            !Wire.is_record(raw)
            || typeof raw["id"] !== "string"
            || typeof raw["title"] !== "string"
            || typeof raw["order"] !== "number"
        ) {
            return undefined;
        }
        return {
            id: raw["id"],
            title: raw["title"],
            order: raw["order"],
            window_group_id: typeof raw["window_group_id"] === "string" ? raw["window_group_id"] : null,
        };
    }

    private static task(raw: unknown): Task | undefined {
        if (
            !Wire.is_record(raw)
            || typeof raw["id"] !== "string"
            || typeof raw["group_id"] !== "string"
            || typeof raw["title"] !== "string"
            || typeof raw["order"] !== "number"
        ) {
            return undefined;
        }
        const optional = (key: string): string | null => {
            const value = raw[key];
            return typeof value === "string" ? value : null;
        };
        return {
            id: raw["id"],
            group_id: raw["group_id"],
            parent_id: optional("parent_id"),
            title: raw["title"],
            notes: optional("notes") ?? "",
            start: optional("start"),
            due: optional("due"),
            status: TaskCodec.status(raw),
            done_at: optional("done_at"),
            order: raw["order"],
            created_at: optional("created_at") ?? "",
            updated_at: optional("updated_at") ?? "",
        };
    }

    private static trash_entry(raw: unknown): TrashEntry | undefined {
        if (!Wire.is_record(raw) || typeof raw["id"] !== "string" || !Array.isArray(raw["list_tasks"])) {
            return undefined;
        }
        return {
            id: raw["id"],
            deleted_at: typeof raw["deleted_at"] === "string" ? raw["deleted_at"] : "",
            list_groups: Array.isArray(raw["list_groups"])
                ? raw["list_groups"].flatMap((item: unknown) => {
                    const group = TaskCodec.group(item);
                    return group === undefined ? [] : [group];
                })
                : [],
            list_tasks: raw["list_tasks"].flatMap((item: unknown) => {
                const task = TaskCodec.task(item);
                return task === undefined ? [] : [task];
            }),
        };
    }

    private static window_group(raw: unknown): ViewGroup {
        if (!Wire.is_record(raw)) {
            throw new TaskError("a window group is an object");
        }
        return { id: TaskCodec.text(raw, "id"), name: TaskCodec.text(raw, "name") };
    }

    private static group_changes(raw: unknown): GroupChanges {
        if (!Wire.is_record(raw)) {
            throw new TaskError("changes is an object");
        }
        const changes: GroupChanges = {};
        if (typeof raw["title"] === "string") {
            changes.title = raw["title"];
        }
        return changes;
    }

    private static task_changes(raw: unknown): TaskChanges {
        if (!Wire.is_record(raw)) {
            throw new TaskError("changes is an object");
        }
        const changes: TaskChanges = {};
        if (typeof raw["title"] === "string") {
            changes.title = raw["title"];
        }
        if (typeof raw["notes"] === "string") {
            changes.notes = raw["notes"];
        }
        for (const key of ["start", "due"] as const) {
            const value = raw[key];
            if (value === null || typeof value === "string") {
                changes[key] = value;
            }
        }
        if (TaskModel.is_status(raw["status"])) {
            changes.status = raw["status"];
        } else if (typeof raw["is_done"] === "boolean") {
            changes.status = raw["is_done"] ? "done" : "todo";
        }
        return changes;
    }

    /** A task's status; documents from before statuses only say whether it is done. */
    private static status(raw: Record<string, unknown>): TaskStatus {
        if (TaskModel.is_status(raw["status"])) {
            return raw["status"];
        }
        return raw["is_done"] === true ? "done" : "todo";
    }

    private static text(raw: Record<string, unknown>, key: string): string {
        const value = raw[key];
        if (typeof value !== "string") {
            throw new TaskError(`${key} is a string`);
        }
        return value;
    }

    private static nullable_text(raw: Record<string, unknown>, key: string): string | null {
        const value = raw[key];
        if (value === undefined || value === null) {
            return null;
        }
        if (typeof value !== "string") {
            throw new TaskError(`${key} is a string or null`);
        }
        return value;
    }

    private static index(raw: Record<string, unknown>): number | null {
        const value = raw["index"];
        return typeof value === "number" && Number.isFinite(value) ? value : null;
    }
}
