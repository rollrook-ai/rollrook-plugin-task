import { describe, expect, it } from "vitest";
import { GroupSummary } from "../src/group-summary.js";
import type { TaskDocument } from "../src/task-model.js";
import { TaskModel } from "../src/task-model.js";
import { NOW, add_task, build } from "./fixtures.js";

const DESIGN = { id: "wg1", name: "Design" };
const LAUNCH = { id: "wg2", name: "Launch" };
const IDLE = { id: "wg3", name: "Idle" };

/** Design's list, as of Thursday, December 3, 2026, 10:00, holding tasks due at every distance. */
function design_board(): TaskDocument {
    return build([
        { kind: "add_group", id: "home", title: "Home", index: null },
        { kind: "open_window_group", window_group: DESIGN },
        { kind: "open_window_group", window_group: IDLE },
        add_task("plain", { group_id: "w_wg1", title: "Pick fonts" }),
        add_task("later", { group_id: "w_wg1", title: "Ship", due: "2026-12-04T09:00" }),
        add_task("old", { group_id: "w_wg1", title: "Brief", due: "2026-12-01" }),
        add_task("today", { group_id: "w_wg1", title: "Review", due: "2026-12-03T15:00" }),
        add_task("step", { group_id: "w_wg1", parent_id: "plain", title: "Compare serifs" }),
        add_task("late", { group_id: "w_wg1", title: "Mock the page", due: "2026-12-03T09:00" }),
        add_task("friday", { group_id: "w_wg1", title: "Present", due: "2026-12-04" }),
        add_task("done", { group_id: "w_wg1", title: "Kickoff", due: "2026-12-01" }),
        { kind: "update_task", id: "done", changes: { status: "done" } },
        add_task("chores", { group_id: "home", title: "Water the plants", due: "2026-12-01" }),
    ]);
}

describe("GroupSummary", () => {
    it("counts open, due today and overdue tasks, leaving out a count of 0", () => {
        expect(GroupSummary.group_stats(design_board(), "w_wg1", NOW)).toEqual([
            { id: "open", icon: "circle", count: 7, label: "7 open tasks" },
            { id: "today", icon: "calendar", count: 1, label: "1 due today" },
            { id: "overdue", icon: "clock", count: 2, label: "2 overdue", tone: "caution" },
        ]);
        expect(GroupSummary.group_stats(design_board(), "w_wg3", NOW)).toEqual([]);
    });

    it("publishes for every window group whose list exists, and only those", () => {
        const map_stats = GroupSummary.stats(design_board(), [DESIGN, LAUNCH, IDLE], NOW);
        expect(Object.keys(map_stats)).toEqual(["wg1", "wg3"]);
        expect(map_stats["wg3"]).toEqual([]);
        expect(Object.keys(GroupSummary.tickers(design_board(), [LAUNCH], NOW))).toEqual([]);
    });

    it("orders the ticker overdue first, then today, then coming, then undated in the list's order", () => {
        const list_items = GroupSummary.ticker(design_board(), "w_wg1", NOW);
        expect(list_items.map((item) => item.id)).toEqual(["old", "late", "today", "friday", "later", "plain", "step"]);
        expect(list_items[0]).toEqual({ id: "old", text: "Brief", detail: "Overdue · Dec 1", tone: "caution" });
        expect(list_items[1]).toEqual({ id: "late", text: "Mock the page", detail: "Overdue · Today 9:00 AM", tone: "caution" });
        expect(list_items[2]).toEqual({ id: "today", text: "Review", detail: "Today 3:00 PM" });
        expect(list_items[3]).toEqual({ id: "friday", text: "Present", detail: "Tomorrow" });
        expect(list_items[5]).toEqual({ id: "plain", text: "Pick fonts" });
    });

    it("keeps at most 20 ticker items", () => {
        let document = design_board();
        for (let index = 0; index < 30; index += 1) {
            document = TaskModel.apply(document, add_task(`extra${index}`, { group_id: "w_wg1" }), NOW);
        }
        expect(GroupSummary.ticker(document, "w_wg1", NOW)).toHaveLength(20);
    });
});
