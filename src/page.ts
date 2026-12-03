import "@rollrook/sdk/theme.css";
import "./styles/tasks.css";
import "./styles/page.css";
import { events, theme } from "@rollrook/sdk";
import manifest from "../rollrook-plugin.json";
import { TaskModel } from "./task-model.js";
import { Dom } from "./ui/dom.js";
import { GroupColumn } from "./ui/group-column.js";
import { Icons } from "./ui/icons.js";
import { ListControls } from "./ui/list-controls.js";
import { TaskBoard } from "./ui/task-board.js";
import { TaskDetailView } from "./ui/task-detail-view.js";
import { TaskListView } from "./ui/task-list-view.js";

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook/sdk/mock");
    MockHost.install({ manifest });
}

/**
 * The full page in RollRook's content area: the groups in a column, the
 * shown group's tasks with the filters and quick add, and the open task in
 * a panel at the right.
 */
class TasksPage {
    static readonly MINUTE_MS = 60_000;

    private readonly board = new TaskBoard("page");

    async start(): Promise<void> {
        theme.follow();
        const column = new GroupColumn(this.board, Dom.by_id("groups"));
        const list = new TaskListView(this.board, Dom.by_id("list"));
        const detail = new TaskDetailView(this.board, Dom.by_id("detail"));
        const filter = ListControls.segmented(this.board);
        const quick_add = ListControls.quick_add(this.board);
        Dom.by_id("filter").replaceWith(filter.element);
        Dom.by_id("quick-add").replaceWith(quick_add.element);
        const title = Dom.by_id("scope-title");
        this.board.listen(() => {
            const group = this.board.scope_group();
            title.replaceChildren(
                group === undefined ? Dom.icon(Icons.INBOX, "title-icon") : Dom.dot(TaskModel.map_group_colors[group.color]),
                Dom.element("span", "", this.board.scope_title()),
            );
            column.render();
            filter.render();
            quick_add.render();
            list.render();
            detail.render();
        });
        events.on("calendar.open", (open) => {
            this.board.reveal(open.id);
        });
        events.on("visibility", (change) => {
            if (change.is_shown) {
                this.board.changed();
            }
        });
        setInterval(() => {
            if (document.visibilityState === "visible") {
                this.board.changed();
            }
        }, TasksPage.MINUTE_MS);
        await this.board.start();
    }
}

new TasksPage().start().catch((err: unknown) => console.error(err));
