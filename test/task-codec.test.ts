import { describe, expect, it } from "vitest";
import { TaskCodec } from "../src/task-codec.js";
import { TaskModel } from "../src/task-model.js";

/** A `tasks.json` as the first release wrote it, with group colors and a done flag. */
const OLD_DOCUMENT = {
    version: 1,
    revision: 7,
    list_groups: [
        { id: "work", title: "Work", color: "blue", order: 0 },
        { id: "home", title: "Home", color: "not-a-color", order: 1 },
    ],
    list_tasks: [
        {
            id: "report",
            group_id: "work",
            parent_id: null,
            title: "Write the report",
            notes: "",
            start: null,
            due: "2026-12-03",
            is_done: false,
            done_at: null,
            order: 0,
            created_at: "2026-12-01T09:00:00+08:00",
            updated_at: "2026-12-01T09:00:00+08:00",
        },
        {
            id: "plants",
            group_id: "home",
            parent_id: null,
            title: "Water the plants",
            notes: "",
            start: null,
            due: null,
            is_done: true,
            done_at: "2026-12-02T08:00:00+08:00",
            order: 0,
            created_at: "2026-12-01T09:00:00+08:00",
            updated_at: "2026-12-02T08:00:00+08:00",
        },
    ],
    list_trash: [
        { id: "x1", deleted_at: "2026-12-02T10:00:00+08:00", list_groups: [{ id: "old", title: "Old", color: "teal", order: 2 }], list_tasks: [] },
    ],
};

describe("TaskCodec", () => {
    it("reads a document whose groups carry colors, leaving the colors out", () => {
        const document = TaskCodec.document(OLD_DOCUMENT);
        expect(document.version).toBe(TaskModel.DOCUMENT_VERSION);
        expect(document.revision).toBe(7);
        expect(document.list_groups).toEqual([
            { id: "work", title: "Work", order: 0 },
            { id: "home", title: "Home", order: 1 },
        ]);
        expect(document.list_trash[0]?.list_groups).toEqual([{ id: "old", title: "Old", order: 2 }]);
        expect(document.list_tasks.map((task) => task.id)).toEqual(["report", "plants"]);
    });

    it("reads the old done flag as done or to do, keeping the done time", () => {
        const document = TaskCodec.document(OLD_DOCUMENT);
        expect(TaskModel.task(document, "report")).toMatchObject({ status: "todo", done_at: null });
        expect(TaskModel.task(document, "plants")).toMatchObject({ status: "done", done_at: "2026-12-02T08:00:00+08:00" });
        expect(TaskModel.task(document, "report")).not.toHaveProperty("is_done");
    });

    it("reads statuses, and an unknown one as to do", () => {
        const list_tasks = [
            { id: "a", group_id: "work", title: "A", order: 0, status: "in_progress" },
            { id: "b", group_id: "work", title: "B", order: 1, status: "blocked" },
            { id: "c", group_id: "work", title: "C", order: 2, status: "someday" },
            { id: "d", group_id: "work", title: "D", order: 3 },
        ];
        const document = TaskCodec.document({ list_groups: OLD_DOCUMENT.list_groups, list_tasks });
        expect(document.list_tasks.map((task) => task.status)).toEqual(["in_progress", "blocked", "todo", "todo"]);
        expect(TaskCodec.document(TaskCodec.json(document))).toEqual(document);
    });

    it("reads task changes with a status, or with the old done flag", () => {
        expect(TaskCodec.op({ kind: "update_task", id: "a", changes: { status: "blocked" } }))
            .toEqual({ kind: "update_task", id: "a", changes: { status: "blocked" } });
        expect(TaskCodec.op({ kind: "update_task", id: "a", changes: { is_done: true } }))
            .toEqual({ kind: "update_task", id: "a", changes: { status: "done" } });
        expect(TaskCodec.op({ kind: "update_task", id: "a", changes: { is_done: false } }))
            .toEqual({ kind: "update_task", id: "a", changes: { status: "todo" } });
        expect(TaskCodec.op({ kind: "update_task", id: "a", changes: { status: "later" } }))
            .toEqual({ kind: "update_task", id: "a", changes: {} });
    });

    it("reads group changes that still name a color", () => {
        expect(TaskCodec.op({ kind: "add_group", id: "g1", title: "Garden", color: "green", index: null }))
            .toEqual({ kind: "add_group", id: "g1", title: "Garden", index: null });
        expect(TaskCodec.op({ kind: "update_group", id: "g1", changes: { title: "Yard", color: "teal" } }))
            .toEqual({ kind: "update_group", id: "g1", changes: { title: "Yard" } });
    });
});
