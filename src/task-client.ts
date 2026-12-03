import { events, settings, storage } from "@rollrook-ai/sdk";
import type { JsonValue, PluginMessage, SettingValues } from "@rollrook-ai/sdk";
import { TaskError } from "./task-error.js";
import type { TaskDocument, TaskOp } from "./task-model.js";
import { TaskModel } from "./task-model.js";
import type { TaskSettings } from "./task-sync.js";
import { TaskSync } from "./task-sync.js";

/** A change sent to the background view and not yet confirmed. */
export type PendingOp = {
    op_id: string;
    op: TaskOp;
};

/**
 * A view's copy of the tasks. It shows each change at once, sends it to the
 * background view, and takes every state the background view broadcasts,
 * replaying on top the changes it has not confirmed yet; a change it refuses
 * is dropped and reported.
 */
export class TaskClient {
    private confirmed: TaskDocument = TaskModel.empty();
    private shown: TaskDocument = TaskModel.empty();
    private list_pending: PendingOp[] = [];
    private task_settings: TaskSettings = TaskSync.settings({});
    private set_folded = new Set<string>();
    private readonly set_listeners = new Set<() => void>();
    private readonly on_refused: (message: string) => void;

    /**
     * @param on_refused - called with the reason when the background view refuses a change
     */
    constructor(on_refused: (message: string) => void) {
        this.on_refused = on_refused;
    }

    /** Read the file, the settings and the folded tasks, and follow the background view. */
    async start(): Promise<void> {
        events.on("message", (message: PluginMessage) => this.receive(message));
        events.on("settings.changed", (values: SettingValues) => {
            this.task_settings = TaskSync.settings(values);
            this.notify();
        });
        const [stored, values, folded] = await Promise.all([
            TaskSync.read().catch((err: unknown) => {
                console.error(err);
                return undefined;
            }),
            settings.get(),
            storage.get(TaskSync.FOLDED_KEY),
        ]);
        this.task_settings = TaskSync.settings(values);
        if (Array.isArray(folded)) {
            this.set_folded = new Set(folded.filter((id: JsonValue): id is string => typeof id === "string"));
        }
        if (stored !== undefined && stored.revision >= this.confirmed.revision) {
            this.confirmed = stored;
            this.rebase();
        }
        await TaskSync.send({ type: "hello" });
    }

    /** The tasks as the view shows them, unconfirmed changes included. */
    get document(): TaskDocument {
        return this.shown;
    }

    /** The plugin's settings. */
    get settings(): TaskSettings {
        return this.task_settings;
    }

    /** The tasks whose subtasks are folded away. */
    get folded(): ReadonlySet<string> {
        return this.set_folded;
    }

    /**
     * @param listener - called after every change of the document, the settings or the folds
     * @returns a function that removes it
     */
    listen(listener: () => void): () => void {
        this.set_listeners.add(listener);
        return () => this.set_listeners.delete(listener);
    }

    /**
     * Make a change: shown at once, then kept by the background view.
     *
     * @param op - the change
     * @throws TaskError when the change cannot be made
     */
    send(op: TaskOp): void {
        this.shown = TaskModel.apply(this.shown, op, new Date());
        const op_id = TaskModel.new_id("op");
        this.list_pending.push({ op_id, op });
        this.notify();
        TaskSync.send({ type: "op", op_id, op }).catch((err: unknown) => {
            this.list_pending = this.list_pending.filter((pending: PendingOp) => pending.op_id !== op_id);
            this.rebase();
            this.on_refused(err instanceof Error ? err.message : String(err));
        });
    }

    /**
     * Fold or unfold a task's subtasks.
     *
     * @param task_id - the task
     * @param is_folded - whether its subtasks are hidden
     */
    fold(task_id: string, is_folded: boolean): void {
        if (is_folded) {
            this.set_folded.add(task_id);
        } else {
            this.set_folded.delete(task_id);
        }
        this.notify();
        storage.set(TaskSync.FOLDED_KEY, [...this.set_folded]).catch((err: unknown) => console.error(err));
    }

    private receive(message: PluginMessage): void {
        const sync = TaskSync.receive(message);
        if (sync?.type === "state") {
            if (sync.document.revision < this.confirmed.revision) {
                return;
            }
            this.confirmed = sync.document;
            if (sync.applied_op_id !== null) {
                const index = this.list_pending.findIndex((pending: PendingOp) => pending.op_id === sync.applied_op_id);
                this.list_pending = this.list_pending.slice(index + 1);
            }
            this.rebase();
        } else if (sync?.type === "refused") {
            const is_mine = this.list_pending.some((pending: PendingOp) => pending.op_id === sync.op_id);
            this.list_pending = this.list_pending.filter((pending: PendingOp) => pending.op_id !== sync.op_id);
            if (is_mine) {
                this.rebase();
                this.on_refused(sync.message);
            }
        }
    }

    private rebase(): void {
        let shown = this.confirmed;
        const list_kept: PendingOp[] = [];
        for (const pending of this.list_pending) {
            try {
                shown = TaskModel.apply(shown, pending.op, new Date());
                list_kept.push(pending);
            } catch (err: unknown) {
                if (!(err instanceof TaskError)) {
                    throw err;
                }
            }
        }
        this.list_pending = list_kept;
        shown.revision = this.confirmed.revision;
        this.shown = shown;
        this.notify();
    }

    private notify(): void {
        for (const listener of [...this.set_listeners]) {
            listener();
        }
    }
}
