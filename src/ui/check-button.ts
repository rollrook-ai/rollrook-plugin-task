import type { TaskStatus } from "../task-model.js";
import { TaskModel } from "../task-model.js";
import { Dom } from "./dom.js";
import { Icons } from "./icons.js";

/**
 * A task's round check: empty for to do, half filled for in progress, a bar
 * for blocked and checked for done. A click checks a task that is not done
 * and unchecks a done one.
 */
export class CheckButton {
    /** Each status as a small glyph drawn like its check, for menus. */
    static readonly map_status_icons: Record<TaskStatus, string> = {
        todo: Icons.STATUS_TODO,
        in_progress: Icons.STATUS_IN_PROGRESS,
        blocked: Icons.STATUS_BLOCKED,
        done: Icons.STATUS_DONE,
    };

    /**
     * @param class_name - its classes
     * @returns a check, still to be filled
     */
    static make(class_name = "check"): HTMLButtonElement {
        const check = Dom.element("button", class_name);
        check.type = "button";
        check.setAttribute("role", "checkbox");
        check.innerHTML = Icons.CHECK;
        return check;
    }

    /**
     * Draw a check for a status.
     *
     * @param check - the check
     * @param status - the status shown
     */
    static fill(check: HTMLButtonElement, status: TaskStatus): void {
        const is_done = status === "done";
        check.dataset["status"] = status;
        check.setAttribute("aria-checked", String(is_done));
        check.title = is_done ? "Mark as not done" : "Mark as done";
        const is_marked = status === "in_progress" || status === "blocked";
        check.setAttribute("aria-label", is_marked ? `${TaskModel.map_status_titles[status]}, ${check.title.toLocaleLowerCase()}` : check.title);
    }
}
