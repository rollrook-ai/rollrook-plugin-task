# rollrook-plugin-task

Tasks for RollRook: task lists with subtasks to any depth, one for each window group and others of the user's own, a compact list in the dock, a full page with the lists, filters and a detail panel, and the tasks with a time on RollRook's calendar. The assistant can read and change them through its tools, each change with an Undo. It ships built into RollRook as `rollrook.tasks`, and is open source as an example of a plugin with a background view, calendar items and assistant tools.

![The Tasks page: window groups and the user's lists on the left, a window group's tasks with their subtasks, and the detail panel of the selected task](screenshots/page-light.png)

## Lists

Each window group gets its own list, made the first time it is opened or a task is filed for it. The list takes the window group's name and follows its renames, and its counts (open, due today, overdue) show beside the group in the sidebar, its tasks in a ticker in the group's tab bar. When a window group is removed, its list stays among the user's own lists if it holds a task. The user's own lists, under "My lists", are not tied to any window group.

## Views

The page, opened from the right strip, holds the window groups and the user's lists, the filters (all, today, upcoming, overdue, completed) and a detail panel for the task selected: its status, list, start and due times, notes and subtasks. As a window group's tab it shows that group's list.

![The Tasks page in the dark theme](screenshots/page-dark.png)

The dock keeps a compact list beside the stage, showing the list of the window group the stage shows, with the same quick add and filters. The assistant files tasks the same way: asked from a window group, it adds to that group's list.

![The Tasks list in the dock, in the light theme](screenshots/dock-light.png)

![The Tasks list in the dock, in the dark theme](screenshots/dock-dark.png)

Its pane in Settings picks the list new tasks go to outside a window group.

![The Tasks settings pane, in the light theme](screenshots/settings-light.png)

![The Tasks settings pane, in the dark theme](screenshots/settings-dark.png)

## Usage

    npm install
    npm run dev        # the views in a browser, against the SDK's mock host
    npm test
    npm run build      # dist/, the plugin folder RollRook loads
    npm run pack       # rollrook.tasks-1.1.0.rrplugin

It depends on [@rollrook-ai/sdk](https://github.com/rollrook-ai/rollrook-sdk) and its command line through `file:../rollrook-sdk/...`, so a checkout of the SDK must sit beside this one.

See the SDK's [protocol](https://github.com/rollrook-ai/rollrook-sdk/blob/main/docs/protocol.md) for how views, calendar items and the assistant's tools work.
