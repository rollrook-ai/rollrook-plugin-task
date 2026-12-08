import { FailedError, Wire, files, plugin } from "@rollrook-ai/sdk";
import type { JsonValue, PluginMessage, SettingValues } from "@rollrook-ai/sdk";
import { TaskCodec } from "./task-codec.js";
import { TaskError } from "./task-error.js";
import type { TaskDocument, TaskOp } from "./task-model.js";
import { TaskModel } from "./task-model.js";

/** What the views and the background view say to one another through `plugin.broadcast`. */
export type SyncMessage =
    | { type: "hello" }
    | { type: "op"; op_id: string; op: TaskOp }
    | { type: "state"; document: TaskDocument; applied_op_id: string | null }
    | { type: "refused"; op_id: string; message: string };

/** The settings the plugin declares, read with their defaults. */
export type TaskSettings = {
    /** The group new tasks go to when none is chosen, or null for the first. */
    default_group_id: string | null;
    is_showing_done_on_calendar: boolean;
};

/**
 * The tasks file, the settings and the messages between the plugin's pages:
 * the background view keeps `tasks.json` and is the only one to write it;
 * views send it changes and take every new state it broadcasts.
 */
export class TaskSync {
    static readonly FILE_PATH = "tasks.json";

    static readonly DEFAULT_GROUP_KEY = "default_group";

    static readonly SHOW_DONE_KEY = "show_done_on_calendar";

    /** The storage key of the tasks whose subtasks are folded away. */
    static readonly FOLDED_KEY = "folded";

    /**
     * Read the tasks file.
     *
     * @returns the document, or undefined when there is no file yet
     * @throws TaskError when the file is not a task document
     */
    static async read(): Promise<TaskDocument | undefined> {
        let text: string;
        try {
            text = await files.read(TaskSync.FILE_PATH);
        } catch (err: unknown) {
            if (err instanceof FailedError) {
                return undefined;
            }
            throw err;
        }
        let raw: unknown;
        try {
            raw = JSON.parse(text);
        } catch (err: unknown) {
            if (err instanceof SyntaxError) {
                throw new TaskError(`the tasks file is not JSON: ${err.message}`);
            }
            throw err;
        }
        return TaskCodec.document(raw);
    }

    /**
     * @param document - the document to keep
     */
    static async write(document: TaskDocument): Promise<void> {
        await files.write(TaskSync.FILE_PATH, `${JSON.stringify(document, null, 1)}\n`);
    }

    /**
     * @param message - a message to the plugin's other pages
     */
    static async send(message: SyncMessage): Promise<void> {
        const payload: JsonValue = message.type === "state"
            ? { type: "state", document: TaskCodec.json(message.document), applied_op_id: message.applied_op_id }
            : message.type === "op"
                ? { type: "op", op_id: message.op_id, op: TaskCodec.json(message.op) }
                : message;
        await plugin.broadcast(payload);
    }

    /**
     * Read a message from another page.
     *
     * @param received - the `message` event
     * @returns the message, or undefined when it is not one of ours or malformed
     */
    static receive(received: PluginMessage): SyncMessage | undefined {
        const raw = received.message;
        if (!Wire.is_record(raw)) {
            return undefined;
        }
        try {
            switch (raw["type"]) {
                case "hello":
                    return { type: "hello" };
                case "op":
                    return typeof raw["op_id"] === "string" ? { type: "op", op_id: raw["op_id"], op: TaskCodec.op(raw["op"]) } : undefined;
                case "state":
                    return {
                        type: "state",
                        document: TaskCodec.document(raw["document"]),
                        applied_op_id: typeof raw["applied_op_id"] === "string" ? raw["applied_op_id"] : null,
                    };
                case "refused":
                    return typeof raw["op_id"] === "string" && typeof raw["message"] === "string"
                        ? { type: "refused", op_id: raw["op_id"], message: raw["message"] }
                        : undefined;
                default:
                    return undefined;
            }
        } catch (err: unknown) {
            if (err instanceof TaskError) {
                return undefined;
            }
            throw err;
        }
    }

    /**
     * @param values - the settings' values
     * @returns the plugin's settings
     */
    static settings(values: SettingValues): TaskSettings {
        const group_id = values[TaskSync.DEFAULT_GROUP_KEY];
        const is_showing_done = values[TaskSync.SHOW_DONE_KEY];
        return {
            default_group_id: typeof group_id === "string" && group_id !== "" ? group_id : null,
            is_showing_done_on_calendar: typeof is_showing_done === "boolean" ? is_showing_done : true,
        };
    }

    /**
     * The group new tasks go to.
     *
     * @param document - the tasks
     * @param settings - the settings
     * @returns the default group when it exists, else the first of the user's own lists, else the first list, else undefined
     */
    static default_group_id(document: TaskDocument, settings: TaskSettings): string | undefined {
        if (settings.default_group_id !== null && TaskModel.group(document, settings.default_group_id) !== undefined) {
            return settings.default_group_id;
        }
        return TaskModel.first_user_group(document)?.id;
    }
}
