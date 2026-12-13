# Workspaces — design (approved)

## Intent
Keep professional, personal and project tasks on separate calendars, and make switching between them one tap.

## Goals
- Each workspace has its own days, tasks, events, pomodoros and carry-over.
- A pill row under the header switches workspaces instantly; the active pill's colour tints the header.
- Add, rename, recolour and delete workspaces. Default set: Professional, Personal, Project. Existing data becomes "Professional".
- Each workspace pushes to its own Google Calendar ("Velocity – <name>"), created on first push and remembered per workspace.
- Last-used workspace is remembered. The 15-task cap applies per workspace.

## Non-goals
- No cross-workspace moving of tasks in v1; no per-workspace gamification.

## Decisions
- XP, level, streak, badges and brand list stay global (`state.game`, `state.brands`).
- Assigned tasks (Supabase table) show under Professional only.
- Stats get a workspace filter (All / each workspace).
- More than ~4 workspaces: extra pills collapse into a "More" menu.
- Deleting a workspace needs confirmation; the last one can't be deleted.

## Approaches considered
1. **Per-workspace days map inside the one saved blob** (chosen): `state.ws[id].days`, same storage and sync row, so no database change.
2. Separate localStorage key and Supabase row per workspace: more sync and migration work, no extra benefit.
3. Tag each task with a workspace and filter: tasks share one calendar, which defeats "separate calendars".

## Data
`serialize()` v6: `{v:6, workspaces:[{id,name,color,gcal}], wsCur, ws:{id:{days,cur}}, ptimer, undo, brands, game}`. `load()` migrates v5 (`days`) into a "Professional" workspace.
