import type { WindowGroup } from "@rollrook-ai/sdk";
import type { Task, TaskStatus } from "../task-model.js";
import { TaskModel } from "../task-model.js";
import { TaskTime } from "../task-time.js";
import type { TaskBoard } from "./task-board.js";
import { CheckButton } from "./check-button.js";
import { DateTimePicker } from "./date-time-picker.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";
import { ListControls } from "./list-controls.js";
import { Menu } from "./menu.js";
import { Segmented } from "./segmented.js";

/**
 * The open task: its title and check, its status, list, start and due, its notes
 * and its subtasks, each edited in place. A field the user is typing in is
 * left alone while changes from elsewhere arrive.
 */
export class TaskDetailView {
    static readonly TITLE_DELAY_MS = 400;

    static readonly NOTES_DELAY_MS = 600;

    private readonly board: TaskBoard;
    private readonly panel: HTMLElement;
    private shown_id: string | null = null;
    private readonly crumb = Dom.element("button", "crumb");
    private readonly check = CheckButton.make("check large");
    private readonly status_control: Segmented;
    private readonly title = Dom.element("textarea", "detail-title");
    private readonly group_button = Dom.element("button", "field-button");
    private readonly start_field = Dom.element("div", "field-value");
    private readonly due_field = Dom.element("div", "field-value");
    private readonly notes = Dom.element("textarea", "detail-notes");
    private readonly subtask_heading = Dom.element("div", "subtask-heading");
    private readonly subtask_list = Dom.element("div", "subtask-list");
    private readonly subtask_input = Dom.element("input");
    private readonly body = Dom.element("div", "detail-body");
    private title_timer: ReturnType<typeof setTimeout> | undefined = undefined;
    private notes_timer: ReturnType<typeof setTimeout> | undefined = undefined;

    /**
     * @param board - the view's state and actions
     * @param panel - the element the panel draws in
     */
    constructor(board: TaskBoard, panel: HTMLElement) {
        this.board = board;
        this.panel = panel;
        this.status_control = new Segmented({
            label: "Status",
            list_choices: TaskModel.LIST_STATUSES.map((status: TaskStatus) => ({ key: status, label: TaskModel.map_status_titles[status] })),
            class_name: "segmented status-control",
            on_select: (key: string) => {
                if (this.shown_id !== null && TaskModel.is_status(key)) {
                    this.board.change_status(this.shown_id, key);
                }
            },
        });
        panel.classList.add("detail");
        panel.setAttribute("aria-label", "Task");
        this.build();
    }

    /** Show the open task, or hide the panel when none is open. */
    render(): void {
        const task = this.board.selected_task();
        const is_open = task !== undefined;
        this.panel.classList.toggle("is-open", is_open);
        this.panel.inert = !is_open;
        document.body.classList.toggle("has-detail", is_open);
        if (task === undefined) {
            this.commit_pending();
            this.shown_id = null;
            return;
        }
        if (this.shown_id !== task.id) {
            this.commit_pending();
            const is_switch = this.shown_id !== null;
            this.shown_id = task.id;
            this.body.scrollTop = 0;
            if (is_switch && !Dom.is_reduced_motion()) {
                this.body.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
            }
        }
        this.fill(task);
    }

    private build(): void {
        const bar = Dom.element("div", "detail-bar");
        this.crumb.type = "button";
        this.crumb.addEventListener("click", () => {
            const task = this.board.selected_task();
            this.board.select(task?.parent_id ?? null);
        });
        const spacer = Dom.element("span", "rr-grow");
        const delete_button = Dom.icon_button(Icons.TRASH, "Delete task");
        delete_button.addEventListener("click", () => {
            if (this.shown_id !== null) {
                this.board.delete_task(this.shown_id).catch((err: unknown) => console.error(err));
            }
        });
        const close_button = Dom.icon_button(Icons.CLOSE, "Close");
        close_button.addEventListener("click", () => this.board.select(null));
        bar.append(this.crumb, spacer, delete_button, close_button);

        const title_row = Dom.element("div", "detail-title-row");
        this.check.addEventListener("click", () => {
            if (this.shown_id !== null) {
                this.board.toggle_done(this.shown_id);
            }
        });
        this.title.rows = 1;
        this.title.placeholder = "Title";
        this.title.setAttribute("aria-label", "Title");
        this.title.spellcheck = true;
        this.title.addEventListener("input", () => {
            Dom.fit(this.title);
            clearTimeout(this.title_timer);
            this.title_timer = setTimeout(() => this.commit_title(), TaskDetailView.TITLE_DELAY_MS);
        });
        this.title.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter" && !event.isComposing) {
                event.preventDefault();
                this.title.blur();
            }
        });
        this.title.addEventListener("blur", () => this.commit_title());
        title_row.append(this.check, this.title);

        const fields = Dom.element("div", "fields");
        this.group_button.type = "button";
        this.group_button.setAttribute("aria-haspopup", "menu");
        this.group_button.addEventListener("click", () => this.open_group_menu());
        fields.append(
            TaskDetailView.field(Icons.STATUS, "Status", this.status_control.element),
            TaskDetailView.field(Icons.FOLDER, "List", this.group_button),
            TaskDetailView.field(Icons.CALENDAR_CLOCK, "Start", this.start_field),
            TaskDetailView.field(Icons.FLAG, "Due", this.due_field),
        );

        this.notes.placeholder = "Notes";
        this.notes.setAttribute("aria-label", "Notes");
        this.notes.rows = 3;
        this.notes.addEventListener("input", () => {
            Dom.fit(this.notes);
            clearTimeout(this.notes_timer);
            this.notes_timer = setTimeout(() => this.commit_notes(), TaskDetailView.NOTES_DELAY_MS);
        });
        this.notes.addEventListener("blur", () => this.commit_notes());

        const subtasks = Dom.element("section", "subtasks");
        const add_form = Dom.element("form", "subtask-add");
        this.subtask_input.type = "text";
        this.subtask_input.placeholder = "Add a subtask";
        this.subtask_input.setAttribute("aria-label", "Add a subtask");
        add_form.append(Dom.icon(Icons.PLUS, "add-icon"), this.subtask_input);
        add_form.addEventListener("submit", (event: SubmitEvent) => {
            event.preventDefault();
            const title = this.subtask_input.value.trim();
            if (title !== "" && this.shown_id !== null && this.board.add_task(title, this.shown_id) !== undefined) {
                this.subtask_input.value = "";
            }
        });
        subtasks.append(this.subtask_heading, this.subtask_list, add_form);

        this.body.append(title_row, fields, this.notes, subtasks);
        this.panel.append(bar, this.body);
    }

    private fill(task: Task): void {
        const tasks = this.board.document;
        const parent = task.parent_id === null ? undefined : TaskModel.task(tasks, task.parent_id);
        this.crumb.hidden = parent === undefined;
        this.crumb.replaceChildren(Dom.icon(Icons.CHEVRON_LEFT, "crumb-icon"), Dom.element("span", "crumb-text", parent?.title ?? ""));
        this.crumb.title = parent === undefined ? "" : `Open “${parent.title}”`;
        const status = this.board.shown_status(task);
        const is_checked = status === "done";
        const was_checked = this.check.getAttribute("aria-checked") === "true";
        CheckButton.fill(this.check, status);
        this.check.classList.toggle("is-popping", is_checked && !was_checked);
        this.panel.classList.toggle("is-done", is_checked);
        this.status_control.show(status);
        if (document.activeElement !== this.title) {
            this.title.value = task.title;
        }
        Dom.fit(this.title);
        const group = TaskModel.group(tasks, task.group_id);
        this.group_button.replaceChildren(
            Dom.element("span", "field-text", group?.title ?? ""),
            Dom.icon(Icons.CHEVRON_DOWN, "field-chevron"),
        );
        this.group_button.title = task.parent_id === null ? "Move to another list" : "Subtasks stay in their parent's list";
        this.group_button.disabled = task.parent_id !== null;
        this.fill_time(this.start_field, task, "start");
        this.fill_time(this.due_field, task, "due");
        if (document.activeElement !== this.notes) {
            this.notes.value = task.notes;
        }
        Dom.fit(this.notes);
        this.fill_subtasks(task);
    }

    private fill_time(holder: HTMLElement, task: Task, key: "start" | "due"): void {
        const value = task[key];
        const now = new Date();
        const button = Dom.element("button", value === null ? "field-add" : "field-button time-button");
        button.type = "button";
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-expanded", String(DateTimePicker.is_open_from(holder)));
        if (value === null) {
            button.textContent = key === "start" ? "Add start" : "Add due date";
        } else {
            const moment = TaskTime.parse(value);
            const is_overdue = key === "due" && !TaskModel.is_done(task) && TaskTime.is_past(value, now);
            button.classList.toggle("is-overdue", is_overdue);
            button.append(Dom.element("span", "field-text", TaskTime.field_label(value, now)));
            if (!moment.is_all_day) {
                button.append(Dom.element("span", "time-chip", TaskTime.clock_label(moment.date)));
            }
        }
        button.addEventListener("click", () => {
            const current = TaskModel.task(this.board.document, task.id);
            if (current === undefined) {
                return;
            }
            const other = key === "start" ? current.due : current.start;
            DateTimePicker.open(holder, {
                value: current[key],
                suggested_day: other === null ? TaskTime.day_key(new Date()) : TaskTime.day_of(other),
                on_change: (next: string | null) => {
                    const latest = TaskModel.task(this.board.document, task.id);
                    if (latest !== undefined && latest[key] !== next) {
                        this.board.update_task(task.id, { [key]: next });
                    }
                },
            });
        });
        const list_children: HTMLElement[] = [button];
        if (value !== null) {
            const clear = Dom.icon_button(Icons.CLOSE, key === "start" ? "Remove the start" : "Remove the due date", "icon-button small field-clear");
            clear.addEventListener("click", () => this.board.update_task(task.id, { [key]: null }));
            list_children.push(clear);
        }
        holder.replaceChildren(...list_children);
    }

    private fill_subtasks(task: Task): void {
        const list_children = TaskModel.children(this.board.document, task.group_id, task.id);
        const done_count = list_children.filter((child: Task) => TaskModel.is_done(child)).length;
        this.subtask_heading.replaceChildren(Dom.element("span", "", "Subtasks"));
        if (list_children.length > 0) {
            this.subtask_heading.append(Dom.element("span", "section-count", `${done_count}/${list_children.length}`));
        }
        const list_rows = list_children.map((child: Task) => {
            const row = Dom.element("div", "subtask");
            const status = this.board.shown_status(child);
            row.classList.toggle("is-done", status === "done");
            const check = CheckButton.make();
            CheckButton.fill(check, status);
            check.addEventListener("click", () => this.board.toggle_done(child.id));
            const open = Dom.element("button", "subtask-open");
            open.type = "button";
            open.title = `Open “${child.title}”`;
            const grandchild_count = TaskModel.children(this.board.document, child.group_id, child.id).length;
            open.append(Dom.element("span", "subtask-title", child.title));
            if (grandchild_count > 0) {
                open.append(Dom.element("span", "section-count", String(grandchild_count)));
            }
            open.append(Dom.icon(Icons.CHEVRON_RIGHT, "subtask-chevron"));
            open.addEventListener("click", () => this.board.select(child.id));
            row.append(check, open);
            return row;
        });
        this.subtask_list.replaceChildren(...list_rows);
    }

    private open_group_menu(): void {
        const task = this.board.selected_task();
        if (task === undefined) {
            return;
        }
        Menu.open({ element: this.group_button }, ListControls.list_entries(
            this.board,
            task.group_id,
            (group_id: string) => {
                if (group_id !== task.group_id) {
                    this.board.move_to_group(task.id, group_id);
                }
            },
            (window_group: WindowGroup) => this.board.move_to_window_group(task.id, window_group),
        ));
    }

    private commit_title(): void {
        clearTimeout(this.title_timer);
        const task = this.shown_id === null ? undefined : TaskModel.task(this.board.document, this.shown_id);
        const title = this.title.value.replace(/\s+/g, " ").trim();
        if (task === undefined) {
            return;
        }
        if (title === "") {
            if (document.activeElement !== this.title) {
                this.title.value = task.title;
            }
            return;
        }
        if (title !== task.title) {
            this.board.update_task(task.id, { title });
        }
    }

    private commit_notes(): void {
        clearTimeout(this.notes_timer);
        const task = this.shown_id === null ? undefined : TaskModel.task(this.board.document, this.shown_id);
        if (task !== undefined && this.notes.value.replace(/\s+$/, "") !== task.notes) {
            this.board.update_task(task.id, { notes: this.notes.value });
        }
    }

    private commit_pending(): void {
        if (this.title_timer !== undefined) {
            this.commit_title();
        }
        if (this.notes_timer !== undefined) {
            this.commit_notes();
        }
        this.title_timer = undefined;
        this.notes_timer = undefined;
    }

    private static field(icon: string, label: string, value: HTMLElement): HTMLElement {
        const row = Dom.element("div", "field");
        const name = Dom.element("span", "field-label");
        name.append(Dom.icon(icon, "field-icon"), Dom.element("span", "", label));
        row.append(name, value);
        return row;
    }
}
