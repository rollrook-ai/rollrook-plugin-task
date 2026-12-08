import { assistant } from "@rollrook-ai/sdk";
import type { JsonObject, ToolContext } from "@rollrook-ai/sdk";
import manifest from "../rollrook-plugin.json";
import { TaskStore } from "./task-store.js";
import { TaskTools } from "./task-tools.js";

if (import.meta.env.DEV) {
    const { MockHost } = await import("@rollrook-ai/sdk/mock");
    MockHost.install({ manifest });
}

/**
 * The hidden page RollRook keeps loaded: it owns the tasks, answers the
 * assistant's tools, follows drags on the calendar and keeps the calendar's
 * items and the window groups' counts and tickers up to date.
 */
class TasksBackground {
    private readonly store = new TaskStore();
    private readonly tools = new TaskTools(this.store);

    async start(): Promise<void> {
        for (const name of TaskTools.LIST_TOOLS) {
            const run = (input: JsonObject, context: ToolContext) => this.tools.run(name, input, context);
            assistant.tool(name, TaskTools.LIST_CONFIRMED_TOOLS.includes(name)
                ? { run, preview: (input: JsonObject) => this.tools.preview(name, input) }
                : { run });
        }
        await this.store.start();
    }
}

new TasksBackground().start().catch((err: unknown) => console.error(err));
