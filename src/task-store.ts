import { calendar, events, groups, settings } from "@rollrook-ai/sdk";
import type { CalendarMove, PluginMessage, SettingValues, WindowGroup } from "@rollrook-ai/sdk";
import { CalendarMapping } from "./calendar-mapping.js";
import { GroupSummary } from "./group-summary.js";
import { TaskError } from "./task-error.js";
import type { TaskDocument, TaskOp } from "./task-model.js";
import { TaskModel } from "./task-model.js";
import type { TaskSettings } from "./task-sync.js";
import { TaskSync } from "./task-sync.js";
import type { TaskRepository } from "./task-tools.js";
import { WindowGroupWatch } from "./window-group-watch.js";

/**
 * The background view's store: it owns `tasks.json`, applies the changes the
 * views and the assistant's tools make one at a time, keeps each, tells the
 * views and publishes the calendar items again. It follows RollRook's window
 * groups, keeping their lists' names and dropping or keeping the lists of
 * groups removed, and shows each list's counts and ticker on its group.
 */
export class TaskStore implements TaskRepository {
    static readonly MINUTE_MS = 60_000;

    private current: TaskDocument = TaskModel.empty();
    private readonly watch = new WindowGroupWatch();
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
        await this.watch.start((list_window_groups: WindowGroup[], is_removing: boolean) => {
            this.follow_window_groups(list_window_groups, is_removing).catch((err: unknown) => console.error(err));
        });
        if (this.watch.is_available) {
            setInterval(() => {
                this.publish_groups().catch((err: unknown) => console.error(err));
            }, TaskStore.MINUTE_MS);
        }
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
    window_groups(): WindowGroup[] {
        return this.watch.window_groups;
    }

    /** @inheritdoc */
    apply(op: TaskOp): Promise<TaskDocument> {
        return this.enqueue(op, null);
    }

    private enqueue(op: TaskOp, op_id: string | null): Promise<TaskDocument> {
        const result = this.queue.then(() => this.commit(op, op_id, false));
        this.queue = result.catch(() => undefined);
        return result;
    }

    /** Keep the lists in step with the window groups; a change that alters no list is not kept. */
    private async follow_window_groups(list_window_groups: WindowGroup[], is_removing: boolean): Promise<void> {
        const op: TaskOp = { kind: "sync_window_groups", list_window_groups, is_removing };
        const result = this.queue.then(() => this.commit(op, null, true));
        this.queue = result.catch(() => undefined);
        await result;
        await this.publish_groups();
    }

    private async commit(op: TaskOp, op_id: string | null, is_dropped_when_same: boolean): Promise<TaskDocument> {
        const next = TaskModel.apply(this.current, op, this.now());
        if (is_dropped_when_same && TaskModel.has_same_groups(this.current, next)) {
            return this.current;
        }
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
        await this.publish_groups();
    }

    /** Show each window group's list on its group: counts in the sidebar and a ticker in the tab bar. */
    private async publish_groups(): Promise<void> {
        if (!this.watch.is_available) {
            return;
        }
        const now = this.now();
        const list_window_groups = this.watch.window_groups;
        await Promise.all([
            groups.publish_stats(GroupSummary.stats(this.current, list_window_groups, now)),
            groups.publish_ticker(GroupSummary.tickers(this.current, list_window_groups, now)),
        ]);
    }
}
