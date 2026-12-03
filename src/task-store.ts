import { calendar, events, settings } from "@rollrook-ai/sdk";
import type { CalendarMove, PluginMessage, SettingValues } from "@rollrook-ai/sdk";
import { CalendarMapping } from "./calendar-mapping.js";
import { TaskError } from "./task-error.js";
import type { TaskDocument, TaskOp } from "./task-model.js";
import { TaskModel } from "./task-model.js";
import type { TaskSettings } from "./task-sync.js";
import { TaskSync } from "./task-sync.js";
import type { TaskRepository } from "./task-tools.js";

/**
 * The background view's store: it owns `tasks.json`, applies the changes the
 * views and the assistant's tools make one at a time, keeps each, tells the
 * views and publishes the calendar items again.
 */
export class TaskStore implements TaskRepository {
    private current: TaskDocument = TaskModel.empty();
    private task_settings: TaskSettings = TaskSync.settings({});
    private queue: Promise<unknown> = Promise.resolve();

    /** Read the file, or start one, and begin answering the views and the calendar. */
    async start(): Promise<void> {
        this.task_settings = TaskSync.settings(await settings.get());
        const stored = await TaskSync.read();
        this.current = stored ?? TaskModel.initial(new Date());
        if (stored === undefined) {
            await TaskSync.write(this.current);
        }
        events.on("message", (message: PluginMessage) => this.receive(message));
        events.on("settings.changed", (values: SettingValues) => this.change_settings(values));
        events.on("calendar.move", (move: CalendarMove) => {
            this.move(move).catch((err: unknown) => console.error(err));
        });
        await this.publish();
        await TaskSync.send({ type: "state", document: this.current, applied_op_id: null });
    }

    /** @inheritdoc */
    document(): TaskDocument {
        return this.current;
    }

    /** @inheritdoc */
    default_group_id(): string | null {
        return this.task_settings.default_group_id;
    }

    /** @inheritdoc */
    now(): Date {
        return new Date();
    }

    /** @inheritdoc */
    apply(op: TaskOp): Promise<TaskDocument> {
        return this.enqueue(op, null);
    }

    private enqueue(op: TaskOp, op_id: string | null): Promise<TaskDocument> {
        const result = this.queue.then(() => this.commit(op, op_id));
        this.queue = result.catch(() => undefined);
        return result;
    }

    private async commit(op: TaskOp, op_id: string | null): Promise<TaskDocument> {
        const next = TaskModel.apply(this.current, op, this.now());
        await TaskSync.write(next);
        this.current = next;
        await TaskSync.send({ type: "state", document: next, applied_op_id: op_id });
        await this.publish();
        return next;
    }

    private receive(message: PluginMessage): void {
        const sync = TaskSync.receive(message);
        if (sync?.type === "hello") {
            TaskSync.send({ type: "state", document: this.current, applied_op_id: null }).catch((err: unknown) => console.error(err));
        } else if (sync?.type === "op") {
            this.enqueue(sync.op, sync.op_id).catch((err: unknown) => {
                const text = err instanceof Error ? err.message : String(err);
                TaskSync.send({ type: "refused", op_id: sync.op_id, message: text }).catch((send_err: unknown) => console.error(send_err));
                if (!(err instanceof TaskError)) {
                    console.error(err);
                }
            });
        }
    }

    private async move(move: CalendarMove): Promise<void> {
        const task = TaskModel.task(this.current, move.id);
        if (task === undefined) {
            await this.publish();
            return;
        }
        const changes = CalendarMapping.changes(task, move);
        try {
            await this.apply({ kind: "update_task", id: task.id, changes });
        } catch (err: unknown) {
            await this.publish();
            throw err;
        }
    }

    private change_settings(values: SettingValues): void {
        const previous = this.task_settings;
        this.task_settings = TaskSync.settings(values);
        if (previous.is_showing_done_on_calendar !== this.task_settings.is_showing_done_on_calendar) {
            this.publish().catch((err: unknown) => console.error(err));
        }
    }

    private async publish(): Promise<void> {
        await calendar.publish(CalendarMapping.items(this.current, this.task_settings.is_showing_done_on_calendar));
    }
}
