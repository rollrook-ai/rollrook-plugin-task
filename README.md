# rollrook-plugin-task

Tasks for RollRook: groups of tasks with subtasks to any depth, a compact list in the dock, a full page with groups, filters and a detail panel, and the tasks with a time on RollRook's calendar. The assistant can read and change them through its tools, each change with an Undo. It ships built into RollRook as `rollrook.tasks`, and is open source as an example of a plugin with a background view, calendar items and assistant tools.

![The Tasks page: groups on the left, a group's tasks with their subtasks, and the detail panel of the selected task](screenshots/page-light.png)

## Views

The page, opened from the right strip, holds the groups, the filters (all, today, upcoming, overdue, completed) and a detail panel for the task selected: its status, group, start and due times, notes and subtasks.

![The Tasks page in the dark theme](screenshots/page-dark.png)

The dock keeps a compact list of one group beside whatever the stage shows, with the same quick add and filters.

![The Tasks list in the dock, in the light theme](screenshots/dock-light.png)

![The Tasks list in the dock, in the dark theme](screenshots/dock-dark.png)

Its pane in Settings picks the group new tasks go to when none is named.

![The Tasks settings pane, in the light theme](screenshots/settings-light.png)

![The Tasks settings pane, in the dark theme](screenshots/settings-dark.png)

## Usage

    npm install
    npm run dev        # the views in a browser, against the SDK's mock host
    npm test
    npm run build      # dist/, the plugin folder RollRook loads
    npm run pack       # rollrook.tasks-1.0.0.rrplugin

It depends on [@rollrook-ai/sdk](https://github.com/rollrook-ai/rollrook-sdk) and its command line through `file:../rollrook-sdk/...`, so a checkout of the SDK must sit beside this one.

See the SDK's [protocol](https://github.com/rollrook-ai/rollrook-sdk/blob/main/docs/protocol.md) for how views, calendar items and the assistant's tools work.
