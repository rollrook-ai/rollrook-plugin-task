import { describe, expect, it } from "vitest";
import { TaskFilter } from "../src/task-filter.js";
import type { TaskSection } from "../src/task-filter.js";
import { TaskModel } from "../src/task-model.js";
import { TaskTime } from "../src/task-time.js";
import { NOW, add_task, sample } from "./fixtures.js";

const outline = (list_sections: TaskSection[]): Array<[string, string[]]> =>
    list_sections.map((section) => [section.title, section.list_rows.map((row) => `${"  ".repeat(row.depth)}${row.task.id}`)]);

describe("TaskFilter", () => {
    it("shows a group's open tree and its finished tasks after it", () => {
        let document = TaskModel.apply(sample(), { kind: "update_task", id: "review", changes: { status: "done" } }, NOW);
        document = TaskModel.apply(document, { kind: "update_task", id: "outline", changes: { status: "done" } }, NOW);
        expect(outline(TaskFilter.sections(document, { kind: "group", group_id: "work" }, "all", new Set(), NOW))).toEqual([
            ["", ["report", "  outline", "  draft", "    figures"]],
            ["Completed", ["review"]],
        ]);
        const report_row = TaskFilter.sections(document, { kind: "group", group_id: "work" }, "all", new Set(), NOW)[0]?.list_rows[0];
        expect(report_row).toMatchObject({ child_count: 2, done_child_count: 1 });
    });

    it("keeps tasks in progress or blocked with the open ones", () => {
        let document = TaskModel.apply(sample(), { kind: "update_task", id: "draft", changes: { status: "in_progress" } }, NOW);
        document = TaskModel.apply(document, { kind: "update_task", id: "review", changes: { status: "blocked" } }, NOW);
        expect(outline(TaskFilter.sections(document, { kind: "group", group_id: "work" }, "all", new Set(), NOW))).toEqual([
            ["", ["report", "  outline", "  draft", "    figures", "review"]],
        ]);
        expect(outline(TaskFilter.sections(document, { kind: "everywhere" }, "overdue", new Set(), NOW))).toEqual([["", ["draft"]]]);
        expect(TaskFilter.sections(document, { kind: "everywhere" }, "completed", new Set(), NOW)).toEqual([]);
    });

    it("hides the subtasks of folded tasks", () => {
        const list_sections = TaskFilter.sections(sample(), { kind: "group", group_id: "work" }, "all", new Set(["draft"]), NOW);
        expect(outline(list_sections)).toEqual([["", ["report", "  outline", "  draft", "review"]]]);
    });

    it("shows every group under its title", () => {
        expect(outline(TaskFilter.sections(sample(), { kind: "everywhere" }, "all", new Set(), NOW)).map(([title]) => title)).toEqual(["Work", "Home"]);
    });

    it("finds what is due today, what comes later by day, and what is overdue", () => {
        const document = TaskModel.apply(sample(), add_task("trip", { group_id: "home", start: "2026-12-01", due: "2026-12-04" }), NOW);
        const everywhere = { kind: "everywhere" } as const;
        expect(outline(TaskFilter.sections(document, everywhere, "today", new Set(), NOW))).toEqual([["", ["report", "trip"]]]);
        expect(outline(TaskFilter.sections(document, everywhere, "upcoming", new Set(), NOW))).toEqual([
            ["Saturday, Dec 5", ["plants"]],
            ["Monday, Dec 7", ["review"]],
        ]);
        expect(outline(TaskFilter.sections(document, everywhere, "overdue", new Set(), NOW))).toEqual([["", ["draft"]]]);
        expect(outline(TaskFilter.sections(document, { kind: "group", group_id: "home" }, "today", new Set(), NOW))).toEqual([["", ["trip"]]]);
    });

    it("lists finished tasks, the latest first", () => {
        let document = TaskModel.apply(sample(), { kind: "update_task", id: "outline", changes: { status: "done" } }, NOW);
        document = TaskModel.apply(document, { kind: "update_task", id: "plants", changes: { status: "done" } }, new Date(NOW.getTime() + 60_000));
        expect(outline(TaskFilter.sections(document, { kind: "everywhere" }, "completed", new Set(), NOW))).toEqual([["", ["plants", "outline"]]]);
        expect(TaskFilter.sections(document, { kind: "everywhere" }, "overdue", new Set(), NOW).flatMap((section) => section.list_rows)).toHaveLength(1);
    });
});

describe("TaskTime.range_label", () => {
    it("names a shared day once", () => {
        expect(TaskTime.range_label("2026-12-04T10:00:00+08:00", "2026-12-04T11:30:00+08:00", NOW)).toMatch(/^Tomorrow 10:00\sAM – 11:30\sAM$/);
        expect(TaskTime.range_label("2026-12-01", "2026-12-03", NOW)).toBe("Dec 1 – Today");
        expect(TaskTime.range_label("2026-12-03", "2026-12-03", NOW)).toBe("Today");
    });
});
