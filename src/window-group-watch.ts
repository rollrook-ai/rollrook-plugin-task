import { ContextApi, RollRookError, Wire, events, groups } from "@rollrook-ai/sdk";
import type { GroupsChange, WindowGroup } from "@rollrook-ai/sdk";

/**
 * RollRook's window groups as a page last heard them: read once with
 * `groups.list`, then followed through `groups.changed`. A RollRook without
 * the groups feature has none, and the page goes on without them.
 */
export class WindowGroupWatch {
    /** The feature a RollRook with window groups for plugins lists. */
    static readonly FEATURE = "groups";

    private list_groups: WindowGroup[] = [];
    private is_changed_heard = false;
    private is_on = WindowGroupWatch.is_supported();

    /** The window groups, in the sidebar's order; empty without the feature. */
    get window_groups(): WindowGroup[] {
        return this.list_groups;
    }

    /** Whether this RollRook gives plugins its window groups. */
    get is_available(): boolean {
        return this.is_on;
    }

    /**
     * Read the window groups and follow them.
     *
     * @param on_change - called with the groups after the first read and every change, and whether a group missing from them is gone: false for a first read that found none, as RollRook may not have loaded its groups yet
     */
    async start(on_change: (list_window_groups: WindowGroup[], is_removing: boolean) => void): Promise<void> {
        if (!this.is_on) {
            return;
        }
        events.on("groups.changed", (change: GroupsChange) => {
            this.is_changed_heard = true;
            this.list_groups = change.list_groups;
            on_change(this.list_groups, true);
        });
        let list_read: WindowGroup[];
        try {
            list_read = await groups.list();
        } catch (err: unknown) {
            if (err instanceof RollRookError) {
                console.error(err);
                this.is_on = false;
                return;
            }
            throw err;
        }
        if (this.is_changed_heard) {
            return;
        }
        this.list_groups = list_read;
        on_change(this.list_groups, list_read.length > 0);
    }

    /**
     * @param window_group_id - a window group's id
     * @returns the window group, or undefined when it is not one there is
     */
    find(window_group_id: string): WindowGroup | undefined {
        return this.list_groups.find((window_group: WindowGroup) => window_group.id === window_group_id);
    }

    /** Whether the RollRook the page runs in lists the groups feature. */
    private static is_supported(): boolean {
        const raw: unknown = Reflect.get(globalThis, ContextApi.GLOBAL_NAME);
        if (!Wire.is_record(raw) || !Array.isArray(raw["features"])) {
            return false;
        }
        return raw["features"].includes(WindowGroupWatch.FEATURE);
    }
}
