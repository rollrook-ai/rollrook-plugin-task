import type { WindowGroup } from "@rollrook-ai/sdk";
import type { TaskGroup } from "../task-model.js";
import { TaskModel } from "../task-model.js";
import type { TaskBoard } from "./task-board.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";

/**
 * The page's column of lists: every task first, then under "Window groups"
 * each of RollRook's window groups, whether or not its list exists yet, and
 * under "My lists" the user's own lists, each with its open count. Choosing
 * a window group shows its list, made then if it has none. One of the user's
 * lists is renamed in place, made the default or deleted from its menu, and
 * dragged to reorder; a task dragged onto a list or a window group moves there.
 */
export class GroupColumn {
    private readonly board: TaskBoard;
    private readonly everywhere = Dom.element("button", "nav-item");
    private readonly window_heading = Dom.element("div", "nav-heading", "Window groups");
    private readonly window_list = Dom.element("div", "group-list window-group-list");
    private readonly list_heading = Dom.element("div", "nav-heading", "My lists");
    private readonly list = Dom.element("div", "group-list");
    private readonly new_group = Dom.element("button", "new-group");
    private readonly map_items = new Map<string, HTMLElement>();
    private readonly map_window_items = new Map<string, HTMLElement>();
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
        this.list.setAttribute("aria-label", "My lists");
        this.window_list.setAttribute("role", "list");
        this.window_list.setAttribute("aria-label", "Window groups");
        this.new_group.type = "button";
        this.new_group.append(Dom.icon(Icons.PLUS, "nav-icon"), Dom.element("span", "", "New list"));
        this.new_group.addEventListener("click", () => this.create_group());
        const scroller = Dom.element("nav", "group-scroller");
        scroller.append(
            this.everywhere,
            Dom.element("div", "nav-separator"),
            this.window_heading,
            this.window_list,
            this.list_heading,
            this.list,
        );
        column.append(scroller, this.new_group);
    }

    /** Draw the groups and mark the shown one. */
    render(): void {
        const document = this.board.document;
        const open_total = document.list_tasks.filter((task) => !TaskModel.is_done(task)).length;
        this.everywhere.replaceChildren(
            Dom.icon(Icons.INBOX, "nav-icon"),
            Dom.element("span", "nav-title", "All tasks"),
            Dom.element("span", "nav-count", open_total === 0 ? "" : String(open_total)),
        );
        this.everywhere.classList.toggle("is-current", this.board.scope.kind === "everywhere");
        this.render_window_groups();
        const list_groups = TaskModel.user_groups(document);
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

    private render_window_groups(): void {
        const list_window_groups = this.board.window_groups();
        const has_window_groups = list_window_groups.length > 0;
        this.window_heading.hidden = !has_window_groups;
        this.window_list.hidden = !has_window_groups;
        this.list_heading.hidden = !has_window_groups;
        const set_ids = new Set(list_window_groups.map((window_group: WindowGroup) => window_group.id));
        for (const [id, item] of [...this.map_window_items]) {
            if (!set_ids.has(id)) {
                this.map_window_items.delete(id);
                item.remove();
            }
        }
        const list_elements = list_window_groups.map((window_group: WindowGroup) => {
            let item = this.map_window_items.get(window_group.id);
            const is_new = item === undefined;
            if (item === undefined) {
                item = this.make_window_item(window_group.id);
                this.map_window_items.set(window_group.id, item);
            }
            this.fill_window_item(item, window_group);
            if (is_new && this.window_list.childElementCount > 0 && !Dom.is_reduced_motion()) {
                item.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
            }
            return item;
        });
        const is_same = list_elements.length === this.window_list.children.length
            && list_elements.every((element: HTMLElement, index: number) => this.window_list.children[index] === element);
        if (!is_same) {
            this.window_list.replaceChildren(...list_elements);
        }
    }

    private make_window_item(window_group_id: string): HTMLElement {
        const item = Dom.element("div", "nav-item window-group-item");
        item.setAttribute("role", "listitem");
        item.tabIndex = 0;
        const show = (): void => {
            const window_group = this.find_window_group(window_group_id);
            if (window_group !== undefined) {
                this.board.show_window_group(window_group);
            }
        };
        item.addEventListener("click", show);
        item.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter" && event.target === item) {
                show();
            }
        });
        item.addEventListener("dragover", (event: DragEvent) => {
            const task = this.board.dragged_id === null ? undefined : TaskModel.task(this.board.document, this.board.dragged_id);
            const list = TaskModel.window_group_list(this.board.document, window_group_id);
            if (task === undefined || (task.group_id === list?.id && task.parent_id === null)) {
                return;
            }
            event.preventDefault();
            item.classList.add("is-drop-target");
        });
        item.addEventListener("dragleave", (event: DragEvent) => {
            if (!(event.relatedTarget instanceof Node) || !item.contains(event.relatedTarget)) {
                item.classList.remove("is-drop-target");
            }
        });
        item.addEventListener("drop", (event: DragEvent) => {
            event.preventDefault();
            item.classList.remove("is-drop-target");
            const window_group = this.find_window_group(window_group_id);
            if (this.board.dragged_id !== null && window_group !== undefined) {
                this.board.move_to_window_group(this.board.dragged_id, window_group);
            }
        });
        return item;
    }

    private fill_window_item(item: HTMLElement, window_group: WindowGroup): void {
        const list = TaskModel.window_group_list(this.board.document, window_group.id);
        const is_current = list !== undefined && this.board.scope.kind === "group" && this.board.scope.group_id === list.id;
        const is_here = this.board.context_group?.id === window_group.id;
        item.classList.toggle("is-current", is_current);
        item.setAttribute("aria-current", String(is_current));
        item.title = is_here ? `${window_group.name}, the window group this view is in` : "";
        const count = list === undefined ? 0 : TaskModel.open_count(this.board.document, list.id);
        item.replaceChildren(
            Dom.icon(Icons.WINDOW, "nav-icon"),
            Dom.element("span", "nav-title", window_group.name),
            Dom.element("span", "nav-count", count === 0 ? "" : String(count)),
        );
    }

    private find_window_group(window_group_id: string): WindowGroup | undefined {
        return this.board.window_groups().find((window_group: WindowGroup) => window_group.id === window_group_id);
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
            Dom.icon(Icons.LIST, "nav-icon"),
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
                label: is_default ? "Default list" : "Make default list",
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
                kind: "item",
                label: "Delete list…",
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
        input.setAttribute("aria-label", "List name");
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
        let title = "New list";
        for (let number = 2; set_titles.has(title.toLocaleLowerCase()); number += 1) {
            title = `New list ${number}`;
        }
        return title;
    }
}
