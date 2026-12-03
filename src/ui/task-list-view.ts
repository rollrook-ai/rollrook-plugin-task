import type { TaskRow, TaskSection } from "../task-filter.js";
import { TaskFilter } from "../task-filter.js";
import { TaskModel } from "../task-model.js";
import { TaskTime } from "../task-time.js";
import type { DropPlace, TaskBoard } from "./task-board.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";
import { Menu } from "./menu.js";

/**
 * The list of tasks: section headings and one row per task, indented under
 * its parent, with a fold for its subtasks, a check, its title and what it
 * holds. Rows are kept across draws and slide to their new places; rows that
 * go fade out, rows that come fade in. A row can be dragged before, after or
 * into another to reorder and nest, and onto a group in the page's column.
 */
export class TaskListView {
    static readonly INDENT_PX = 20;

    static readonly MOVE_MS = 240;

    static readonly FADE_MS = 180;

    static readonly EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

    /** The share of a row's height at its top and bottom that drops beside it rather than into it. */
    static readonly EDGE_SHARE = 0.28;

    static readonly map_empty_texts: Record<string, string> = {
        all: "No tasks",
        today: "Nothing due today",
        upcoming: "Nothing coming up",
        overdue: "Nothing overdue",
        completed: "No completed tasks",
    };

    static readonly map_empty_icons: Record<string, string> = {
        all: Icons.LIST_CHECKS,
        today: Icons.SUN,
        upcoming: Icons.CALENDAR_DAYS,
        overdue: Icons.CIRCLE_CHECK,
        completed: Icons.CIRCLE_CHECK,
    };

    private readonly board: TaskBoard;
    private readonly container: HTMLElement;
    private readonly indicator = Dom.element("div", "drop-indicator");
    private readonly map_elements = new Map<string, HTMLElement>();
    private has_drawn = false;
    private drop_row: HTMLElement | undefined = undefined;

    /**
     * @param board - the view's state and actions
     * @param container - the scrolling element the rows go in
     */
    constructor(board: TaskBoard, container: HTMLElement) {
        this.board = board;
        this.container = container;
        container.classList.add("task-list");
        container.addEventListener("dragover", (event: DragEvent) => this.drag_over(event));
        container.addEventListener("dragleave", (event: DragEvent) => {
            if (!(event.relatedTarget instanceof Node) || !container.contains(event.relatedTarget)) {
                this.clear_drop();
            }
        });
        container.addEventListener("drop", (event: DragEvent) => this.drop(event));
    }

    /** Draw the list as the board says, animating what changed. */
    render(): void {
        const list_sections = this.board.sections();
        const list_keys: string[] = [];
        const list_next: HTMLElement[] = [];
        const map_before = new Map<string, DOMRect>();
        for (const [key, element] of this.map_elements) {
            map_before.set(key, element.getBoundingClientRect());
        }
        const show = (key: string, make: () => HTMLElement, update: (element: HTMLElement) => void): HTMLElement => {
            let element = this.map_elements.get(key);
            if (element === undefined) {
                element = make();
                element.dataset["key"] = key;
                this.map_elements.set(key, element);
            }
            update(element);
            list_keys.push(key);
            list_next.push(element);
            return element;
        };
        for (const section of list_sections) {
            const is_completed = section.key === TaskFilter.COMPLETED_SECTION_KEY;
            if (section.title !== "") {
                show(`section:${section.key}`, () => Dom.element("div", "section-heading"), (element) => this.fill_heading(element, section));
            }
            if (is_completed && !this.board.is_completed_open) {
                continue;
            }
            const list_section_rows = section.list_rows.map((row: TaskRow) =>
                show(`task:${row.task.id}`, () => this.make_row(row.task.id), (element) => this.fill_row(element, row, section)));
            for (const [index, element] of list_section_rows.entries()) {
                element.classList.toggle("is-first", index === 0);
                element.classList.toggle("is-last", index === list_section_rows.length - 1);
            }
        }
        const is_empty = list_sections.every((section: TaskSection) => section.list_rows.length === 0);
        if (is_empty) {
            show(`empty:${this.board.filter}`, () => Dom.element("div", "list-empty"), (element) => this.fill_empty(element));
        }
        const set_keys = new Set(list_keys);
        const container_rect = this.container.getBoundingClientRect();
        for (const [key, element] of [...this.map_elements]) {
            if (!set_keys.has(key)) {
                this.map_elements.delete(key);
                const before = map_before.get(key);
                if (before !== undefined && this.has_drawn && element.isConnected) {
                    this.fade_out(element, before, container_rect);
                }
            }
        }
        const list_current = [...this.container.children].filter((child: Element) => !child.classList.contains("ghost") && child !== this.indicator);
        const is_same = list_current.length === list_next.length && list_current.every((child: Element, index: number) => child === list_next[index]);
        if (!is_same) {
            const set_next = new Set<Element>(list_next);
            for (const child of list_current) {
                if (!set_next.has(child)) {
                    child.remove();
                }
            }
            for (const element of list_next) {
                this.container.append(element);
            }
        }
        if (this.has_drawn && !Dom.is_reduced_motion()) {
            for (const [index, element] of list_next.entries()) {
                const key = list_keys[index] ?? "";
                const before = map_before.get(key);
                if (before === undefined) {
                    element.animate(
                        [{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }],
                        { duration: TaskListView.FADE_MS, easing: TaskListView.EASE },
                    );
                    continue;
                }
                const after = element.getBoundingClientRect();
                const delta = before.top - after.top;
                if (Math.abs(delta) > 0.5) {
                    element.animate(
                        [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
                        { duration: TaskListView.MOVE_MS, easing: TaskListView.EASE },
                    );
                }
            }
        }
        this.has_drawn = true;
        this.scroll_to_revealed();
    }

    private fade_out(element: HTMLElement, before: DOMRect, container_rect: DOMRect): void {
        if (Dom.is_reduced_motion()) {
            element.remove();
            return;
        }
        const ghost = element.cloneNode(true);
        if (!(ghost instanceof HTMLElement)) {
            return;
        }
        ghost.classList.add("ghost");
        ghost.style.top = `${before.top - container_rect.top + this.container.scrollTop}px`;
        ghost.style.left = `${before.left - container_rect.left}px`;
        ghost.style.width = `${before.width}px`;
        element.remove();
        this.container.append(ghost);
        ghost.animate(
            [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.98)" }],
            { duration: TaskListView.FADE_MS, easing: TaskListView.EASE, fill: "forwards" },
        ).finished.then(() => ghost.remove(), () => ghost.remove());
    }

    private scroll_to_revealed(): void {
        const revealed_id = this.board.revealed_id;
        if (revealed_id === null) {
            return;
        }
        const element = this.map_elements.get(`task:${revealed_id}`);
        if (element !== undefined && !element.classList.contains("was-revealed")) {
            element.classList.add("was-revealed");
            element.scrollIntoView({ block: "nearest", behavior: Dom.is_reduced_motion() ? "auto" : "smooth" });
        }
    }

    private fill_heading(element: HTMLElement, section: TaskSection): void {
        element.replaceChildren();
        const is_completed = section.key === TaskFilter.COMPLETED_SECTION_KEY;
        element.classList.toggle("is-foldable", is_completed);
        if (is_completed) {
            const button = Dom.element("button", "section-toggle");
            button.type = "button";
            button.setAttribute("aria-expanded", String(this.board.is_completed_open));
            button.append(Dom.icon(Icons.CHEVRON_RIGHT, "fold-icon"), Dom.element("span", "", section.title), Dom.element("span", "section-count", String(section.list_rows.length)));
            button.onclick = () => this.board.toggle_completed();
            element.append(button);
            return;
        }
        const group = section.group_id === null ? undefined : TaskModel.group(this.board.document, section.group_id);
        if (group !== undefined) {
            element.append(Dom.dot(TaskModel.map_group_colors[group.color]));
        }
        element.append(Dom.element("span", "", section.title), Dom.element("span", "section-count", String(section.list_rows.length)));
    }

    private fill_empty(element: HTMLElement): void {
        const filter = this.board.filter;
        const has_groups = this.board.document.list_groups.length > 0;
        element.replaceChildren(
            Dom.icon(has_groups ? TaskListView.map_empty_icons[filter] ?? Icons.LIST_CHECKS : Icons.FOLDER, "empty-icon"),
            Dom.element("div", "empty-text", has_groups ? TaskListView.map_empty_texts[filter] ?? "" : "No groups yet"),
        );
    }

    private make_row(task_id: string): HTMLElement {
        const row = Dom.element("div", "row");
        row.setAttribute("role", "treeitem");
        row.tabIndex = -1;
        row.dataset["id"] = task_id;
        row.addEventListener("click", (event: MouseEvent) => {
            if (event.target instanceof Element && event.target.closest("button") !== null) {
                return;
            }
            this.board.select(task_id);
        });
        row.addEventListener("contextmenu", (event: MouseEvent) => {
            event.preventDefault();
            this.open_menu(task_id, { x: event.clientX, y: event.clientY });
        });
        row.addEventListener("dragstart", (event: DragEvent) => {
            this.board.dragged_id = task_id;
            const task = TaskModel.task(this.board.document, task_id);
            event.dataTransfer?.setData("text/plain", task?.title ?? "");
            if (event.dataTransfer !== null) {
                event.dataTransfer.effectAllowed = "move";
            }
            requestAnimationFrame(() => row.classList.add("is-dragging"));
        });
        row.addEventListener("dragend", () => {
            this.board.dragged_id = null;
            row.classList.remove("is-dragging");
            this.clear_drop();
            document.querySelectorAll(".is-drop-target").forEach((target: Element) => target.classList.remove("is-drop-target"));
        });
        return row;
    }

    private fill_row(element: HTMLElement, row: TaskRow, section: TaskSection): void {
        const task = row.task;
        const now = new Date();
        const is_checked = task.is_done || this.board.is_checking(task.id);
        const was_checked = element.dataset["checked"] === "true";
        element.dataset["checked"] = String(is_checked);
        element.dataset["depth"] = String(row.depth);
        element.style.setProperty("--depth", String(row.depth));
        const row_group = TaskModel.group(this.board.document, task.group_id);
        element.style.setProperty("--group", row_group === undefined ? "var(--rr-accent)" : TaskModel.map_group_colors[row_group.color]);
        element.draggable = true;
        element.classList.toggle("is-done", is_checked);
        element.classList.toggle("is-selected", this.board.selected_id === task.id);
        element.classList.toggle("is-revealed", this.board.revealed_id === task.id);
        if (this.board.revealed_id !== task.id) {
            element.classList.remove("was-revealed");
        }
        element.setAttribute("aria-selected", String(this.board.selected_id === task.id));
        element.setAttribute("aria-level", String(row.depth + 1));
        const is_tree = this.board.filter === "all" && section.key !== TaskFilter.COMPLETED_SECTION_KEY;
        const fold = Dom.element("button", "fold");
        fold.type = "button";
        if (is_tree && row.child_count > 0) {
            const is_folded = this.board.client.folded.has(task.id);
            fold.innerHTML = Icons.CHEVRON_RIGHT;
            fold.title = is_folded ? "Show subtasks" : "Hide subtasks";
            fold.setAttribute("aria-label", fold.title);
            fold.setAttribute("aria-expanded", String(!is_folded));
            element.setAttribute("aria-expanded", String(!is_folded));
            fold.onclick = () => this.board.client.fold(task.id, !is_folded);
        } else {
            fold.classList.add("is-empty");
            fold.tabIndex = -1;
            fold.setAttribute("aria-hidden", "true");
            element.removeAttribute("aria-expanded");
        }
        const check = Dom.element("button", "check");
        check.type = "button";
        check.setAttribute("role", "checkbox");
        check.setAttribute("aria-checked", String(is_checked));
        check.title = is_checked ? "Mark as not done" : "Mark as done";
        check.setAttribute("aria-label", check.title);
        check.innerHTML = Icons.CHECK;
        if (is_checked && !was_checked && this.has_drawn && element.isConnected) {
            check.classList.add("is-popping");
        }
        check.onclick = () => this.board.toggle_done(task.id);
        const title = Dom.element("span", "row-title", task.title);
        const meta = Dom.element("span", "row-meta");
        this.fill_meta(meta, row, now);
        const body = Dom.element("span", "row-body");
        body.append(title);
        if (meta.childElementCount > 0) {
            body.append(meta);
        }
        element.replaceChildren(fold, check, body);
    }

    private fill_meta(meta: HTMLElement, row: TaskRow, now: Date): void {
        const task = row.task;
        if (row.child_count > 0) {
            const chip = Dom.element("span", "chip progress-chip");
            chip.title = `${row.done_child_count} of ${row.child_count} subtasks done`;
            chip.append(TaskListView.progress_ring(row.done_child_count / row.child_count), Dom.element("span", "", `${row.done_child_count}/${row.child_count}`));
            meta.append(chip);
        }
        if (task.notes !== "") {
            const chip = Dom.icon(Icons.NOTES, "chip chip-icon-only");
            chip.title = "Has notes";
            meta.append(chip);
        }
        const time = task.due ?? task.start;
        if (time !== null) {
            const chip = Dom.element("span", "chip date-chip");
            const is_overdue = task.due !== null && !task.is_done && TaskTime.is_past(task.due, now);
            const is_today = !is_overdue && TaskTime.day_of(time) === TaskTime.day_key(now);
            chip.classList.toggle("is-overdue", is_overdue);
            chip.classList.toggle("is-today", is_today && !task.is_done);
            const icon = task.due === null ? Icons.CALENDAR_CLOCK : Icons.CALENDAR;
            const label = task.start !== null && task.due !== null
                ? TaskTime.range_label(task.start, task.due, now)
                : TaskTime.label(time, now);
            chip.title = task.due === null ? `Starts ${label}` : (task.start === null ? `Due ${label}` : label);
            chip.append(Dom.icon(icon, "chip-icon"), Dom.element("span", "", label));
            meta.append(chip);
            meta.classList.add("has-date");
        }
        if (this.board.scope.kind === "everywhere" && this.board.filter !== "all") {
            const group = TaskModel.group(this.board.document, task.group_id);
            if (group !== undefined) {
                const chip = Dom.element("span", "chip group-chip");
                chip.append(Dom.dot(TaskModel.map_group_colors[group.color]), Dom.element("span", "", group.title));
                meta.append(chip);
            }
        }
    }

    /**
     * A small ring filled as far as a task's subtasks are done.
     *
     * @param share - the share done, 0 to 1
     * @returns the ring
     */
    static progress_ring(share: number): SVGSVGElement {
        const radius = 5;
        const length = 2 * Math.PI * radius;
        const ring = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        ring.setAttribute("class", "progress-ring");
        ring.setAttribute("viewBox", "0 0 14 14");
        ring.setAttribute("aria-hidden", "true");
        const track = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        const fill = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        for (const circle of [track, fill]) {
            circle.setAttribute("cx", "7");
            circle.setAttribute("cy", "7");
            circle.setAttribute("r", String(radius));
        }
        track.setAttribute("class", "progress-track");
        fill.setAttribute("class", "progress-fill");
        fill.setAttribute("stroke-dasharray", `${length * share} ${length}`);
        ring.append(track, fill);
        return ring;
    }

    private open_menu(task_id: string, anchor: { x: number; y: number }): void {
        const task = TaskModel.task(this.board.document, task_id);
        if (task === undefined) {
            return;
        }
        Menu.open(anchor, [
            { kind: "item", label: "Open", icon: Icons.EXPAND, action: () => this.board.select(task_id) },
            {
                kind: "item",
                label: "Add subtask",
                icon: Icons.SUBTASKS,
                action: () => {
                    this.board.select(task_id);
                    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".subtask-add input")?.focus());
                },
            },
            {
                kind: "item",
                label: task.is_done ? "Mark as not done" : "Mark as done",
                icon: Icons.CIRCLE_CHECK,
                action: () => this.board.toggle_done(task_id),
            },
            { kind: "separator" },
            {
                kind: "item",
                label: "Delete…",
                icon: Icons.TRASH,
                is_destructive: true,
                action: () => {
                    this.board.delete_task(task_id).catch((err: unknown) => console.error(err));
                },
            },
        ]);
    }

    private drag_over(event: DragEvent): void {
        const dragged_id = this.board.dragged_id;
        const row = event.target instanceof Element ? event.target.closest<HTMLElement>(".row") : null;
        const target_id = row?.dataset["id"];
        if (dragged_id === null || row === null || target_id === undefined || !this.board.may_drop(dragged_id, target_id)) {
            this.clear_drop();
            return;
        }
        event.preventDefault();
        if (event.dataTransfer !== null) {
            event.dataTransfer.dropEffect = "move";
        }
        const place = this.place_of(row, event.clientY);
        this.show_drop(row, place);
    }

    private drop(event: DragEvent): void {
        const dragged_id = this.board.dragged_id;
        const row = this.drop_row;
        const place = row?.dataset["drop"];
        const target_id = row?.dataset["id"];
        this.clear_drop();
        if (dragged_id === null || target_id === undefined || (place !== "before" && place !== "after" && place !== "inside")) {
            return;
        }
        event.preventDefault();
        this.board.drop(dragged_id, target_id, place);
    }

    private place_of(row: HTMLElement, client_y: number): DropPlace {
        const rect = row.getBoundingClientRect();
        const share = (client_y - rect.top) / rect.height;
        const is_tree = this.board.filter === "all";
        if (!is_tree) {
            return "inside";
        }
        if (share < TaskListView.EDGE_SHARE) {
            return "before";
        }
        if (share > 1 - TaskListView.EDGE_SHARE) {
            return "after";
        }
        return "inside";
    }

    private show_drop(row: HTMLElement, place: DropPlace): void {
        if (this.drop_row !== row) {
            this.drop_row?.classList.remove("is-drop-inside");
            if (this.drop_row !== undefined) {
                delete this.drop_row.dataset["drop"];
            }
            this.drop_row = row;
        }
        row.dataset["drop"] = place;
        row.classList.toggle("is-drop-inside", place === "inside");
        if (place === "inside") {
            this.indicator.remove();
            return;
        }
        const depth = Number(row.dataset["depth"] ?? "0");
        const top = row.offsetTop + (place === "after" ? row.offsetHeight : 0);
        this.indicator.style.top = `${top}px`;
        this.indicator.style.setProperty("--depth", String(depth));
        if (!this.indicator.isConnected) {
            this.container.append(this.indicator);
        }
    }

    private clear_drop(): void {
        this.indicator.remove();
        if (this.drop_row !== undefined) {
            this.drop_row.classList.remove("is-drop-inside");
            delete this.drop_row.dataset["drop"];
            this.drop_row = undefined;
        }
    }
}
