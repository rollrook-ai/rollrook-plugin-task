import type { TaskFilterKind } from "../task-filter.js";
import { TaskFilter } from "../task-filter.js";
import { TaskModel } from "../task-model.js";
import type { TaskBoard } from "./task-board.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";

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
        const element = Dom.element("div", "segmented");
        element.setAttribute("role", "tablist");
        element.setAttribute("aria-label", "Filter");
        const thumb = Dom.element("span", "segmented-thumb");
        element.append(thumb);
        const map_buttons = new Map<TaskFilterKind, HTMLButtonElement>();
        for (const kind of TaskFilter.LIST_KINDS) {
            const button = Dom.element("button", "segment", TaskFilter.map_titles[kind]);
            button.type = "button";
            button.setAttribute("role", "tab");
            button.addEventListener("click", () => board.show_filter(kind));
            map_buttons.set(kind, button);
            element.append(button);
        }
        let has_placed = false;
        const render = (): void => {
            for (const [kind, button] of map_buttons) {
                button.setAttribute("aria-selected", String(kind === board.filter));
            }
            const current = map_buttons.get(board.filter);
            if (current === undefined || current.offsetWidth === 0) {
                return;
            }
            thumb.classList.toggle("is-placed", has_placed);
            thumb.style.width = `${current.offsetWidth}px`;
            thumb.style.transform = `translateX(${current.offsetLeft}px)`;
            has_placed = true;
        };
        new ResizeObserver(() => render()).observe(element);
        return { element, render };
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
     * A button showing the group, opening a menu of every group.
     *
     * @param board - the view's state and actions
     * @param on_new_group - asks for a new group's name
     * @returns the button and a function that draws it
     */
    static group_picker(board: TaskBoard, on_new_group: () => void): { element: HTMLElement; render: () => void } {
        const button = Dom.element("button", "group-picker");
        button.type = "button";
        button.setAttribute("aria-haspopup", "menu");
        button.title = "Choose a group";
        button.addEventListener("click", () => {
            const list_groups = TaskModel.groups(board.document);
            Menu.open({ element: button }, [
                {
                    kind: "item",
                    label: "All tasks",
                    icon: Icons.INBOX,
                    is_checked: board.scope.kind === "everywhere",
                    action: () => board.show_scope({ kind: "everywhere" }),
                },
                { kind: "separator" },
                ...list_groups.map((group) => ({
                    kind: "item" as const,
                    label: group.title,
                    color: TaskModel.map_group_colors[group.color],
                    is_checked: board.scope.kind === "group" && board.scope.group_id === group.id,
                    action: () => board.show_scope({ kind: "group", group_id: group.id }),
                })),
                ...(list_groups.length > 0 ? [{ kind: "separator" as const }] : []),
                { kind: "item", label: "New group…", icon: Icons.PLUS, action: on_new_group },
            ]);
        });
        const render = (): void => {
            const group = board.scope_group();
            const mark = group === undefined ? Dom.icon(Icons.INBOX, "picker-icon") : Dom.dot(TaskModel.map_group_colors[group.color]);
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
                ? "Add a group to start"
                : board.scope.kind === "everywhere" ? `Add a task to ${group.title}` : "Add a task";
            form.style.setProperty("--dot", group === undefined ? "transparent" : TaskModel.map_group_colors[group.color]);
        };
        return { element: form, render };
    }
}
