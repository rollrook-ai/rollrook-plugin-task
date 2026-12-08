import type { TaskFilterKind } from "../task-filter.js";
import { TaskFilter } from "../task-filter.js";
import type { WindowGroup } from "@rollrook-ai/sdk";
import type { TaskGroup } from "../task-model.js";
import { TaskModel } from "../task-model.js";
import type { TaskBoard } from "./task-board.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";
import type { MenuEntry } from "./menu.js";
import { Segmented } from "./segmented.js";

/** The controls above a list: the filter, the group picker and the quick add field. */
export class ListControls {
    static readonly map_filter_icons: Record<TaskFilterKind, string> = {
        all: Icons.LIST,
        today: Icons.SUN,
        upcoming: Icons.CALENDAR_DAYS,
        overdue: Icons.ALERT,
        completed: Icons.CIRCLE_CHECK,
    };

    /**
     * A segmented control of the filters, its selection sliding between them.
     *
     * @param board - the view's state and actions
     * @returns the control and a function that draws it
     */
    static segmented(board: TaskBoard): { element: HTMLElement; render: () => void } {
        const control = new Segmented({
            label: "Filter",
            list_choices: TaskFilter.LIST_KINDS.map((kind: TaskFilterKind) => ({ key: kind, label: TaskFilter.map_titles[kind] })),
            class_name: "segmented",
            on_select: (key: string) => {
                if (TaskFilter.is_kind(key)) {
                    board.show_filter(key);
                }
            },
        });
        return { element: control.element, render: () => control.show(board.filter) };
    }

    /**
     * A button showing the filter, opening a menu of them.
     *
     * @param board - the view's state and actions
     * @returns the button and a function that draws it
     */
    static filter_button(board: TaskBoard): { element: HTMLElement; render: () => void } {
        const button = Dom.element("button", "toolbar-button filter-button");
        button.type = "button";
        button.setAttribute("aria-haspopup", "menu");
        button.addEventListener("click", () => {
            Menu.open({ element: button }, TaskFilter.LIST_KINDS.map((kind: TaskFilterKind) => ({
                kind: "item" as const,
                label: TaskFilter.map_titles[kind],
                icon: ListControls.map_filter_icons[kind],
                is_checked: kind === board.filter,
                action: () => board.show_filter(kind),
            })));
        });
        const render = (): void => {
            button.title = `Showing ${TaskFilter.map_titles[board.filter].toLocaleLowerCase()}`;
            button.replaceChildren(
                Dom.icon(ListControls.map_filter_icons[board.filter], "toolbar-icon"),
                Dom.element("span", "", TaskFilter.map_titles[board.filter]),
                Dom.icon(Icons.CHEVRON_DOWN, "toolbar-chevron"),
            );
        };
        return { element: button, render };
    }

    /**
     * The lists to choose from: under "Window groups" each window group,
     * whether or not its list exists yet, and under "My lists" the user's own
     * lists; without window groups, the lists alone.
     *
     * @param board - the view's state and actions
     * @param checked_id - the list to check, or null
     * @param on_list - called with the list chosen
     * @param on_window_group - called with the window group chosen
     * @returns the menu's entries
     */
    static list_entries(
        board: TaskBoard,
        checked_id: string | null,
        on_list: (group_id: string) => void,
        on_window_group: (window_group: WindowGroup) => void,
    ): MenuEntry[] {
        const list_window_groups = board.window_groups();
        const list_user_entries: MenuEntry[] = TaskModel.user_groups(board.document).map((group: TaskGroup) => ({
            kind: "item",
            label: group.title,
            icon: Icons.LIST,
            is_checked: group.id === checked_id,
            action: () => on_list(group.id),
        }));
        if (list_window_groups.length === 0) {
            return list_user_entries;
        }
        return [
            { kind: "heading", label: "Window groups" },
            ...list_window_groups.map((window_group: WindowGroup): MenuEntry => ({
                kind: "item",
                label: window_group.name,
                icon: Icons.WINDOW,
                is_checked: TaskModel.window_group_list(board.document, window_group.id)?.id === checked_id,
                action: () => on_window_group(window_group),
            })),
            ...(list_user_entries.length === 0 ? [] : [{ kind: "heading" as const, label: "My lists" }, ...list_user_entries]),
        ];
    }

    /**
     * @param group - a list, or undefined for every task
     * @returns the icon it shows with: a window for a window group's list
     */
    static scope_icon(group: TaskGroup | undefined): string {
        if (group === undefined) {
            return Icons.INBOX;
        }
        return group.window_group_id === null ? Icons.LIST : Icons.WINDOW;
    }

    /**
     * A button showing the list, opening a menu of every list and window group.
     *
     * @param board - the view's state and actions
     * @param on_new_group - asks for a new list's name
     * @returns the button and a function that draws it
     */
    static group_picker(board: TaskBoard, on_new_group: () => void): { element: HTMLElement; render: () => void } {
        const button = Dom.element("button", "group-picker");
        button.type = "button";
        button.setAttribute("aria-haspopup", "menu");
        button.title = "Choose a list";
        button.addEventListener("click", () => {
            const list_entries = ListControls.list_entries(
                board,
                board.scope.kind === "group" ? board.scope.group_id : null,
                (group_id: string) => board.show_scope({ kind: "group", group_id }),
                (window_group: WindowGroup) => board.show_window_group(window_group),
            );
            Menu.open({ element: button }, [
                {
                    kind: "item",
                    label: "All tasks",
                    icon: Icons.INBOX,
                    is_checked: board.scope.kind === "everywhere",
                    action: () => board.show_scope({ kind: "everywhere" }),
                },
                { kind: "separator" },
                ...list_entries,
                ...(list_entries.length > 0 ? [{ kind: "separator" as const }] : []),
                { kind: "item", label: "New list…", icon: Icons.PLUS, action: on_new_group },
            ]);
        });
        const render = (): void => {
            const mark = Dom.icon(ListControls.scope_icon(board.scope_group()), "picker-icon");
            button.replaceChildren(mark, Dom.element("span", "picker-title", board.scope_title()), Dom.icon(Icons.CHEVRON_DOWN, "picker-chevron"));
        };
        return { element: button, render };
    }

    /**
     * The field that adds a task to the shown group as the user presses Return.
     *
     * @param board - the view's state and actions
     * @returns the field and a function that draws it
     */
    static quick_add(board: TaskBoard): { element: HTMLElement; render: () => void } {
        const form = Dom.element("form", "quick-add");
        const input = Dom.element("input");
        input.type = "text";
        input.autocomplete = "off";
        input.setAttribute("aria-label", "Add a task");
        form.append(Dom.icon(Icons.PLUS, "add-icon"), input);
        form.addEventListener("submit", (event: SubmitEvent) => {
            event.preventDefault();
            const title = input.value.trim();
            if (title !== "" && board.add_task(title, null) !== undefined) {
                input.value = "";
            }
        });
        input.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                input.value = "";
                input.blur();
            }
        });
        const render = (): void => {
            const group_id = board.target_group_id();
            const group = group_id === undefined ? undefined : TaskModel.group(board.document, group_id);
            input.disabled = group === undefined;
            input.placeholder = group === undefined
                ? "Add a list to start"
                : board.scope.kind === "everywhere" ? `Add a task to ${group.title}` : "Add a task";
        };
        return { element: form, render };
    }
}
