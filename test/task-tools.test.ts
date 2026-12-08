import type { JsonObject, ToolResult, WindowGroup } from "@rollrook-ai/sdk";
import { InvalidParamsError } from "@rollrook-ai/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import manifest from "../rollrook-plugin.json";
import { TaskError } from "../src/task-error.js";
import type { TaskDocument, TaskOp } from "../src/task-model.js";
import { TaskModel } from "../src/task-model.js";
import type { TaskRepository } from "../src/task-tools.js";
import { TaskTools } from "../src/task-tools.js";
import { NOW, sample } from "./fixtures.js";

class MemoryRepository implements TaskRepository {
    current: TaskDocument;
    default_group: string | null = null;
    list_window_groups: WindowGroup[] = [];

    constructor(document: TaskDocument) {
        this.current = document;
    }

    document(): TaskDocument {
        return this.current;
    }

    async apply(op: TaskOp): Promise<TaskDocument> {
        this.current = TaskModel.apply(this.current, op, NOW);
        return this.current;
    }

    default_group_id(): string | null {
        return this.default_group;
    }

    now(): Date {
        return NOW;
    }

    window_groups(): WindowGroup[] {
        return this.list_window_groups;
    }
}

let repository = new MemoryRepository(sample());
let tools = new TaskTools(repository);

const undo = async (result: ToolResult): Promise<ToolResult> => {
    if (result.undo === undefined) {
        throw new Error("no undo");
    }
    return tools.run(result.undo.tool, result.undo.input);
};

const record = (value: unknown): JsonObject => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("not an object");
    }
    return value as JsonObject;
};

beforeEach(() => {
    repository = new MemoryRepository(sample());
    tools = new TaskTools(repository);
});

describe("TaskTools", () => {
    it("gives every tool a summary", async () => {
        expect((await tools.run("list_groups", {})).summary).toBe("Looked at 2 groups");
        expect((await tools.run("list_tasks", { group: "home" })).summary).toBe("Found 1 task in Home");
    });

    it("matches the tools the manifest declares", () => {
        const list_declared = manifest.contributes.raven.tools;
        expect(list_declared.map((tool) => tool.name).sort()).toEqual([...TaskTools.LIST_TOOLS].sort());
        expect(list_declared.filter((tool) => "confirm" in tool && tool.confirm === true).map((tool) => tool.name).sort())
            .toEqual([...TaskTools.LIST_CONFIRMED_TOOLS].sort());
    });

    it("lists groups with their counts and the time", async () => {
        const result = await tools.run("list_groups", {});
        expect(result).toMatchObject({
            now: "2026-12-03T10:00:00+08:00",
            time_zone: "Asia/Shanghai",
            default_group_id: null,
            groups: [
                { id: "work", title: "Work", window_group: null, open_count: 5, done_count: 0 },
                { id: "home", title: "Home", window_group: null, open_count: 1, done_count: 0 },
            ],
            window_groups_without_list: [],
        });
    });

    it("lists tasks in tree order by group, text, due range, parent and state", async () => {
        const titles = async (input: JsonObject): Promise<unknown[]> => {
            const result = await tools.run("list_tasks", input);
            return Array.isArray(result["tasks"]) ? result["tasks"].map((task) => record(task)["id"]) : [];
        };
        expect(await titles({})).toEqual(["report", "outline", "draft", "figures", "review", "plants"]);
        expect(await titles({ group: "home" })).toEqual(["plants"]);
        expect(await titles({ text: "FIG" })).toEqual(["figures"]);
        expect(await titles({ due_from: "2026-12-03", due_to: "2026-12-05" })).toEqual(["report", "plants"]);
        expect(await titles({ due_to: "2026-12-02" })).toEqual(["draft"]);
        expect(await titles({ parent: "report" })).toEqual(["outline", "draft"]);
        expect(await titles({ parent: "none", group: "work" })).toEqual(["report", "review"]);
        await tools.run("update_task", { id: "outline", done: true });
        expect(await titles({ parent: "report" })).toEqual(["draft"]);
        expect(await titles({ parent: "report", include_done: true })).toEqual(["outline", "draft"]);
        await tools.run("update_task", { id: "review", status: "blocked" });
        expect(await titles({ status: "blocked" })).toEqual(["review"]);
        expect(await titles({ status: "done" })).toEqual(["outline"]);
        await expect(tools.run("list_tasks", { status: "waiting" })).rejects.toBeInstanceOf(InvalidParamsError);
        const list_drafts = (await tools.run("list_tasks", { text: "draft" }))["tasks"];
        expect(Array.isArray(list_drafts) ? list_drafts[0] : undefined).toMatchObject({ overdue: true, parent: { id: "report", title: "Write the report" }, subtask_count: 1 });
    });

    it("adds a task in the named group and undoes it", async () => {
        const result = await tools.run("add_task", { title: "Call the bank", group: "Home", due: "2026-12-04T09:30", notes: "About the card" });
        const task = record(result["task"]);
        expect(task).toMatchObject({ title: "Call the bank", group: { id: "home" }, due: "2026-12-04T09:30:00+08:00", notes: "About the card" });
        expect(result.undo).toEqual({ tool: "delete_task", input: { id: task["id"] ?? null } });
        expect(result.summary).toBe("Added “Call the bank” to Home");
        await undo(result);
        expect(TaskModel.task(repository.current, String(task["id"]))).toBeUndefined();
    });

    it("adds a subtask under its parent, in the parent's group", async () => {
        const result = await tools.run("add_task", { title: "Tables", parent: "draft" });
        expect(result.summary).toBe("Added “Tables” to “Draft”");
        expect(record(result["task"])).toMatchObject({ group: { id: "work" }, parent: { id: "draft" } });
        await expect(tools.run("add_task", { title: "Tables", parent: "draft", group: "home" })).rejects.toBeInstanceOf(InvalidParamsError);
    });

    it("asks for a group rather than guess, unless a default is set or only one exists", async () => {
        await expect(tools.run("add_task", { title: "Somewhere" })).rejects.toThrow("say which group: Work, Home");
        repository.default_group = "home";
        expect(record((await tools.run("add_task", { title: "Somewhere" }))["task"])).toMatchObject({ group: { id: "home" } });
        await expect(tools.run("add_task", { title: "Nowhere", group: "Garden" })).rejects.toThrow("there is no group Garden; the groups are Work, Home");
    });

    it("refuses bad times and missing titles as bad input", async () => {
        await expect(tools.run("add_task", { title: "x", group: "work", due: "friday" })).rejects.toBeInstanceOf(InvalidParamsError);
        await expect(tools.run("add_task", { group: "work" })).rejects.toBeInstanceOf(InvalidParamsError);
        await expect(tools.run("update_task", { id: "report" })).rejects.toBeInstanceOf(InvalidParamsError);
        await expect(tools.run("update_task", { id: "nope", title: "x" })).rejects.toBeInstanceOf(TaskError);
    });

    it("updates fields, marks done, and undoes back to what was", async () => {
        const result = await tools.run("update_task", { id: "report", title: "Write the final report", due: null, done: true, notes: "Send to Ana" });
        expect(record(result["task"])).toMatchObject({ title: "Write the final report", due: null, status: "done", done_at: "2026-12-03T10:00:00+08:00", notes: "Send to Ana" });
        expect(result.undo).toEqual({
            tool: "update_task",
            input: { id: "report", title: "Write the report", notes: "", due: "2026-12-03", status: "todo" },
        });
        expect(result.summary).toBe("Updated “Write the final report”");
        expect((await tools.run("update_task", { id: "plants", done: true })).summary).toBe("Completed “Water the plants”");
        expect((await tools.run("update_task", { id: "plants", due: "2026-12-06T09:00" })).summary).toBe("Set “Water the plants” due Sun, Dec 6, 9:00 AM");
        await undo(result);
        expect(TaskModel.task(repository.current, "report")).toMatchObject({ title: "Write the report", due: "2026-12-03", status: "todo", done_at: null, notes: "" });
    });

    it("sets a status, reports it, and undoes it", async () => {
        const started = await tools.run("update_task", { id: "review", status: "in_progress" });
        expect(started.summary).toBe("Started “Review”");
        expect(record(started["task"])).toMatchObject({ status: "in_progress", done_at: null });
        expect(started.undo).toEqual({ tool: "update_task", input: { id: "review", status: "todo" } });
        expect((await tools.run("update_task", { id: "review", status: "blocked" })).summary).toBe("Marked “Review” blocked");
        expect((await tools.run("update_task", { id: "review", status: "todo" })).summary).toBe("Marked “Review” to do");
        expect((await tools.run("update_task", { id: "review", done: true })).summary).toBe("Completed “Review”");
        expect((await tools.run("update_task", { id: "review", done: false })).summary).toBe("Reopened “Review”");
        await expect(tools.run("update_task", { id: "review", status: "later" })).rejects.toBeInstanceOf(InvalidParamsError);
        const added = await tools.run("add_task", { title: "Fix the build", group: "work", status: "blocked" });
        expect(record(added["task"])).toMatchObject({ status: "blocked" });
        const added_done = await tools.run("add_task", { title: "Ship it", group: "work", done: true });
        expect(record(added_done["task"])).toMatchObject({ status: "done", done_at: "2026-12-03T10:00:00+08:00" });
    });

    it("moves a task to another group or parent and undoes the move", async () => {
        const result = await tools.run("update_task", { id: "outline", group: "home" });
        expect(TaskModel.task(repository.current, "outline")).toMatchObject({ group_id: "home", parent_id: null });
        expect(result.undo).toEqual({ tool: "update_task", input: { id: "outline", group: "work", parent: "report", position: 0 } });
        expect(result.summary).toBe("Moved “Outline” to Home");
        await undo(result);
        expect(TaskModel.task(repository.current, "outline")).toMatchObject({ group_id: "work", parent_id: "report", order: 0 });
        await tools.run("update_task", { id: "plants", parent: "review" });
        expect(TaskModel.task(repository.current, "plants")).toMatchObject({ group_id: "work", parent_id: "review" });
        await expect(tools.run("update_task", { id: "report", parent: "figures" })).rejects.toBeInstanceOf(TaskError);
        expect(TaskModel.task(repository.current, "report")?.parent_id).toBeNull();
    });

    it("adds and updates groups and undoes both", async () => {
        const added = await tools.run("add_group", { title: "Garden" });
        const group = record(added["group"]);
        expect(group).toEqual({ id: expect.any(String), title: "Garden", position: 2, window_group: null, open_count: 0, done_count: 0 });
        await expect(tools.run("add_group", { title: "garden" })).rejects.toThrow("a group called garden exists");
        const updated = await tools.run("update_group", { group: "Garden", title: "Yard", position: 0 });
        expect(record(updated["group"])).toMatchObject({ title: "Yard", position: 0 });
        expect(added.summary).toBe("Added the group “Garden”");
        expect(updated.summary).toBe("Renamed the group “Garden” to “Yard”");
        expect(updated.undo).toEqual({ tool: "update_group", input: { group: group["id"] ?? null, title: "Garden", position: 2 } });
        await undo(updated);
        expect(TaskModel.groups(repository.current).map((candidate) => candidate.title)).toEqual(["Work", "Home", "Garden"]);
        await undo(added);
        expect(TaskModel.groups(repository.current).map((candidate) => candidate.title)).toEqual(["Work", "Home"]);
    });

    it("previews a task's deletion, deletes it with its subtasks and restores them", async () => {
        expect(tools.preview("delete_task", { id: "report" })).toEqual({ summary: "Delete “Write the report” from Work, with its 3 subtasks." });
        expect(tools.preview("delete_task", { id: "plants" })).toEqual({ summary: "Delete “Water the plants” from Home." });
        expect(repository.current.list_tasks).toHaveLength(6);
        const result = await tools.run("delete_task", { id: "report" });
        expect(result["deleted"]).toEqual({ id: "report", title: "Write the report", subtask_count: 3 });
        expect(result.summary).toBe("Deleted “Write the report” and its 3 subtasks");
        expect(repository.current.list_tasks.map((task) => task.id)).toEqual(["review", "plants"]);
        expect(await undo(result)).toEqual({ summary: "Restored “Write the report”", restored: { group_count: 0, task_count: 4 } });
        expect(TaskModel.descendants(repository.current, "report")).toHaveLength(3);
    });

    it("previews a group's deletion, deletes it with its tasks and restores it", async () => {
        expect(tools.preview("delete_group", { group: "Work" })).toEqual({ summary: "Delete the group “Work” and its 5 tasks." });
        await tools.run("add_group", { title: "Empty" });
        expect(tools.preview("delete_group", { group: "Empty" })).toEqual({ summary: "Delete the empty group “Empty”." });
        const result = await tools.run("delete_group", { group: "work" });
        expect(result["deleted"]).toEqual({ id: "work", title: "Work", task_count: 5 });
        expect(result.summary).toBe("Deleted the group “Work” and its 5 tasks");
        await undo(result);
        expect(TaskModel.groups(repository.current).map((group) => group.id)).toEqual(["work", "home", expect.any(String)]);
        expect(repository.current.list_tasks).toHaveLength(6);
        expect(() => tools.preview("add_task", {})).toThrow(InvalidParamsError);
    });

    describe("with window groups", () => {
        const design = { id: "wg1", name: "Design" };
        const launch = { id: "wg2", name: "Launch" };
        const in_design = { conversation_id: "c1", group: design };

        beforeEach(() => {
            repository.list_window_groups = [design, launch];
        });

        it("lists each list with its window group, and the window groups without a list", async () => {
            await tools.run("add_task", { title: "Mock the page" }, in_design);
            const result = await tools.run("list_groups", {});
            expect(result["groups"]).toEqual([
                expect.objectContaining({ id: "work", window_group: null }),
                expect.objectContaining({ id: "home", window_group: null }),
                expect.objectContaining({ id: "w_wg1", title: "Design", window_group: { id: "wg1", name: "Design" }, open_count: 1 }),
            ]);
            expect(result["window_groups_without_list"]).toEqual([{ id: "wg2", name: "Launch" }]);
        });

        it("files a task into the conversation's window group, making its list", async () => {
            const result = await tools.run("add_task", { title: "Mock the page" }, in_design);
            expect(record(result["task"])).toMatchObject({ group: { id: "w_wg1", title: "Design" } });
            expect(result.summary).toBe("Added “Mock the page” to Design");
            await tools.run("add_task", { title: "Pick fonts" }, in_design);
            expect(repository.current.list_groups.filter((group) => group.window_group_id === "wg1")).toHaveLength(1);
            expect(TaskModel.children(repository.current, "w_wg1", null).map((task) => task.title)).toEqual(["Mock the page", "Pick fonts"]);
        });

        it("files into a window group the store has not heard of when the request names it", async () => {
            const result = await tools.run("add_task", { title: "Sketch" }, { conversation_id: null, group: { id: "wg9", name: "New" } });
            expect(record(result["task"])).toMatchObject({ group: { id: "w_wg9", title: "New" } });
        });

        it("lets a named group or a parent win over the conversation's window group", async () => {
            expect(record((await tools.run("add_task", { title: "Call", group: "Home" }, in_design))["task"])).toMatchObject({ group: { id: "home" } });
            expect(record((await tools.run("add_task", { title: "Tables", parent: "draft" }, in_design))["task"])).toMatchObject({ group: { id: "work" } });
            expect(TaskModel.window_group_list(repository.current, "wg1")).toBeUndefined();
        });

        it("names a window group by its name or id, in add_task, list_tasks and update_task", async () => {
            expect(record((await tools.run("add_task", { title: "Ship", group: "launch" }))["task"])).toMatchObject({ group: { id: "w_wg2" } });
            expect(record((await tools.run("add_task", { title: "Brief", group: "wg1" }))["task"])).toMatchObject({ group: { id: "w_wg1" } });
            expect((await tools.run("list_tasks", { group: "Launch" })).summary).toBe("Found 1 task in Launch");
            expect((await tools.run("list_tasks", { group: "wg2" })).summary).toBe("Found 1 task in Launch");
            await tools.run("update_task", { id: "plants", group: "Design" });
            expect(TaskModel.task(repository.current, "plants")?.group_id).toBe("w_wg1");
            await expect(tools.run("add_task", { title: "x", group: "Garden" })).rejects.toThrow("the groups are Work, Home, Launch, Design");
        });

        it("reads a window group without a list as empty, without making one", async () => {
            expect((await tools.run("list_tasks", { group: "Design" })).summary).toBe("Found 0 tasks in Design");
            expect(TaskModel.window_group_list(repository.current, "wg1")).toBeUndefined();
        });

        it("falls back to the only user list outside a window group", async () => {
            await tools.run("delete_group", { group: "home" });
            await tools.run("add_task", { title: "Mock" }, in_design);
            expect(record((await tools.run("add_task", { title: "Anywhere" }))["task"])).toMatchObject({ group: { id: "work" } });
        });

        it("refuses to rename a window group's list", async () => {
            await tools.run("add_task", { title: "Mock" }, in_design);
            await expect(tools.run("update_group", { group: "Design", title: "Mine" })).rejects.toBeInstanceOf(TaskError);
        });
    });
});
