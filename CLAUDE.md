# BCS Tracker — project guide for agents

A small web app where two people (**Esha** and **Fahim**) track their BCS (Bangladesh Civil Service) exam preparation week by week. There is no login: a switch at the top picks whose tracker is shown. The UI text is in **Bangla**.

- Live site: https://bcs-tracker-lyart.vercel.app
- GitHub: https://github.com/esha8di/BSC-tracker (branch `main`)
- Hosting: Vercel project `bcs-tracker`. **Every push to `main` deploys to production automatically.**
- Database: MongoDB Atlas (database `myapp`), via Mongoose.

## Features (what the user sees)

The page has **two sections**, picked by a switch under the header (`🎓 বিসিএস` | `💻 আইটি জব`). Each section has its own tabs; the header title changes with the section. Items 1–3 are the BCS section, item 4 is the IT-job section.

1. **Weekly table** (tab `📅 সাপ্তাহিক টেবিল`)
   - Columns = 7 weekdays, **week starts Saturday** (শনিবার … শুক্রবার), with Bangla dates; today's column is highlighted.
   - Rows = BCS subjects (from `backend/subjects.js`). Bangla and English are each split into "ভাষা ও ব্যাকরণ" and "সাহিত্য".
   - Each cell holds topic names the person studied that day. Several topics per cell, separated by comma or new line.
   - Topics in a cell show as **coloured tags**: red = not completed (`pending`), green = completed (`done`), grey = not in the topic list. Tapping a tag toggles red/green.
   - Tap the blank part of a cell or the ✎ button to edit its text. Saves automatically (debounced 700 ms while typing; a "final" save when leaving the cell).
   - Change week by swiping left/right (touch), the ‹ › buttons, or ← → keys. `এই সপ্তাহ` jumps to the current week.
2. **Topic list** (tab `📋 টপিক তালিকা`)
   - One card per subject listing that person's topics with their red/green status and a done/total count.
   - Filled automatically from the weekly table (when a cell is left), and editable: rename, delete (×), add new, toggle status (✓/✗ button).
   - The list and the table share the same status: changing colour in one place changes it in the other.
3. **Study materials** (tab `📚 ম্যাটেরিয়াল`)
   - Left sidebar lists the subjects (with counts); the selected subject's card is shown on the right (selection remembered in `localStorage` key `bcs-mat-subject`). On phones the sidebar becomes a horizontal strip on top.
   - **Simple list — no colours / done status** (the user asked for this). **One add box only**: if the text is an http(s) URL it is saved with `link` = that URL and shown as a clickable link (opens new tab); otherwise it is plain text. Items can only be deleted (×) — no rename / link editing. Card badge = count.
   - Independent from the weekly table (not auto-filled).
   - The `Material.status` field still exists in the model/API but the UI does not use it.
4. **IT job section** (switch `💻 আইটি জব`) — independent from all BCS data.
   - **Job tracker** (tab `💼 জব ট্র্যাকার`): job posts with position (required), company, link, deadline (date), status and note. One form at the top adds a post; ✎ on a card loads it into the same form for editing. Status is changed from the dropdown on each card: `saved` আবেদন বাকি, `applied` আবেদন করেছি, `exam` পরীক্ষা, `interview` ইন্টারভিউ, `offer` অফার পেয়েছি, `rejected` বাদ পড়েছি (each has its own colour). Filter chips by status. Cards are sorted: upcoming deadlines (soonest first), no deadline, past deadline, rejected last. A deadline ≤3 days away on a not-yet-applied post is shown in red.
   - **Job prep** (tab `🧠 জব প্রস্তুতি`): topics with a name, a free-text description, a **date** (picked in the add form, default today; shown in Bangla on the card) and a **red/green done status** (✗/✓ button toggles; whole card is tinted red = `pending`, green = `done`). Sorted by date, newest first. Summary shows total / done / pending. Name edits save on Enter/leaving; description saves while typing (debounced 800 ms) and when leaving the box. Delete with ×. Old topics saved before the date field existed have `date: ''` — the frontend shows their `createdAt` day instead; missing `status` = `pending`.
5. **Two people**: Esha (teal accent) and Fahim (indigo accent). Each has separate data in every tab. Last selected person and tab are remembered in `localStorage` (`bcs-user`, `bcs-view`, plus `bcs-view-bcs` / `bcs-view-job` = last tab of each section).

## Tech stack and files

Plain HTML/CSS/JS frontend (no framework, no build step) + Node.js/Express API + MongoDB.

```
api/index.js            Vercel serverless entry — just exports backend/app.js
backend/app.js          Express app: all API routes, DB connection (connectDB), data migration
backend/server.js       Local runner: app.listen(PORT) — used by `npm start`
backend/models/Entry.js One weekly-table cell: { user, date, subject, topic }  unique (user, date, subject)
backend/models/Topic.js One topic-list item:  { user, subject, name, date, status }  unique (user, subject, name)
backend/models/Material.js One study material: { user, subject, name, link, status }  (no unique constraint)
backend/models/Job.js   One IT job post: { user, title, company, link, deadline ('' or YYYY-MM-DD), status, note }
backend/models/PrepTopic.js One IT-job prep topic: { user, name, description, date, status }
backend/subjects.js     The table rows (id + Bangla name + group). Edit here to add/rename subjects.
backend/users.js        The two people (id + display name).
backend/.env            MONGO_URI (+ PORT). SECRET — never commit, never print.
frontend/index.html     Page shell (header, person switch, tabs)
frontend/style.css      All styles (responsive; phone layout under 760px)
frontend/app.js         All client logic: rendering, saving, swipe, topic list
vercel.json             outputDirectory=frontend, rewrite /api/(.*) -> /api
package.json (root)     Dependencies for Vercel + `npm start` (runs backend/server.js)
backend/package.json    Same deps; lets `cd backend && npm start` also work
```

## Data model rules

- `date` is a string `YYYY-MM-DD` in **local time** (frontend uses `toISO()`; never `toISOString()` on a local date).
- `user` must be an id from `backend/users.js`; `subject` must be an id from `backend/subjects.js`. The API rejects others.
- **Never change an existing `id`** in `users.js` or `subjects.js` — it is stored in MongoDB. Changing `name` is safe. New subjects/users can be added freely.
- `Topic.status` is `'done'` or `'pending'` (default). Old documents may have no `status`; treat missing as `pending` (frontend `statusOf()`).
- Splitting cell text into topics must stay identical in `backend/app.js` and `frontend/app.js` (`splitTopics`: split on `\n , ;`, trim, collapse spaces, max 200 chars, dedupe).
- Topics are added to the list only on a **final** save (leaving the cell), so half-typed words don't end up in the list.
- Deleting a topic from the list does not change the table; editing a table cell never removes list items.

## API (all JSON)

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/api/subjects` | — | rows of the table |
| GET | `/api/users` | — | the two people |
| GET | `/api/week` | `?user=&start=YYYY-MM-DD` | entries for start..start+6 |
| PUT | `/api/entry` | `{ user, date, subject, topic, final }` | upsert; empty topic deletes; `final:true` also adds topics to the list and returns them |
| GET | `/api/topics` | `?user=` | that person's topic list |
| POST | `/api/topics` | `{ user, subject, name, status?, date? }` | 409 if duplicate |
| PATCH | `/api/topics/:id` | `{ name?, status? }` | 409 if rename collides |
| DELETE | `/api/topics/:id` | — | |
| GET | `/api/materials` | `?user=` | that person's materials |
| POST | `/api/materials` | `{ user, subject, name, link?, status? }` | link must be http(s) or empty |
| PATCH | `/api/materials/:id` | `{ name?, link?, status? }` | |
| DELETE | `/api/materials/:id` | — | |
| GET | `/api/jobs` | `?user=` | that person's job posts |
| POST | `/api/jobs` | `{ user, title, company?, link?, deadline?, status?, note? }` | status one of `Job.STATUSES`; link http(s) or empty; note ≤ 2000 |
| PATCH | `/api/jobs/:id` | any of the fields above except user | |
| DELETE | `/api/jobs/:id` | — | |
| GET | `/api/prep` | `?user=` | that person's job-prep topics |
| POST | `/api/prep` | `{ user, name, description?, date?, status? }` | description ≤ 5000 chars; date YYYY-MM-DD (default: server's today) |
| PATCH | `/api/prep/:id` | `{ name?, description?, date?, status? }` | |
| DELETE | `/api/prep/:id` | — | |

Routes after `/api/users` call `connectDB()` first (cached connection; works on Vercel serverless). `migrate()` runs once per connection and is idempotent.

## Run locally

```
cd "d:\BCS tracker"
npm install
npm start            # http://localhost:3000
```
`backend/.env` must contain `MONGO_URI`. To test without disturbing the running app, use another port: `PORT=3005 node backend/server.js`.

## Testing changes

There is no automated test suite. Before pushing:
1. `node --check backend/app.js` and `node --check frontend/app.js`.
2. Start a server on a spare port and exercise the API with `curl`. **This is the real production database** — use test data dated `2000-01-01` and delete it afterwards (`Entry.deleteMany({date:'2000-01-01'})`, `Topic.deleteMany({date:'2000-01-01'})`). Materials, jobs and prep topics have no date: start their name/title with `ZZTEST` and delete with `Material.deleteMany({name:/^ZZTEST/})`, `Job.deleteMany({title:/^ZZTEST/})`, `PrepTopic.deleteMany({name:/^ZZTEST/})`. Never delete or modify Esha's or Fahim's real data.
3. Stop only the server process you started (find it by its port).

## Making a change and publishing it

1. Make the change; keep UI text in Bangla, matching the existing style.
2. Test as above.
3. Check no secret is staged: `git status` — `backend/.env` must never appear (it is in `.gitignore`).
4. Commit and push to `main`:
   ```
   git add -A
   git commit -m "Short description of the change"
   git push
   ```
5. Vercel deploys automatically in ~1 minute. Check with `vercel ls` (newest row should be `● Ready`, Production) and open https://bcs-tracker-lyart.vercel.app.

## Gotchas

- **Secrets:** `MONGO_URI` contains the DB password. It lives only in `backend/.env` (local) and as a Vercel **Secret** env var. Never commit it, paste it in code, or echo it in output.
- The password contains `@`, which must be written as `%40` in the URI.
- Atlas Network Access must allow `0.0.0.0/0`, because Vercel IPs change.
- Per-deployment URLs (`bcs-tracker-xxxx-...vercel.app`) are behind Vercel login; always share the production URL above.
- No login: anyone with the link can view and edit. Don't add features that expose more than the tracker data.
- `.vercelignore` keeps `.env` and `node_modules` out of Vercel uploads.
- `mongoose.set('bufferCommands', false)` — queries fail fast if the DB is down; the API returns 503 `Database not connected`.
