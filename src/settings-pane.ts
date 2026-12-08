import "@rollrook-ai/sdk/theme.css";
import "./styles/settings.css";
import { events, settings, theme, ui } from "@rollrook-ai/sdk";
import type { PluginMessage } from "@rollrook-ai/sdk";
import manifest from "../rollrook-plugin.json";
import type { TaskDocument, TaskGroup } from "./task-model.js";
import { TaskModel } from "./task-model.js";
import type { TaskSettings } from "./task-sync.js";
import { TaskSync } from "./task-sync.js";
import { Dom } from "./ui/dom.js";

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook-ai/sdk/mock");
    MockHost.install({ manifest });
}

/**
 * The plugin's pane in Settings, below the switch RollRook draws: the group
 * new tasks go to when none is chosen, picked from the groups there are.
 */
class TasksSettingsPane {
    static readonly HEIGHT = 52;

    private document: TaskDocument = TaskModel.empty();
    private task_settings: TaskSettings = TaskSync.settings({});
    private readonly select = Dom.by_id("default-group");

    async start(): Promise<void> {
        theme.follow();
        if (!(this.select instanceof HTMLSelectElement)) {
            return;
        }
        const select = this.select;
        select.addEventListener("change", () => {
            settings.set(TaskSync.DEFAULT_GROUP_KEY, select.value === "" ? null : select.value).catch((err: unknown) => {
                console.error(err);
                ui.toast("The default list could not be changed").catch(() => undefined);
            });
        });
        events.on("settings.changed", (values) => {
            this.task_settings = TaskSync.settings(values);
            this.render();
        });
        events.on("message", (message: PluginMessage) => {
            const sync = TaskSync.receive(message);
            if (sync?.type === "state") {
                this.document = sync.document;
                this.render();
            }
        });
        const [stored, values] = await Promise.all([TaskSync.read(), settings.get()]);
        this.document = stored ?? this.document;
        this.task_settings = TaskSync.settings(values);
        this.render();
        await ui.height(TasksSettingsPane.HEIGHT);
    }

    private render(): void {
        if (!(this.select instanceof HTMLSelectElement)) {
            return;
        }
        const list_groups = TaskModel.user_groups(this.document);
        const first = list_groups[0];
        const automatic = Dom.element("option", "", first === undefined ? "None" : `First list (${first.title})`);
        automatic.value = "";
        const list_options = [automatic, ...list_groups.map((group: TaskGroup) => {
            const option = Dom.element("option", "", group.title);
            option.value = group.id;
            return option;
        })];
        this.select.replaceChildren(...list_options);
        const current = this.task_settings.default_group_id;
        this.select.value = current !== null && TaskModel.group(this.document, current) !== undefined ? current : "";
    }
}

new TasksSettingsPane().start().catch((err: unknown) => console.error(err));
