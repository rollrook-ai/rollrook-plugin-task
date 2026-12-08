import { GroupsApi } from "@rollrook-ai/sdk";
import type { GroupStat, TickerItem, WindowGroup } from "@rollrook-ai/sdk";
import type { Task, TaskDocument } from "./task-model.js";
import { TaskModel } from "./task-model.js";
import { TaskTime } from "./task-time.js";

/**
 * What a window group's list shows on RollRook's window groups: counts in
 * the group's sidebar row (open, due today, overdue) and a ticker in its tab
 * bar of the tasks not done, what needs attention first.
 */
export class GroupSummary {
    static readonly OPEN_STAT_ID = "open";

    static readonly TODAY_STAT_ID = "today";

    static readonly OVERDUE_STAT_ID = "overdue";

    static readonly OPEN_ICON = "circle";

    static readonly TODAY_ICON = "calendar";

    static readonly OVERDUE_ICON = "clock";

    /**
     * @param document - the tasks
     * @param list_window_groups - the window groups there are
     * @param now - the current moment
     * @returns each window group's stats by its id, for the groups whose list exists
     */
    static stats(document: TaskDocument, list_window_groups: readonly WindowGroup[], now: Date): Record<string, GroupStat[]> {
        const map_stats: Record<string, GroupStat[]> = {};
        for (const window_group of list_window_groups) {
            const group = TaskModel.window_group_list(document, window_group.id);
            if (group !== undefined) {
                map_stats[window_group.id] = GroupSummary.group_stats(document, group.id, now);
            }
        }
        return map_stats;
    }

    /**
     * @param document - the tasks
     * @param list_window_groups - the window groups there are
     * @param now - the current moment
     * @returns each window group's ticker by its id, for the groups whose list exists
     */
    static tickers(document: TaskDocument, list_window_groups: readonly WindowGroup[], now: Date): Record<string, TickerItem[]> {
        const map_tickers: Record<string, TickerItem[]> = {};
        for (const window_group of list_window_groups) {
            const group = TaskModel.window_group_list(document, window_group.id);
            if (group !== undefined) {
                map_tickers[window_group.id] = GroupSummary.ticker(document, group.id, now);
            }
        }
        return map_tickers;
    }

    /**
     * A list's counts, a count of 0 left out.
     *
     * @param document - the tasks
     * @param group_id - the list
     * @param now - the current moment
     * @returns its open tasks, those due today and those overdue
     */
    static group_stats(document: TaskDocument, group_id: string, now: Date): GroupStat[] {
        const list_open = GroupSummary.open_tasks(document, group_id);
        const today = TaskTime.day_key(now);
        const overdue_count = list_open.filter((task: Task) => GroupSummary.is_overdue(task, now)).length;
        const today_count = list_open.filter(
            (task: Task) => task.due !== null && !TaskTime.is_past(task.due, now) && TaskTime.day_of(task.due) === today,
        ).length;
        const list_stats: GroupStat[] = [
            {
                id: GroupSummary.OPEN_STAT_ID,
                icon: GroupSummary.OPEN_ICON,
                count: list_open.length,
                label: `${list_open.length} open ${list_open.length === 1 ? "task" : "tasks"}`,
            },
            {
                id: GroupSummary.TODAY_STAT_ID,
                icon: GroupSummary.TODAY_ICON,
                count: today_count,
                label: `${today_count} due today`,
            },
            {
                id: GroupSummary.OVERDUE_STAT_ID,
                icon: GroupSummary.OVERDUE_ICON,
                count: overdue_count,
                label: `${overdue_count} overdue`,
                tone: "caution",
            },
        ];
        return list_stats.filter((stat: GroupStat) => stat.count > 0);
    }

    /**
     * A list's tasks not done, at most 20: overdue first, the oldest first,
     * then due today, then coming by due, then those without a due in the
     * list's order.
     *
     * @param document - the tasks
     * @param group_id - the list
     * @param now - the current moment
     * @returns the ticker's items, each named by its task's id
     */
    static ticker(document: TaskDocument, group_id: string, now: Date): TickerItem[] {
        const list_tree = GroupSummary.tree(document, group_id, null).filter((task: Task) => !TaskModel.is_done(task));
        const list_dated = list_tree
            .filter((task: Task) => task.due !== null)
            .sort((first: Task, second: Task) => TaskTime.compare(first.due ?? "", second.due ?? ""));
        const list_undated = list_tree.filter((task: Task) => task.due === null);
        return [...list_dated, ...list_undated]
            .slice(0, GroupsApi.TICKER_ITEM_LIMIT)
            .map((task: Task) => GroupSummary.ticker_item(task, now));
    }

    private static ticker_item(task: Task, now: Date): TickerItem {
        const item: TickerItem = {
            id: task.id,
            text: GroupSummary.clipped(task.title, GroupsApi.TICKER_TEXT_MAX_LENGTH),
        };
        if (task.due !== null) {
            const label = TaskTime.label(task.due, now);
            const is_overdue = GroupSummary.is_overdue(task, now);
            item.detail = GroupSummary.clipped(is_overdue ? `Overdue · ${label}` : label, GroupsApi.TICKER_DETAIL_MAX_LENGTH);
            if (is_overdue) {
                item.tone = "caution";
            }
        }
        return item;
    }

    private static open_tasks(document: TaskDocument, group_id: string): Task[] {
        return document.list_tasks.filter((task: Task) => task.group_id === group_id && !TaskModel.is_done(task));
    }

    private static is_overdue(task: Task, now: Date): boolean {
        return !TaskModel.is_done(task) && task.due !== null && TaskTime.is_past(task.due, now);
    }

    private static tree(document: TaskDocument, group_id: string, parent_id: string | null): Task[] {
        return TaskModel.children(document, group_id, parent_id)
            .flatMap((task: Task) => [task, ...GroupSummary.tree(document, group_id, task.id)]);
    }

    private static clipped(text: string, limit: number): string {
        return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
    }
}
