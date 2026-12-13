# Workspaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Professional / Personal / Project workspaces, each with its own days, tasks, events and Google Calendar, switched from a pill row under the header.

**Architecture:** `state.days` / `state.cur` stay the *active* workspace's live data, so almost all existing code is untouched. Inactive workspaces are parked in `state.ws[id]={days,cur}`. `switchWs(id)` parks the current one and loads the target. Global features (XP, streak, badges, brand counts, task ledger) read `mergedDays()`, which combines every workspace. Same single saved blob and Supabase row, so no database change.

**Tech Stack:** Single-file vanilla JS app (`index.html`). Tests: Playwright (pre-installed) driving the page over `file://` with no Supabase config, run with plain `node`.

**Spec:** `docs/superpowers/specs/2026-12-13-workspaces-design.md`

## Global Constraints
- Save format `v:6`: `{v:6, workspaces:[{id,name,color,gcal}], wsCur, ws:{id:{days,cur}}, ptimer, undo, brands, game}`. Active workspace's days are written into `ws[wsCur]` by `serialize()`.
- Default workspaces: `pro` "Professional", `per` "Personal", `prj` "Project". v5 data migrates into `pro`.
- 15-task cap (`MAX`) applies per workspace (already true because it is per day).
- XP, level, streak, badges and `state.brands` are global.
- Assigned panel only when active workspace id is `pro`.
- Google: calendar named `Velocity – <name>`, id saved on the workspace as `gcal`. Scope becomes `https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.app.created`.
- Deleting asks for confirmation; the last workspace can't be deleted. Max 12 workspaces; names trimmed, 1–24 chars.
- More than 4 workspaces: pills after the 4th (plus none-active ones) collapse into a "More ▾" menu; the active workspace is always shown as a pill.

## Review Focus
- Switching while a pomodoro timer runs: timer stays global and keeps running.
- Undo after switching: undo snapshot is cleared on switch so it can't restore another workspace's days.
- A task created in Personal must not appear in Professional's stats, calendar or Google push; but it must count toward the global streak and XP.
- Loading a v5 save (and a Supabase row of v5) must land everything in Professional with nothing lost.
- Deleting the active workspace must switch to another one first; a stale `wsCur` in a save must fall back to the first workspace.

---

### Task 1: Workspace data model, migration, global merge

**Files:**
- Modify: `index.html` (state ~L448, `serialize` ~L455, `load` ~L1729, `gameUpdate`/`streakRun`/`brandCounts` ~L858–890, `ledIndex` ~L941)
- Create: `tests/workspaces.test.js`

**Interfaces:**
- Produces: `state.workspaces: {id,name,color,gcal}[]`, `state.wsCur: string`, `state.ws: {[id]:{days,cur}}` (inactive ones only), `mergedDays(): {[day]:{tasks,events,pomo}}` (tasks and pomo concatenated across workspaces), `switchWs(id: string): void` (parks active, loads target, clears `state.undo`, calls `save()` and `render()`), `curWs(): workspace`.
- Test helper in `tests/workspaces.test.js`: `open(seed?: object): Promise<{page, close}>` launches chromium, loads `file://<repo>/index.html`, pre-seeding `localStorage["today15.v4"]` with `seed` when given.

- [ ] **Step 1: Write failing tests** in `tests/workspaces.test.js` (use `assert` from node, `require('playwright')`):
  - `migrates v5 save into Professional`: seed `{v:5,days:{"2026-12-13":{tasks:[{id:"a",text:"X",done:true}],events:[],pomo:[]}},cur:"2026-12-13"}`; assert `state.workspaces.map(w=>w.name)` equals `["Professional","Personal","Project"]`, `state.wsCur==="pro"`, and `state.days["2026-12-13"].tasks[0].text==="X"`.
  - `switch isolates days`: add a task via `state.tasks.push(...)`-style helper in page, `switchWs("per")`, assert `state.tasks.length===0`, `switchWs("pro")`, assert the task is back.
  - `serialize round-trips`: after the above, `JSON.parse(localStorage["today15.v4"]).ws.pro` has the task and `.v===6`.
  - `mergedDays counts all workspaces`: task done in `per` makes `streakRun().cur>=1` while active is `pro`, and `brandCounts` includes its brand.
  - `switch clears undo`: set `state.undo={days:{},cur:"2026-12-13"}`, `switchWs("per")`, assert `state.undo===null`.
  - `stale wsCur falls back`: seed v6 with `wsCur:"gone"`; assert `state.wsCur==="pro"`.
- [ ] **Step 2: Run** `node tests/workspaces.test.js` — expect FAIL (`state.workspaces` undefined).
- [ ] **Step 3: Implement** the model: extend `state`; `serialize()` builds `ws` from parked workspaces plus the active one's filtered days and writes v6; `load()` accepts v6 (validated: unique ids, names, hex colors, falls back as above) and v5/older (everything into `pro`, default three workspaces); `switchWs`, `curWs`, `mergedDays`. Replace `Object.entries(state.days)` / `Object.keys(state.days)` with `mergedDays()` in `streakRun`, `brandCounts`, `gameUpdate`, `ledIndex` only. `backfillTs` also runs after `switchWs`.
- [ ] **Step 4: Run** the test file — expect all PASS. Also open the app manually path-free: no console errors (`page.on('pageerror')` asserted empty in each test).
- [ ] **Step 5: Commit** `git add index.html tests/workspaces.test.js && git commit -m "Add workspace data model with v5 migration and global merge"`.

### Task 2: Pill switcher and workspace management

**Files:**
- Modify: `index.html` (header markup ~L361, CSS near `.datenav` ~L218, `render()` ~L1431, new `renderWs()`)
- Test: `tests/workspaces.test.js`

**Interfaces:**
- Consumes: `state.workspaces`, `state.wsCur`, `switchWs`.
- Produces: `addWs(name: string, color: string): string` (returns id), `renameWs(id, name)`, `recolorWs(id, color)`, `deleteWs(id)` (switches away first when active; refuses the last one), `renderWs()` (called from `render()`), and a `--wsc` CSS variable on `<html>` set to the active colour, which tints the `<header>` bottom border and the `.bar`.
- DOM: `<nav id="ws" class="wspills" aria-label="Workspaces">` between `<header>` and `.bar`; pills are `<button role="tab" aria-selected>` with `data-id`; trailing `＋` button `#wsadd`; "More ▾" button `#wsmore` with menu `#wsmenu`; long-press or a small ✎ on the active pill opens an edit dialog (name input, 8 colour swatches, Delete) using the existing modal pattern (`#modal`/`#dlg`, see `openHours`).

- [ ] **Step 1: Write failing tests**: pills render three buttons with names in order and the `pro` one `aria-selected="true"`; clicking Personal pill makes `state.wsCur==="per"` and `html.style --wsc` equals Personal's colour; `addWs("Acme", "#16a34a")` adds a pill and caps at 12 (13th returns without adding); with 6 workspaces only 4 pills + the active one show and the rest are in `#wsmenu`; `deleteWs` on the active workspace switches to another and removes it; deleting the last remaining one is refused; reload keeps `wsCur` (last used).
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** markup, CSS (pill row scrolls horizontally on phones, 44px touch targets, uses existing `--soft`/`--line`/`--ink` tokens; active pill filled with its colour and `--onacc` text; respects the three themes), `renderWs`, the four management functions, and the edit dialog. Default colours: Professional `#2563eb`, Personal `#16a34a`, Project `#d97706`. Each management function calls `save()` and `render()`.
- [ ] **Step 4: Run** tests — expect PASS. Take a 390px-wide and a 1280px-wide Playwright screenshot to the scratchpad and check the pills fit and the header tint shows.
- [ ] **Step 5: Commit** `git commit -am "Add workspace pill switcher and management dialog"` (include the test file).

### Task 3: Per-workspace stats, Assigned panel, Google Calendar, docs

**Files:**
- Modify: `index.html` (`computeStats` ~L1357, `asgInit`/`setAsgCol`/`renderTabs` ~L806–811 and ~L1423, `pushToGoogle` ~L1315, `GSCOPE`/`GAPI` ~L1284, `gStore`), `README.md`
- Test: `tests/workspaces.test.js`

**Interfaces:**
- Consumes: `curWs()`, `state.workspaces`, `mergedDays()`.
- Produces: `statsWs: "all"|id` (module variable, default `"all"`), a workspace `<select id="swsel">` or pill group in the Stats header; `gcalFor(tok: string, ws): Promise<string>` returns the Google calendar id, creating `Velocity – <name>` via `POST https://www.googleapis.com/calendar/v3/calendars` when `ws.gcal` is empty, and recreating it on 404; `gStore()` shape becomes `{[wsId]:{[day]:string[]}}` with the old flat `{[day]:[...]}` migrated under `pro` on first read.

- [ ] **Step 1: Write failing tests**: stats with `statsWs="per"` count only Personal tasks, `"all"` counts both; Assigned panel hidden (`body.hasasg` toggled off / `#cols` has no asg tab) when `wsCur!=="pro"` and back on `pro`; with `window.fetch` stubbed in the page: pushing from Personal calls `POST /calendars` once with `summary:"Velocity – Personal"`, stores the returned id in `curWs().gcal`, and uses `/calendars/<id>/events` for events; a second push does not create another calendar; a 404 on the calendar triggers recreation; the old flat `velocity.gcal` store is read as Professional's.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** stats filter (`computeStats` reads days for the chosen workspace(s); streak shown stays global), Assigned visibility by workspace (assigned data keeps loading; only the UI is hidden and `renderTabs` skips the tab), `pushToGoogle` using `gcalFor` and the per-workspace store, new `GSCOPE`, `gcal()` taking the full events URL base per workspace. Update the push message to name the calendar. Update `README.md`: new Workspaces section, and note that the Google OAuth consent screen needs the extra scope `.../auth/calendar.app.created` and users reconnect once.
- [ ] **Step 4: Run** tests — expect all PASS; run the whole file once more and confirm zero page errors.
- [ ] **Step 5: Commit** `git commit -am "Per-workspace stats, assigned panel and Google calendars"` (include README and tests).

---
Self-review: spec coverage — switcher/tint (T2), add/rename/recolour/delete + More menu (T2), per-workspace data and v5 migration (T1), per-workspace Google calendar (T3), remembered workspace (T1/T2), global XP/streak (T1), Assigned under Professional (T3), stats filter (T3), cap per workspace (inherent; no task needed).
