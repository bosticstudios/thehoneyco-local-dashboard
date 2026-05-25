# The Honey Co. Dashboard — Project Knowledge

This is the entry point for any Claude Code session working on this repo. Read this file first, then follow the pointers in the **Detail docs** table to the 1–2 pages relevant to the current task. The repo is the ground truth for code; the docs in `docs/project/` are the ground truth for *intent* — why the code looks like it does.

## Project at a glance

Internal inventory + delivery tracker for The Honey Co. It's a fully local **single-page web app** (no server, no install) that reads & writes plain `.txt` NDJSON files in a user-connected folder via the File System Access API. Originally a Next.js + Postgres + Drizzle app (still in `dashboard.thehoneyco.com.zip`); reimplemented here as a Chromium-only HTML/CSS/JS app to remove the server dependency. The app refuses to run without a connected `data/` folder — no browser-storage fallback.

## Current phase

See `docs/project/state.md`. That is the only doc that changes every turn.

## Detail docs

| Doc          | When to read                                                                          |
| ---          | ---                                                                                   |
| `state.md`   | Always — current phase, immediate next step, pending manual actions, known tech debt. |
| `stack.md`   | Touching dependencies, the runtime model, or anything that affects how the app loads. |

The doc set grows organically. When a turn introduces a kind of fact that doesn't have a home — recurring conventions, known failure modes, a stack-level decision, an external service, a content model — create a new doc in `docs/project/` and add a row above. See "Growing the doc set" below for the rule of thumb.

## Ground-truth sources — do NOT duplicate in docs

These files are the record. Docs reference them rather than restating their contents. Populate this table as ground-truth sources are introduced.

| Source                  | Owns                                                                                  |
| ---                     | ---                                                                                   |
| `honey-dashboard.html`  | DOM structure, element IDs that JS hooks into, script load order.                     |
| `js/state.js`           | Canonical entity shape (see `normProduct`/`normField`/etc.) + delivery validation.    |
| `data/*.txt`            | Live data (newline-delimited JSON, one record per line).                              |

## Doc maintenance — every code-modifying turn

After landing a change, run a **two-step turn checklist** before summarizing:

1. Invoke the `code-reviewer` subagent on the modified files. Surface CRITICAL findings to the user before they merge.
2. Invoke the `docs-updater` subagent. It will diff the working tree against doc claims and update only the docs whose facts changed — or propose a new doc if a recurring kind of fact has nowhere to live.

If the turn was doc-only, skip both — there is nothing to review and nothing for `docs-updater` to do beyond the work itself.

## What changes which doc

| Change in this turn                                              | Update                  |
| ---                                                              | ---                     |
| Step finished, manual action surfaced, tech-debt note discovered | `state.md`              |
| Runtime dependency added/removed, runtime model shift            | `stack.md`              |
| Doc structure change (file added/removed/renamed)                | This file (`CLAUDE.md`) |

Add rows as new docs are introduced. This table is the authoritative mapping for the `docs-updater` subagent.

## Growing the doc set

A new doc is warranted when **a kind of fact has shown up more than once and has nowhere to live**. Examples (illustrative, not prescriptive):

- Conventions recurring across files → `conventions.md`
- Lessons learned that would bite a future agent → `gotchas.md` (append-only)
- Stack-level decisions and the reasoning behind them → `stack.md`
- Where things live and placement rules → `structure.md`
- How to run things → `commands.md`
- Env vars and the build-time vs runtime boundary → `env.md`
- External services, accounts, and deploy surfaces → `external-services.md`
- Content schemas and authoring rules → `content-model.md`
- Forward-looking plan beyond the current step → `roadmap.md`
- Reviewer scope and false-positive policies → `reviewers.md`

Don't create a doc preemptively. A one-off fact lives in `state.md` (if it's about the current moment). It earns its own doc only when there are enough related facts that mixing them into another doc would muddy both.

When a new doc is created, also: (1) add its row to the Detail docs table, (2) add its trigger row(s) to "What changes which doc", and (3) add any ground-truth source it points to into the Ground-truth sources table.

## How to update this doc

Update CLAUDE.md only when the **structure** of the documentation changes — a new doc joins the table, an existing doc is removed or renamed, the doc-maintenance workflow changes, or the trigger table needs a new row. Day-to-day project state changes go in `state.md`, never here.
