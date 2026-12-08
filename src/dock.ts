import "@rollrook-ai/sdk/theme.css";
import "./styles/tasks.css";
import "./styles/dock.css";
import { events, theme, ui } from "@rollrook-ai/sdk";
import manifest from "../rollrook-plugin.json";
import { Dialog } from "./ui/dialog.js";
import { Dom } from "./ui/dom.js";
import { Icons } from "./ui/icons.js";
import { ListControls } from "./ui/list-controls.js";
import { TaskBoard } from "./ui/task-board.js";
import { TaskDetailView } from "./ui/task-detail-view.js";
import { TaskListView } from "./ui/task-list-view.js";

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook-ai/sdk/mock");
    MockHost.install({ manifest });
}

/**
 * The compact list in the dock: a list picker, the filter, quick add and
 * the tasks; a task opens in a panel sliding over the list. It shows the
 * list of the window group beside it and follows the stage's group. A click
 * on a task in the calendar or on a ticker item opens it here.
 */
class TasksDock {
    static readonly MINUTE_MS = 60_000;

    static readonly PAGE_VIEW_ID = "page";

    private readonly board = new TaskBoard("dock");

    async start(): Promise<void> {
        theme.follow();
        const picker = ListControls.group_picker(this.board, () => this.new_group());
        const filter = ListControls.filter_button(this.board);
        const quick_add = ListControls.quick_add(this.board);
        const expand = Dom.icon_button(Icons.EXPAND, "Open the full page", "icon-button toolbar-icon-button");
        expand.addEventListener("click", () => {
            ui.open_view(TasksDock.PAGE_VIEW_ID).catch((err: unknown) => console.error(err));
        });
        Dom.by_id("picker").replaceWith(picker.element);
        Dom.by_id("filter").replaceWith(filter.element);
        Dom.by_id("expand").replaceWith(expand);
        Dom.by_id("quick-add").replaceWith(quick_add.element);
        const list = new TaskListView(this.board, Dom.by_id("list"));
        const detail = new TaskDetailView(this.board, Dom.by_id("detail"));
        this.board.listen(() => {
            picker.render();
            filter.render();
            quick_add.render();
            list.render();
            detail.render();
        });
        events.on("calendar.open", (open) => {
            if (!this.board.reveal(open.id)) {
                ui.toast("This task no longer exists").catch((err: unknown) => console.error(err));
            }
        });
        events.on("ticker.open", (open) => {
            if (!this.board.open_ticker_item(open.group_id, open.item_id)) {
                ui.toast("This task no longer exists").catch((err: unknown) => console.error(err));
            }
        });
        events.on("visibility", (change) => {
            if (change.is_shown) {
                this.board.changed();
            }
        });
        setInterval(() => this.board.changed(), TasksDock.MINUTE_MS);
        await this.board.start();
    }

    private new_group(): void {
        Dialog.prompt({ title: "New list", value: "", confirm_label: "Add" }).then((title: string | undefined) => {
            if (title !== undefined) {
                this.board.add_group(title);
            }
        }, (err: unknown) => console.error(err));
    }
}

new TasksDock().start().catch((err: unknown) => console.error(err));
