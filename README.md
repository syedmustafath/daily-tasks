# Velocity

A single-file daily planner (`index.html`): pick 15 tasks, schedule them, run pomodoros, track stats.
Installable as a PWA. Optional Supabase sync and Google Calendar push.

## Workspaces
A pill row under the header switches between **Professional**, **Personal** and **Project**. Each workspace has its own days, tasks, events, pomodoros and carry-over, and its own Google Calendar. Tap **✎** to rename, recolour or delete the active workspace, **＋** to add one (up to 12; past four they collapse into **More ▾**). The last workspace you used is reopened next time.
- XP, level, streak, badges and brands are shared, so work in any workspace counts. Stats has a workspace filter.
- **Assigned** tasks from teammates appear under Professional only.
- Your existing data became Professional. Workspaces are saved in the same planner record (save format v6). Update every device or browser tab before using workspaces, because an old open copy could overwrite the new data.

## Team sign-in and sync (Supabase)
Each person signs in with email and password and gets their own private planner, synced across their devices.
New accounts are **pending** until an admin approves them. Without `SUPABASE_URL` / `SUPABASE_ANON_KEY` in `config.js`,
the app runs local-only with no sign-in.

One-time setup:
1. Open `supabase/schema.sql` and change `admin@example.com` (marked `<<< EDIT ME`, one place only) to your admin email.
2. Run the whole file in the Supabase SQL editor.
3. In Supabase, **Authentication → Providers → Email**, keep **Confirm email** on. The admin role is only granted once that email is confirmed.
4. Open the app, choose **Create an account** with the admin email and confirm it from your inbox, then sign in. You are the admin, and your existing single-user data is copied into your account.
5. Teammates create their own accounts. You get a **👥 Team** button showing the pending count; open it to **Approve**, **Make admin**, **Remove admin** or **Revoke** people.

If the admin signed up before you ran the SQL, that is fine: the script creates profiles for existing accounts and promotes the admin if their email is confirmed.
Access is enforced by row-level security in the database, not just the UI. Passwords are handled by Supabase Auth and never stored by this app.

## Assigned tasks
When signed in, the planner is three panels side by side: **Tasks / Calendar / Assigned** (three tabs on a phone).
- **+ Assign** creates a task for one or more teammates (or yourself), with optional notes and due date. There is no limit on assigned tasks; the 15-task cap applies only to your personal daily list.
- **To me** lists what others assigned you; tick the circle to mark it done. **By me** lists what you assigned, with edit and delete.
- **📋 Report** shows completion rate, open and overdue counts, on-time rate and average time to finish, per person and per task, filterable by period, with a CSV download. Admins can report on everyone; other members see tasks they assigned or received.

**WhatsApp:** each person saves their number once (⚙ Settings → My WhatsApp number, country code, digits only; an admin can also add numbers from the Team screen). After you assign a task, a dialog shows a green **Send on WhatsApp** button per person that opens WhatsApp with the message ready. A 💬 button on each "By me" task lets you send it again as a nudge. You press Send yourself; nothing is sent automatically. Teammates can see each other's numbers.

Re-run `supabase/schema.sql` once after updating to create the `assignments` table.

## Progress and gamification
A strip under the header shows today's **goal ring** (tasks done of tasks planned), your **level** and XP, your **streak** and your **badges**. Click any of them for the full Progress screen: how XP is earned, the streak rules, all badges, and **partner progress** with milestones per brand (5 🌱, 10 🥉, 25 🥈, 50 🥇, 100 💎).
- XP: 10 per task (+10 for P0, +6 P1, +3 P2, +1 P3), +5 for finishing a carried-over task, +5 per pomodoro, +20 for clearing every task on a day with 3 or more.
- Streak: a day counts with a finished task or pomodoro. One missed day per week (Sun to Sat) is forgiven, and Fri and Sat with nothing planned never break it.
- XP is only ever added: un-ticking or deleting a task doesn't remove it, and ticking again doesn't pay twice. Past work is credited the first time you open the app after this update.
- It all lives in your own planner data (no extra database tables) and syncs with it.

## Permanent task record and export
Everything that happens to a task is appended to the `task_events` table in Supabase: created, completed, reopened, renamed, re-prioritised, tagged with a brand, scheduled or unscheduled, repeat on/off, carried over, deleted, plus pomodoros per day. Assigned tasks are logged by database triggers, so even deleted ones stay on record. Rows can't be edited or deleted. Events are queued on the device first and sent when online.

Admins: **⚙ Settings → Export data** downloads either a **task summary** (one row per task: status, brand, priority, hours to complete, times carried over, edits, duration and more) or the **full event history**, optionally limited by date. Re-run `supabase/schema.sql` to enable it. Tasks that existed before this was added are recorded the next time their owner opens the app.

## Brand / partner tags
Tag a task with a brand in its edit dialog (click the task).
The dropdown starts with the names in `brands.js` (282 from your spreadsheet). Type a name that isn't there and it is added to your list automatically (matching is case-insensitive, so "shikho" picks "Shikho").
Added names are saved with your planner. The Stats page has a **By brand** panel showing tasks done per brand.

## Google Calendar push
Each workspace pushes to its own calendar, **Velocity – <workspace name>**, created on the first push (and recreated if you delete it in Google). The **📅 Push to Google Calendar** button (under the schedule) creates events for the day you're viewing in the open workspace:
scheduled tasks and your events, coloured by priority. Pressing it again **updates** them (no duplicates),
and removes events for tasks you've since unscheduled or deleted. Nothing outside Velocity's own events is touched.

One-time setup (free):
1. Go to <https://console.cloud.google.com/>, create a project (e.g. "Velocity").
2. **APIs & Services → Library →** enable **Google Calendar API**.
3. **APIs & Services → OAuth consent screen:** user type *External*, fill the app name and your email,
   add the scopes `.../auth/calendar.events` and `.../auth/calendar.app.created` (the second lets Velocity create its own calendars), and add your own Google account under **Test users**.
4. **Credentials → Create credentials → OAuth client ID →** type **Web application**.
   Under **Authorised JavaScript origins** add the exact URL you open the app from
   (e.g. `https://<you>.github.io` and/or `http://localhost:8123`). `file://` pages cannot use Google sign-in,
   so the app must be served over http(s).
5. Copy the client ID into `config.js` as `window.GOOGLE_CLIENT_ID`.

If you set this up before workspaces, add the second scope and sign in again once. Events pushed earlier stay in your primary calendar; they are not moved.

The first push opens a Google sign-in popup; later pushes in the same session reuse the token.
Apps in "Testing" mode ask you to sign in again after about a week; publish the consent screen to avoid that.
