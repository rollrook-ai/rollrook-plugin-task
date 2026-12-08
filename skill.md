---
name: tasks
description: Keep the user's tasks in the Tasks plugin — add, find, schedule, complete, move and delete tasks, subtasks and task groups. Use whenever the user mentions something they have to do, a deadline, or asks what is on their plate.
---

# Tasks

The user keeps their to-dos in the Tasks plugin: task lists called groups, one for each of their window groups and others of their own, each holding tasks, and tasks holding subtasks to any depth. A task has a title, optional notes, an optional start and an optional due, and a status: `todo`, `in_progress`, `blocked` or `done`. Tasks with a time show on the user's calendar. Use these tools whenever the user asks to remember, plan, schedule, check off, move or review something they have to do, or asks what is on their plate.

## Reading first

- Call `list_groups` before adding to a group you have not seen in this conversation. It also gives the current time (`now`) and the Mac's time zone; read relative dates such as "tomorrow" or "next Friday" against that `now`, not against your own idea of the date.
- Call `list_tasks` to find a task's id before changing or deleting it. Narrow it with `group`, `text`, `due_from`/`due_to` or `parent` rather than listing everything. Finished tasks are left out unless `include_done` is true; `status` narrows to one status, such as what is blocked.
- What is overdue: `list_tasks` marks those tasks with `overdue: true`. What is due today: `due_from` and `due_to` both set to today's date.

## Times

- Every time is ISO 8601 in the Mac's time zone. Give a date alone (`2026-12-05`) when the user names a day without a time; it means the whole day. Give a date and time (`2026-12-05T14:30`) when they name a time. Do not add an offset unless the user names another time zone; then convert to the Mac's zone.
- `due` is when the task must be done; `start` is when work on it begins. A task with both shows as a block on the calendar, one with a due alone as a deadline. Set a start only when the user gives one or asks to schedule the work.
- Set a time to `null` with `update_task` to clear it.

## Groups

- There are two kinds of groups. Each of RollRook's window groups gets its own task list, named after the window group and renamed with it; `list_groups` gives it with `window_group` set, and lists the window groups that have no list yet under `window_groups_without_list`. The user's own lists, which they make themselves, have `window_group: null`; a list kept from a window group the user removed becomes one of these.
- In a window group's board, tasks go to that group's list by default: when the user asks from a window group (beside its windows, on its board or in one of its tabs), `add_task` without `group` or `parent` files the task into that window group's list, making the list if it has none. Name another group only when the user asks for it.
- Outside a window group, do not guess a group. Without `group` (or `parent`), `add_task` uses the user's default group, or the only list of their own; when there are several and no default, it fails and lists them. Then ask the user which one, naming the choices, unless the conversation makes it plain.
- Name a group by its id or its exact title, or a window group by its name or id; a window group without a list gets one when a task is added or moved to it. Create a new group with `add_group` only when the user asks for one. A window group's list takes its window group's name and cannot be renamed; the user renames the window group instead.

## Subtasks

- Break a task into steps by adding each with `parent` set to the task's id; subtasks stay in their parent's group.
- Move a task with `update_task`: `group` moves it with its subtasks to the top level of that group, `parent` moves it under another task (`null` to the top level), `position` places it among its siblings.

## Status

- Set `status` with `update_task` as work moves: `in_progress` when the user starts on something, `blocked` when they are waiting on someone or something, `done` when it is finished, `todo` to put it back. Say "In Progress", "Blocked" and so on in plain words, never the raw values.
- Only `done` counts as finished; tasks in progress or blocked still show as open and overdue.

## Changes and deletions

- Every change returns an `undo` the user can press; you do not need to ask before adding or updating, but say briefly what you did, with the task's title, group and times in plain words.
- `delete_task` and `delete_group` remove subtasks and tasks with them, and the user approves each on a card before it runs. Delete only what the user asked for; to tidy up finished work, prefer marking tasks done.
- When the user asks to put back something deleted, call `restore_deleted` with the `trash_id` from the deletion's undo.

## Talking about tasks

- Refer to tasks by their titles, never by ids. Give times as the user would say them ("tomorrow at 2:30 pm", "Friday"), in the Mac's time zone.
- Keep titles short and actionable; put details in `notes`.
