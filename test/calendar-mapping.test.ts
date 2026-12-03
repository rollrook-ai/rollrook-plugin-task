import { describe, expect, it } from "vitest";
import { CalendarMapping } from "../src/calendar-mapping.js";
import { TaskModel } from "../src/task-model.js";
import type { Task } from "../src/task-model.js";
import { NOW, add_task, sample } from "./fixtures.js";

const with_times = (start: string | null, due: string | null): Task => {
    const document = TaskModel.apply(sample(), add_task("timed", { start, due }), NOW);
    const task = TaskModel.task(document, "timed");
    if (task === undefined) {
        throw new Error("no task");
    }
    return task;
};

const item_of = (start: string | null, due: string | null): unknown => {
    const document = TaskModel.apply(sample(), add_task("timed", { start, due }), NOW);
    const task = TaskModel.task(document, "timed");
    return task === undefined ? undefined : CalendarMapping.item(task);
};

describe("CalendarMapping", () => {
    it("makes a block of a start and a due, and a deadline of a due alone", () => {
        expect(item_of("2026-12-07T09:00", "2026-12-07T11:00")).toEqual({
            id: "timed",
            title: "timed",
            is_done: false,
            start: "2026-12-07T09:00:00+08:00",
            end: "2026-12-07T11:00:00+08:00",
            is_all_day: false,
        });
        expect(item_of(null, "2026-12-05")).toMatchObject({ due: "2026-12-05", is_all_day: true });
        expect(item_of(null, "2026-12-05T17:00")).toMatchObject({ due: "2026-12-05T17:00:00+08:00", is_all_day: false });
        expect(item_of(null, null)).toBeUndefined();
    });

    it("draws a task over several days, or over whole days, as one bar ending the day after its due", () => {
        expect(item_of("2026-12-04", "2026-12-06")).toMatchObject({ start: "2026-12-04", end: "2026-12-07", is_all_day: true });
        expect(item_of("2026-12-04T15:00", "2026-12-06T10:00")).toMatchObject({ start: "2026-12-04", end: "2026-12-07", is_all_day: true });
        expect(item_of("2026-12-04T15:00", "2026-12-04")).toMatchObject({ start: "2026-12-04", end: "2026-12-05", is_all_day: true });
        expect(item_of("2026-12-04", null)).toMatchObject({ start: "2026-12-04", end: "2026-12-05", is_all_day: true });
        expect(item_of("2026-12-04T15:00", null)).toMatchObject({ end: "2026-12-04T16:00:00+08:00" });
    });

    it("draws done tasks as done in the layer's own color, or leaves them out", () => {
        const document = TaskModel.apply(sample(), { kind: "update_task", id: "plants", changes: { status: "done" } }, NOW);
        const done_item = CalendarMapping.items(document, true).find((item) => item.id === "plants");
        expect(done_item).toMatchObject({ is_done: true });
        expect(done_item).not.toHaveProperty("color");
        expect(CalendarMapping.items(document, false).map((item) => item.id)).toEqual(["report", "draft", "review"]);
    });

    it("draws tasks in progress or blocked as not done", () => {
        let document = TaskModel.apply(sample(), { kind: "update_task", id: "plants", changes: { status: "in_progress" } }, NOW);
        document = TaskModel.apply(document, { kind: "update_task", id: "review", changes: { status: "blocked" } }, NOW);
        const list_items = CalendarMapping.items(document, false);
        expect(list_items.find((item) => item.id === "plants")).toMatchObject({ is_done: false });
        expect(list_items.find((item) => item.id === "review")).toMatchObject({ is_done: false });
    });

    it("takes a drag back into the task, keeping whole days whole", () => {
        expect(CalendarMapping.changes(with_times("2026-12-07T09:00", "2026-12-07T11:00"), {
            id: "timed",
            start: "2026-12-08T10:00:00+08:00",
            end: "2026-12-08T12:00:00+08:00",
            due: undefined,
        })).toEqual({ start: "2026-12-08T10:00:00+08:00", due: "2026-12-08T12:00:00+08:00" });
        expect(CalendarMapping.changes(with_times("2026-12-04", "2026-12-06"), {
            id: "timed",
            start: "2026-12-05",
            end: "2026-12-08",
            due: undefined,
        })).toEqual({ start: "2026-12-05", due: "2026-12-07" });
        expect(CalendarMapping.changes(with_times("2026-12-04T15:00", "2026-12-06T10:00"), {
            id: "timed",
            start: "2026-12-02T00:00:00+08:00",
            end: "2026-12-05T00:00:00+08:00",
            due: undefined,
        })).toEqual({ start: "2026-12-02T15:00:00+08:00", due: "2026-12-04T10:00:00+08:00" });
        expect(CalendarMapping.changes(with_times(null, "2026-12-05"), {
            id: "timed",
            start: undefined,
            end: undefined,
            due: "2026-12-09T00:00:00+08:00",
        })).toEqual({ due: "2026-12-09" });
        expect(CalendarMapping.changes(with_times("2026-12-04T15:00", null), {
            id: "timed",
            start: "2026-12-04T17:00:00+08:00",
            end: "2026-12-04T18:00:00+08:00",
            due: undefined,
        })).toEqual({ start: "2026-12-04T17:00:00+08:00" });
    });
});
