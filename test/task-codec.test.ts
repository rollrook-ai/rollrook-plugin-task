import { describe, expect, it } from "vitest";
import { TaskCodec } from "../src/task-codec.js";
import { TaskModel } from "../src/task-model.js";

/** A `tasks.json` as the first release wrote it, with group colors. */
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

    it("reads group changes that still name a color", () => {
        expect(TaskCodec.op({ kind: "add_group", id: "g1", title: "Garden", color: "green", index: null }))
            .toEqual({ kind: "add_group", id: "g1", title: "Garden", index: null });
        expect(TaskCodec.op({ kind: "update_group", id: "g1", changes: { title: "Yard", color: "teal" } }))
            .toEqual({ kind: "update_group", id: "g1", changes: { title: "Yard" } });
    });
});
