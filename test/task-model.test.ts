import { describe, expect, it } from "vitest";
import { TaskError } from "../src/task-error.js";
import { TaskModel } from "../src/task-model.js";
import { TaskTime } from "../src/task-time.js";
import { NOW, add_task, build, sample } from "./fixtures.js";

const ids = (list_tasks: Array<{ id: string }>): string[] => list_tasks.map((task) => task.id);

describe("TaskTime", () => {
    it("keeps dates whole and times in the Mac's zone with its offset", () => {
        expect(TaskTime.normalize("2026-12-05")).toBe("2026-12-05");
        expect(TaskTime.normalize("2026-12-05T14:30")).toBe("2026-12-05T14:30:00+08:00");
        expect(TaskTime.normalize("2026-12-05T06:30:00Z")).toBe("2026-12-05T14:30:00+08:00");
        expect(TaskTime.normalize("2026-12-05T14:30:00.000+09:00")).toBe("2026-12-05T13:30:00+08:00");
        expect(() => TaskTime.normalize("next friday")).toThrow(TaskError);
        expect(() => TaskTime.normalize("2026-02-30")).toThrow(TaskError);
    });

    it("counts a whole day as overdue once it has ended, a time once it has passed", () => {
        expect(TaskTime.is_past("2026-12-03", NOW)).toBe(false);
        expect(TaskTime.is_past("2026-12-02", NOW)).toBe(true);
        expect(TaskTime.is_past("2026-12-03T09:59:00+08:00", NOW)).toBe(true);
        expect(TaskTime.is_past("2026-12-03T10:01:00+08:00", NOW)).toBe(false);
    });
});

describe("TaskModel", () => {
    it("starts with one group", () => {
        const document = TaskModel.initial(NOW);
        expect(document.list_groups).toEqual([{ id: expect.any(String), title: "Tasks", order: 0, window_group_id: null }]);
        expect(document.revision).toBe(1);
    });

    it("nests subtasks to any depth, in order", () => {
        const document = sample();
        expect(ids(TaskModel.children(document, "work", null))).toEqual(["report", "review"]);
        expect(ids(TaskModel.children(document, "work", "report"))).toEqual(["outline", "draft"]);
        expect(ids(TaskModel.descendants(document, "report"))).toEqual(["outline", "draft", "figures"]);
        expect(ids(TaskModel.ancestors(document, "figures"))).toEqual(["draft", "report"]);
        expect(TaskModel.task(document, "draft")?.due).toBe("2026-12-02T18:00:00+08:00");
    });

    it("leaves the document it is given unchanged", () => {
        const document = sample();
        const before = JSON.stringify(document);
        TaskModel.apply(document, { kind: "update_task", id: "report", changes: { title: "Changed" } }, NOW);
        expect(JSON.stringify(document)).toBe(before);
    });

    it("puts a subtask in its parent's group whatever group it names", () => {
        const document = TaskModel.apply(sample(), add_task("call", { group_id: "home", parent_id: "review" }), NOW);
        expect(TaskModel.task(document, "call")?.group_id).toBe("work");
    });

    it("inserts at an index and renumbers the siblings", () => {
        const document = TaskModel.apply(sample(), add_task("first", { index: 0 }), NOW);
        expect(ids(TaskModel.children(document, "work", null))).toEqual(["first", "report", "review"]);
        expect(TaskModel.children(document, "work", null).map((task) => task.order)).toEqual([0, 1, 2]);
    });

    it("adds tasks to do and marks done and open again, with the time it was done", () => {
        expect(TaskModel.task(sample(), "outline")).toMatchObject({ status: "todo", done_at: null });
        const done = TaskModel.apply(sample(), { kind: "update_task", id: "outline", changes: { status: "done" } }, NOW);
        expect(TaskModel.task(done, "outline")).toMatchObject({ status: "done", done_at: "2026-12-03T10:00:00+08:00" });
        const open = TaskModel.apply(done, { kind: "update_task", id: "outline", changes: { status: "todo" } }, NOW);
        expect(TaskModel.task(open, "outline")).toMatchObject({ status: "todo", done_at: null });
    });

    it("moves through every status, keeping the done time only while done", () => {
        const later = new Date(NOW.getTime() + 60_000);
        let document = TaskModel.apply(sample(), { kind: "update_task", id: "outline", changes: { status: "in_progress" } }, NOW);
        expect(TaskModel.task(document, "outline")).toMatchObject({ status: "in_progress", done_at: null });
        document = TaskModel.apply(document, { kind: "update_task", id: "outline", changes: { status: "blocked" } }, NOW);
        expect(TaskModel.task(document, "outline")).toMatchObject({ status: "blocked", done_at: null });
        expect(TaskModel.open_count(document, "work")).toBe(5);
        document = TaskModel.apply(document, { kind: "update_task", id: "outline", changes: { status: "done" } }, NOW);
        expect(TaskModel.open_count(document, "work")).toBe(4);
        document = TaskModel.apply(document, { kind: "update_task", id: "outline", changes: { status: "done", title: "Outline it" } }, later);
        expect(TaskModel.task(document, "outline")).toMatchObject({ status: "done", done_at: "2026-12-03T10:00:00+08:00" });
        document = TaskModel.apply(document, { kind: "update_task", id: "outline", changes: { status: "in_progress" } }, later);
        expect(TaskModel.task(document, "outline")).toMatchObject({ status: "in_progress", done_at: null });
    });

    it("refuses a start after the due, but takes a time within a whole due day", () => {
        expect(() => TaskModel.apply(sample(), { kind: "update_task", id: "review", changes: { start: "2026-12-08" } }, NOW)).toThrow("the start comes after the due");
        const document = TaskModel.apply(sample(), { kind: "update_task", id: "report", changes: { start: "2026-12-03T15:00" } }, NOW);
        expect(TaskModel.task(document, "report")?.start).toBe("2026-12-03T15:00:00+08:00");
    });

    it("moves a task with its subtasks to another group and parent", () => {
        const document = TaskModel.apply(sample(), { kind: "move_task", id: "draft", group_id: "home", parent_id: null, index: 0 }, NOW);
        expect(ids(TaskModel.children(document, "home", null))).toEqual(["draft", "plants"]);
        expect(TaskModel.task(document, "figures")).toMatchObject({ group_id: "home", parent_id: "draft" });
        expect(ids(TaskModel.children(document, "work", "report"))).toEqual(["outline"]);
        expect(TaskModel.task(document, "outline")?.order).toBe(0);
    });

    it("moves a task under another, taking that task's group", () => {
        const document = TaskModel.apply(sample(), { kind: "move_task", id: "plants", group_id: "home", parent_id: "review", index: null }, NOW);
        expect(TaskModel.task(document, "plants")).toMatchObject({ group_id: "work", parent_id: "review" });
    });

    it("reorders among siblings", () => {
        const document = TaskModel.apply(sample(), { kind: "move_task", id: "outline", group_id: "work", parent_id: "report", index: 1 }, NOW);
        expect(ids(TaskModel.children(document, "work", "report"))).toEqual(["draft", "outline"]);
    });

    it("refuses to move a task under itself or its subtasks", () => {
        expect(() => TaskModel.apply(sample(), { kind: "move_task", id: "report", group_id: "work", parent_id: "figures", index: null }, NOW)).toThrow(TaskError);
        expect(() => TaskModel.apply(sample(), { kind: "move_task", id: "report", group_id: "work", parent_id: "report", index: null }, NOW)).toThrow(TaskError);
    });

    it("deletes a task with its subtasks into the trash and restores them", () => {
        const deleted = TaskModel.apply(sample(), { kind: "delete_task", id: "draft", trash_id: "x1" }, NOW);
        expect(TaskModel.task(deleted, "draft")).toBeUndefined();
        expect(TaskModel.task(deleted, "figures")).toBeUndefined();
        expect(deleted.list_trash[0]?.list_tasks.map((task) => task.id)).toEqual(["draft", "figures"]);
        const restored = TaskModel.apply(deleted, { kind: "restore", trash_id: "x1" }, NOW);
        expect(ids(TaskModel.children(restored, "work", "report"))).toEqual(["outline", "draft"]);
        expect(TaskModel.task(restored, "figures")?.parent_id).toBe("draft");
        expect(restored.list_trash).toEqual([]);
    });

    it("deletes a group with its tasks and restores both", () => {
        const deleted = TaskModel.apply(sample(), { kind: "delete_group", id: "work", trash_id: "x2" }, NOW);
        expect(ids(TaskModel.groups(deleted))).toEqual(["home"]);
        expect(deleted.list_tasks.map((task) => task.id)).toEqual(["plants"]);
        const restored = TaskModel.apply(deleted, { kind: "restore", trash_id: "x2" }, NOW);
        expect(ids(TaskModel.groups(restored))).toEqual(["work", "home"]);
        expect(TaskModel.descendants(restored, "report")).toHaveLength(3);
    });

    it("renames and reorders groups", () => {
        let document = TaskModel.apply(sample(), { kind: "update_group", id: "home", changes: { title: " Home  life " } }, NOW);
        document = TaskModel.apply(document, { kind: "move_group", id: "home", index: 0 }, NOW);
        expect(TaskModel.groups(document).map((group) => [group.id, group.title, group.order])).toEqual([
            ["home", "Home life", 0],
            ["work", "Work", 1],
        ]);
        expect(() => TaskModel.apply(document, { kind: "update_group", id: "home", changes: { title: "  " } }, NOW)).toThrow("a group needs a title");
    });

    it("finds a group by id or by title, ignoring case", () => {
        const document = sample();
        expect(TaskModel.find_group(document, "home")?.id).toBe("home");
        expect(TaskModel.find_group(document, "WORK")?.id).toBe("work");
        expect(TaskModel.find_group(document, "Garden")).toBeUndefined();
    });
});

describe("TaskModel window groups", () => {
    const design = { id: "wg1", name: "Design" };
    const launch = { id: "wg2", name: "Launch" };

    it("makes a window group's list once, named for it, with the same id in every view", () => {
        let document = TaskModel.apply(sample(), { kind: "open_window_group", window_group: design }, NOW);
        document = TaskModel.apply(document, { kind: "open_window_group", window_group: { id: "wg1", name: "Other" } }, NOW);
        const list = TaskModel.window_group_list(document, "wg1");
        expect(list).toEqual({ id: "w_wg1", title: "Design", order: 2, window_group_id: "wg1" });
        expect(document.list_groups).toHaveLength(3);
        expect(ids(TaskModel.user_groups(document))).toEqual(["work", "home"]);
        expect(TaskModel.first_user_group(document)?.id).toBe("work");
    });

    it("follows renames and keeps a list whose window group is missing until removals count", () => {
        let document = TaskModel.apply(sample(), { kind: "open_window_group", window_group: design }, NOW);
        document = TaskModel.apply(document, { kind: "open_window_group", window_group: launch }, NOW);
        document = TaskModel.apply(document, {
            kind: "sync_window_groups",
            list_window_groups: [{ id: "wg1", name: "  Design  review " }],
            is_removing: false,
        }, NOW);
        expect(TaskModel.window_group_list(document, "wg1")?.title).toBe("Design review");
        expect(TaskModel.window_group_list(document, "wg2")?.title).toBe("Launch");
    });

    it("keeps a removed window group's list with tasks as the user's own, and drops an empty one", () => {
        let document = TaskModel.apply(sample(), { kind: "open_window_group", window_group: design }, NOW);
        document = TaskModel.apply(document, { kind: "open_window_group", window_group: launch }, NOW);
        document = TaskModel.apply(document, add_task("mock", { group_id: "w_wg1", title: "Mock the page" }), NOW);
        document = TaskModel.apply(document, { kind: "sync_window_groups", list_window_groups: [], is_removing: true }, NOW);
        expect(TaskModel.groups(document).map((group) => [group.id, group.title, group.window_group_id, group.order])).toEqual([
            ["work", "Work", null, 0],
            ["home", "Home", null, 1],
            ["w_wg1", "Design", null, 2],
        ]);
        expect(ids(TaskModel.user_groups(document))).toEqual(["work", "home", "w_wg1"]);
        expect(TaskModel.task(document, "mock")?.group_id).toBe("w_wg1");
    });

    it("refuses to rename a window group's list by hand and tells when nothing changed", () => {
        const document = TaskModel.apply(sample(), { kind: "open_window_group", window_group: design }, NOW);
        expect(() => TaskModel.apply(document, { kind: "update_group", id: "w_wg1", changes: { title: "Mine" } }, NOW)).toThrow(TaskError);
        const same = TaskModel.apply(document, { kind: "sync_window_groups", list_window_groups: [design], is_removing: true }, NOW);
        expect(TaskModel.has_same_groups(document, same)).toBe(true);
        const renamed = TaskModel.apply(document, { kind: "sync_window_groups", list_window_groups: [launch], is_removing: false }, NOW);
        expect(TaskModel.has_same_groups(document, renamed)).toBe(true);
        const gone = TaskModel.apply(document, { kind: "sync_window_groups", list_window_groups: [launch], is_removing: true }, NOW);
        expect(TaskModel.has_same_groups(document, gone)).toBe(false);
    });

    it("restores a deleted window group's list with its link", () => {
        let document = TaskModel.apply(sample(), { kind: "open_window_group", window_group: design }, NOW);
        document = TaskModel.apply(document, add_task("mock", { group_id: "w_wg1" }), NOW);
        document = TaskModel.apply(document, { kind: "delete_group", id: "w_wg1", trash_id: "x9" }, NOW);
        expect(TaskModel.window_group_list(document, "wg1")).toBeUndefined();
        document = TaskModel.apply(document, { kind: "restore", trash_id: "x9" }, NOW);
        expect(TaskModel.window_group_list(document, "wg1")?.id).toBe("w_wg1");
        expect(TaskModel.task(document, "mock")?.group_id).toBe("w_wg1");
    });
});
