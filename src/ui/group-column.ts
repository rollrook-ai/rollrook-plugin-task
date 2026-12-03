import type { GroupColor, TaskGroup } from "../task-model.js";
import { TaskModel } from "../task-model.js";
import type { TaskBoard } from "./task-board.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";

/**
 * The page's column of groups: every task first, then each group with its
 * color and open count. A group is renamed in place, recolored, made the
 * default or deleted from its menu, and dragged to reorder; a task dragged
 * onto a group moves there.
 */
export class GroupColumn {
    static readonly map_color_names: Record<GroupColor, string> = {
        blue: "Blue",
        indigo: "Indigo",
        violet: "Violet",
        pink: "Pink",
        red: "Red",
        green: "Green",
        teal: "Teal",
        navy: "Navy",
    };

    private readonly board: TaskBoard;
    private readonly everywhere = Dom.element("button", "nav-item");
    private readonly list = Dom.element("div", "group-list");
    private readonly new_group = Dom.element("button", "new-group");
    private readonly map_items = new Map<string, HTMLElement>();
    private renaming_id: string | null = null;
    private dragged_group_id: string | null = null;

    /**
     * @param board - the view's state and actions
     * @param column - the element the column draws in
     */
    constructor(board: TaskBoard, column: HTMLElement) {
        this.board = board;
        column.classList.add("group-column");
        this.everywhere.type = "button";
        this.everywhere.addEventListener("click", () => this.board.show_scope({ kind: "everywhere" }));
        this.list.setAttribute("role", "list");
        this.new_group.type = "button";
        this.new_group.append(Dom.icon(Icons.PLUS, "nav-icon"), Dom.element("span", "", "New group"));
        this.new_group.addEventListener("click", () => this.create_group());
        const scroller = Dom.element("nav", "group-scroller");
        scroller.append(this.everywhere, Dom.element("div", "nav-separator"), this.list);
        column.append(scroller, this.new_group);
    }

    /** Draw the groups and mark the shown one. */
    render(): void {
        const document = this.board.document;
        const open_total = document.list_tasks.filter((task) => !task.is_done).length;
        this.everywhere.replaceChildren(
            Dom.icon(Icons.INBOX, "nav-icon"),
            Dom.element("span", "nav-title", "All tasks"),
            Dom.element("span", "nav-count", open_total === 0 ? "" : String(open_total)),
        );
        this.everywhere.classList.toggle("is-current", this.board.scope.kind === "everywhere");
        const list_groups = TaskModel.groups(document);
        const set_ids = new Set(list_groups.map((group: TaskGroup) => group.id));
        for (const [id, item] of [...this.map_items]) {
            if (!set_ids.has(id)) {
                this.map_items.delete(id);
                item.remove();
            }
        }
        const list_elements = list_groups.map((group: TaskGroup) => {
            let item = this.map_items.get(group.id);
            const is_new = item === undefined;
            if (item === undefined) {
                item = this.make_item(group.id);
                this.map_items.set(group.id, item);
            }
            this.fill_item(item, group);
            if (is_new && this.list.childElementCount > 0 && !Dom.is_reduced_motion()) {
                item.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
            }
            return item;
        });
        const is_same = list_elements.length === this.list.children.length
            && list_elements.every((element: HTMLElement, index: number) => this.list.children[index] === element);
        if (!is_same) {
            this.list.replaceChildren(...list_elements);
        }
    }

    private make_item(group_id: string): HTMLElement {
        const item = Dom.element("div", "nav-item group-item");
        item.setAttribute("role", "listitem");
        item.tabIndex = 0;
        item.draggable = true;
        item.addEventListener("click", (event: MouseEvent) => {
            if (event.target instanceof Element && event.target.closest("button, input") !== null) {
                return;
            }
            this.board.show_scope({ kind: "group", group_id });
        });
        item.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter" && event.target === item) {
                this.board.show_scope({ kind: "group", group_id });
            }
        });
        item.addEventListener("dblclick", (event: MouseEvent) => {
            if (!(event.target instanceof HTMLInputElement)) {
                this.start_rename(group_id);
            }
        });
        item.addEventListener("contextmenu", (event: MouseEvent) => {
            event.preventDefault();
            this.open_menu(group_id, { x: event.clientX, y: event.clientY });
        });
        item.addEventListener("dragstart", (event: DragEvent) => {
            this.dragged_group_id = group_id;
            event.dataTransfer?.setData("text/plain", TaskModel.group(this.board.document, group_id)?.title ?? "");
            if (event.dataTransfer !== null) {
                event.dataTransfer.effectAllowed = "move";
            }
            requestAnimationFrame(() => item.classList.add("is-dragging"));
        });
        item.addEventListener("dragend", () => {
            this.dragged_group_id = null;
            item.classList.remove("is-dragging");
            this.clear_drop();
        });
        item.addEventListener("dragover", (event: DragEvent) => this.drag_over(event, item, group_id));
        item.addEventListener("dragleave", (event: DragEvent) => {
            if (!(event.relatedTarget instanceof Node) || !item.contains(event.relatedTarget)) {
                item.classList.remove("is-drop-target", "is-drop-before", "is-drop-after");
            }
        });
        item.addEventListener("drop", (event: DragEvent) => this.drop(event, item, group_id));
        return item;
    }

    private fill_item(item: HTMLElement, group: TaskGroup): void {
        const is_current = this.board.scope.kind === "group" && this.board.scope.group_id === group.id;
        item.classList.toggle("is-current", is_current);
        item.setAttribute("aria-current", String(is_current));
        if (this.renaming_id === group.id && item.querySelector("input") !== null) {
            return;
        }
        const count = TaskModel.open_count(this.board.document, group.id);
        const is_default = this.board.client.settings.default_group_id === group.id;
        const more = Dom.icon_button(Icons.ELLIPSIS, `${group.title} options`, "icon-button nav-more");
        more.setAttribute("aria-haspopup", "menu");
        more.addEventListener("click", () => this.open_menu(group.id, { element: more }));
        const title = Dom.element("span", "nav-title", group.title);
        if (is_default) {
            title.title = "New tasks go here";
        }
        item.replaceChildren(
            Dom.dot(TaskModel.map_group_colors[group.color]),
            title,
            Dom.element("span", "nav-count", count === 0 ? "" : String(count)),
            more,
        );
    }

    private open_menu(group_id: string, anchor: { element: HTMLElement } | { x: number; y: number }): void {
        const group = TaskModel.group(this.board.document, group_id);
        if (group === undefined) {
            return;
        }
        const is_default = this.board.client.settings.default_group_id === group_id;
        Menu.open(anchor, [
            { kind: "item", label: "Rename", icon: Icons.PENCIL, action: () => this.start_rename(group_id) },
            {
                kind: "item",
                label: is_default ? "Default group" : "Make default group",
                icon: Icons.STAR,
                is_checked: is_default,
                action: () => {
                    if (!is_default) {
                        this.board.make_default_group(group_id);
                    }
                },
            },
            { kind: "separator" },
            {
                kind: "swatches",
                selected: group.color,
                list_colors: TaskModel.LIST_GROUP_COLORS.map((color: GroupColor) => ({
                    key: color,
                    color: TaskModel.map_group_colors[color],
                    label: GroupColumn.map_color_names[color],
                })),
                action: (key: string) => {
                    if (TaskModel.is_group_color(key)) {
                        this.board.recolor_group(group_id, key);
                    }
                },
            },
            { kind: "separator" },
            {
                kind: "item",
                label: "Delete group…",
                icon: Icons.TRASH,
                is_destructive: true,
                action: () => {
                    this.board.delete_group(group_id).catch((err: unknown) => console.error(err));
                },
            },
        ]);
    }

    private create_group(): void {
        const id = this.board.add_group(GroupColumn.free_title(this.board.document.list_groups));
        if (id !== undefined) {
            requestAnimationFrame(() => requestAnimationFrame(() => this.start_rename(id)));
        }
    }

    private start_rename(group_id: string): void {
        const item = this.map_items.get(group_id);
        const group = TaskModel.group(this.board.document, group_id);
        const title = item?.querySelector(".nav-title");
        if (item === undefined || group === undefined || !(title instanceof HTMLElement)) {
            return;
        }
        this.renaming_id = group_id;
        const input = Dom.element("input", "rename-input");
        input.value = group.title;
        input.setAttribute("aria-label", "Group name");
        let is_done = false;
        const finish = (is_saved: boolean): void => {
            if (is_done) {
                return;
            }
            is_done = true;
            this.renaming_id = null;
            if (is_saved && input.value.trim() !== "" && input.value.trim() !== group.title) {
                this.board.rename_group(group_id, input.value);
            }
            this.board.changed();
            item.focus({ preventScroll: true });
        };
        input.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter" && !event.isComposing) {
                event.preventDefault();
                finish(true);
            } else if (event.key === "Escape") {
                event.preventDefault();
                finish(false);
            }
        });
        input.addEventListener("blur", () => finish(true));
        title.replaceWith(input);
        item.querySelector(".nav-count")?.replaceChildren();
        input.focus();
        input.select();
    }

    private drag_over(event: DragEvent, item: HTMLElement, group_id: string): void {
        if (this.board.dragged_id !== null) {
            const task = TaskModel.task(this.board.document, this.board.dragged_id);
            if (task === undefined || (task.group_id === group_id && task.parent_id === null)) {
                return;
            }
            event.preventDefault();
            item.classList.add("is-drop-target");
            return;
        }
        if (this.dragged_group_id === null || this.dragged_group_id === group_id) {
            return;
        }
        event.preventDefault();
        const rect = item.getBoundingClientRect();
        const is_before = event.clientY < rect.top + rect.height / 2;
        item.classList.toggle("is-drop-before", is_before);
        item.classList.toggle("is-drop-after", !is_before);
    }

    private drop(event: DragEvent, item: HTMLElement, group_id: string): void {
        event.preventDefault();
        const is_after = item.classList.contains("is-drop-after");
        item.classList.remove("is-drop-target", "is-drop-before", "is-drop-after");
        if (this.board.dragged_id !== null) {
            this.board.move_to_group(this.board.dragged_id, group_id);
            return;
        }
        const dragged = this.dragged_group_id;
        if (dragged === null || dragged === group_id) {
            return;
        }
        const list_others = TaskModel.groups(this.board.document).filter((group: TaskGroup) => group.id !== dragged);
        const index = list_others.findIndex((group: TaskGroup) => group.id === group_id) + (is_after ? 1 : 0);
        this.board.move_group(dragged, index);
    }

    private clear_drop(): void {
        for (const item of this.map_items.values()) {
            item.classList.remove("is-drop-target", "is-drop-before", "is-drop-after");
        }
    }

    private static free_title(list_groups: TaskGroup[]): string {
        const set_titles = new Set(list_groups.map((group: TaskGroup) => group.title.toLocaleLowerCase()));
        let title = "New group";
        for (let number = 2; set_titles.has(title.toLocaleLowerCase()); number += 1) {
            title = `New group ${number}`;
        }
        return title;
    }
}
