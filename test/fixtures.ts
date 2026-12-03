import type { TaskDocument, TaskOp } from "../src/task-model.js";
import { TaskModel } from "../src/task-model.js";

/** A moment in Shanghai, where the tests run: Thursday, December 3, 2026, 10:00. */
export const NOW = new Date("2026-12-03T10:00:00+08:00");

/**
 * @param list_ops - changes to apply to an empty document, in order
 * @returns the document they make
 */
export function build(list_ops: TaskOp[]): TaskDocument {
    return list_ops.reduce((document: TaskDocument, op: TaskOp) => TaskModel.apply(document, op, NOW), TaskModel.empty());
}

/**
 * @param id - the task's id
 * @param fields - the rest of the change
 * @returns an add_task change at the end of its siblings
 */
export function add_task(id: string, fields: Partial<Extract<TaskOp, { kind: "add_task" }>> = {}): TaskOp {
    return {
        kind: "add_task",
        id,
        group_id: "work",
        parent_id: null,
        title: id,
        notes: "",
        start: null,
        due: null,
        index: null,
        ...fields,
    };
}

/** Two groups, Work and Home, and a small tree of tasks in Work. */
export function sample(): TaskDocument {
    return build([
        { kind: "add_group", id: "work", title: "Work", color: "blue", index: null },
        { kind: "add_group", id: "home", title: "Home", color: "green", index: null },
        add_task("report", { title: "Write the report", due: "2026-12-03" }),
        add_task("outline", { parent_id: "report", title: "Outline" }),
        add_task("draft", { parent_id: "report", title: "Draft", due: "2026-12-02T18:00" }),
        add_task("figures", { parent_id: "draft", title: "Figures" }),
        add_task("review", { title: "Review", start: "2026-12-07T09:00", due: "2026-12-07T11:00" }),
        add_task("plants", { group_id: "home", title: "Water the plants", due: "2026-12-05" }),
    ]);
}
