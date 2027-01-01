# PostgreSQL execution status

Official check: `NOT_RUN_ENV_UNAVAILABLE`

The official check has no PostgreSQL. It reads the migrations as text, and text cannot show whether a server accepts
them. `tests/bootstrap/migrations.test.ts` holds, as text, the faults that a real server and a second reader showed. It is
no proof of the rest.

## What ran, where and when

On 29 December 2026 the six migrations ran by hand on a throw-away PostgreSQL 16.13 on a developer's Mac, over a local
socket, with invented data. They ran in the order of `packages/db/migrations/order.json`, once by a superuser and once by
an administrator without superuser.

- As they stood before, `004_compiler_jobs.sql` was refused (`function jsonb_object_length(jsonb) does not exist`), and
  the two files after it with it. No database can hold 004 or 005, so they were repaired in place.
- `harness-status/001_status_projection.sql` was refused only because it names two roles that 004 makes. Roles belong to
  the whole server: where both were already there, the old file was accepted. None of our installations did that, and a
  database that holds the old file has to be made anew.
- Repaired, all six run. Every function ran, and one organization saw no row of another in any of the 26 tenant tables.
- The rules for output digests and for the compiler's event fields take no empty value (SQL NULL, JSON null, a missing
  member), and the lists of stages, prerequisites and reviewers hold no NULL. Before, they did.
- The one function that runs with its owner's rights has a fixed search path: `pg_catalog` first, `pg_temp` last.
- An administrator without superuser needs `createrole_self_grant = 'set, inherit'` (PostgreSQL 16 or later).

From the first installation on, a migration is never changed again. A change is a new file at the end of the order.

## What did not run

- The control plane does not use this database yet: control-web keeps its data in memory.
- The worker's Python code, two workers at once, a restart, a database with old rows, PostgreSQL 17 and 18.
- No migration was deployed. Nothing here is evidence of a cluster.

## Known and open

- The operator's portfolio function sees one organization only, and no role may call it.
- An event in the outbox cannot be marked as published.
- Source cursors are compared as text, so `cursor-10` does not follow `cursor-9`.
- The worker's claim passes over a job whose third lease ran out. In the database nothing ends that job yet.
- Claiming and ending a job both trust the time that a worker of the same organization sends, not the server's clock.
- The claim statement does not move the operation from PENDING to RUNNING, and the database has no way from PENDING to
  FAILED. The store in memory does the first.
- In nine places the database does not check yet that rows agree with each other or do not go back, nor does it check who
  may review a profile or what a decision of an approval holds.
- A database that was stopped after 003 may hold an approval in PENDING. Then 005 stops at that row
  (`approval_state_check` is violated), and the row needs a decision by hand first.
