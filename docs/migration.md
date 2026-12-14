# Migrating from darkzBOX and darkzwarmer

Work on a **separate copy** first. Keep both original installations, data files, keys and backups intact. Stop their sending processes before the final copy. Leave `WORKERS_ENABLED=false` in the destination while you inspect the result.

| Source | What moves | What requires a decision |
| --- | --- | --- |
| darkzBOX web database | Mailbox records, campaign steps and variants, contacts, message history, templates, blocklist and saved configuration | Verify the original encryption key, sending windows, recipients and sender selections. Review held attempts. |
| darkzBOX Sender | Historical tables remain in Postgres. Settings can copy a template, a lead group or both into a one-step draft. | Review the copy. No old Sender jobs run in this app. |
| darkzwarmer SQLite | Read-only archive of mailbox identities, day labels and check or reply events | Reconnect each mailbox and explicitly enroll it. The archive has no effect on daily quotas or active schedules. |

If you use both, migrate the web database first, then import the warmup archive into that workspace.

## darkzBOX web

These instructions cover the [MIT web application](https://github.com/darkzOGx/darkzBOX/tree/a59a67c9dac59a348bd90c5c4599d0b6a51c5306/web). The separately licensed Python project is outside this distribution.

1. Check the original installation. Record the database and application versions, workspace count, sender policies, active campaigns and pending work. Save your original `DATA_ENCRYPTION_KEY` privately. If you depend on old signed URLs, retain the original URL and signing secret too. Test any historical links on the copy.
2. Make a PostgreSQL custom-format backup that includes the `_prisma_migrations` table. Use a compatible version of `pg_dump`. Keep the original database untouched.
3. Prepare a new checkout and run `node scripts/setup.mjs`. Transfer the original encryption key to the new `.env` before starting setup. Use a new Redis volume. Keep delivery and tracking disabled.
4. Follow [Restore into an empty installation](self-hosting.md#restore-into-an-empty-installation) using the darkzBOX dump. An empty destination matters because the app runs migrations on its first start.
5. Sign in and compare the restored counts, blocked addresses, message history and sender settings with the source. Recheck the delivery plan for each active audience before resuming anything.

The first four [migrations](../prisma/migrations) match the original web application. This project adds the unified mailbox policy, campaign sender memberships, warmup history and inbox fields. Setup requires one workspace, verifies previously encrypted values and encrypts supported legacy plaintext fields. A missing or incorrect original key cannot recover encrypted credentials.

**Stop if migration history is missing or differs.** If you originally used `prisma db push`, have a custom schema, multiple workspaces or duplicate mailbox addresses, inspect the copy and reconcile it before continuing. Do not mark migrations as applied without comparing the actual schema. A CSV import into a fresh installation is an alternative for contacts. Transfer suppressions first and account for the history a CSV omits.

### Review the changes

- Active campaigns become paused. Existing mailboxes have outreach and warmup off. Automatic replies are disabled. Old manual reply logs with recognized delivery keys are removed from the campaign-send count.
- Confirm each campaign’s local days, time zone and valid sender assignments. A follow-up needs its original mailbox. Never use a fresh campaign to bypass a held attempt.
- Where legacy Sender data exists, open **Settings → Recover a darkzBOX Sender draft**. A selection creates one draft. Reusing the same selection opens that draft while it exists. `{{company}}` maps to `{{companyName}}`. Prior Sender attempts marked sent, failed or in flight are excluded, as are invalid or suppressed addresses.
- The live worker owns new work only. Do not attach an old worker or Redis job queue to the new project.

## Transfer a blocklist

A database restore preserves the workspace blocklist. The upgrade also adds missing entries for old leads marked unsubscribed or bounced. It keeps existing notes and leaves other leads alone.

For a CSV move between installations, pause delivery first.

1. Open **Leads → Blocklist** on the source. Clear search to include every address. **Export CSV** includes all matching pages, names, reasons and the time each entry was added.
2. In the destination, open **Leads → Blocklist → Import CSV**. Choose the exported file and inspect the valid, invalid and duplicate counts. The optional reason applies to rows without one. Existing entries keep their original reason. New entries use the time you import them.
3. Check the destination count and a sample of reasons before importing any campaign contacts. If a large import stops midway, run it again with the same file. Completed batches stay blocked.

Other tools can supply an `email` column with optional `firstName`, `lastName` and `reason` columns. The Open Cold Email exporter prefixes addresses starting with `+`, `-` or `=` with `mailto:` so spreadsheet software reads them as text. The importer understands that prefix. Protect the CSV as you would a database backup.

## darkzwarmer SQLite

The importer reads the original [darkzwarmer](https://github.com/darkzOGx/darkzwarmer/tree/61cf935f74e4199f301021ea8b62a129fccd3ec6) tables `inboxes`, `warmup_state`, `send_log` and `reply_log`. Make a consistent SQLite snapshot. Copying only a live database file can omit changes in its write-ahead log.

With the SQLite CLI, choose a fresh destination path outside the checkout.

```sh
sqlite3 /path/to/warmup.db ".backup '/path/to/warmup-copy.db'"
```

### Option A · Compose

Start from a configured, migrated installation with Postgres running. Stop the app so no worker can run during import. The following POSIX commands mount only the snapshot, read-only. Replace the example absolute path with one readable by the container's `node` user.

```sh
docker compose stop app
docker compose run --rm --no-deps -T -v /path/to/warmup-copy.db:/tmp/warmup.db:ro setup node --import tsx scripts/import-warmup.ts /tmp/warmup.db
```

Check the identity, check and reply counts. To apply the archive, run the same command with `--apply`.

```sh
docker compose run --rm --no-deps -T -v /path/to/warmup-copy.db:/tmp/warmup.db:ro setup node --import tsx scripts/import-warmup.ts /tmp/warmup.db --apply
docker compose up -d --wait
```

For the HTTPS stack, include both Compose files on each command as shown in [self-hosting](self-hosting.md#serve-the-app-over-https).

### Option B · Host-side Node

Use Node.js 24 in the checkout. Run `npm ci` and `npx prisma generate` first. Validation needs only a snapshot. The apply step requires a reachable, migrated destination database in `DATABASE_URL` and an explicit `WORKERS_ENABLED=false`. A host process cannot reach the default Compose database unless you also use the development overlay.

```sh
node --import tsx scripts/import-warmup.ts /path/to/warmup-copy.db
node --env-file=.env --import tsx scripts/import-warmup.ts /path/to/warmup-copy.db --apply
```

Both paths use the same importer. Check the final output for **Archived**. A dry run only reports counts. If using the npm shortcut in Windows PowerShell, use `npm.cmd run import:warmup -- PATH --apply` so the shell passes the final option through.

### Verify the archive

Open **Mailboxes → Imported warmup history** and check the counts. Export the CSV to compare sender, recipient, event type and time with the snapshot. SQLite event timestamps are interpreted as UTC. The old reset date remains a calendar label.

The importer validates the snapshot before writing. It stores a hash of the event identity for deduplication. Repeating the same import adds no duplicate events. The importer writes bounded batches, so a failed run can leave a partial archive. Correct the issue and rerun the same snapshot. Credentials, message bodies, pending replies and active enrollments stay out of the archive.

## Cutover and rollback

Before cutover, stop the old senders, take a final copy and reconcile any changes made after the rehearsal. Verify new replies, unsubscribes, holds and remaining daily capacity. Enable the new workers only when the old ones are stopped and you have reviewed the pending work.

If you need to roll back, pause and stop the new app first. Restore the matching old application, data and keys in isolation. Reconcile messages sent and opt-outs received since cutover before reactivating the old worker. Never run both versions against the same audience.
