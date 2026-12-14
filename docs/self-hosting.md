# Self-hosting Open Cold Email

Start with the [Docker quick start](../README.md#self-host-with-docker). This guide covers a persistent installation. Use the [migration guide](migration.md) for an existing darkzBOX database or a darkzwarmer snapshot.

## Deployment model

Run **one long-lived app instance per workspace**. The same process serves Next.js pages, runs the campaign and reply workers, checks IMAP and schedules warmup. Use a server that stays online. A static export or a request-only serverless deployment cannot run the worker loop.

| Service | Role | Persistent state |
| --- | --- | --- |
| `app` | Dashboard, login, mail and background jobs | Configuration comes from the Compose environment |
| `setup` | Applies Prisma migrations, creates the first workspace and checks encrypted credentials | Exits after setup |
| `postgres` | PostgreSQL 15, the source of truth for contacts, due dates, messages, suppressions and reservations | `postgres_data` |
| `redis` | Redis 7 with BullMQ jobs | `redis_data` |
| `caddy` | Optional public HTTPS endpoint | `caddy_data` and `caddy_config` |

The default stack publishes only the web port on `127.0.0.1:3000`. The [development overlay](../docker-compose.dev.yml) exposes the two data services on loopback for host-side development. Do not mix the development overlay into a public deployment.

### Docker-only setup on Linux

If your Linux host has Docker and Compose but no local Node.js, run these commands from a fresh checkout. The first command uses a temporary Node container to generate `.env` as your own user. The same setup script refuses to replace existing credentials.

```sh
docker run --rm --user "$(id -u):$(id -g)" --volume "$PWD:/app" --workdir /app node:24-alpine node scripts/setup.mjs
docker compose up -d --build --wait
```

Continue with [first login and delivery settings](../README.md#self-host-with-docker). Docker still builds and runs the full application locally.

### Check the installation

```sh
docker compose ps -a
docker compose logs --tail=40 setup app
curl --fail http://localhost:3000/api/health
```

The setup container should exit successfully. A healthy endpoint responds with `ok`. It checks core configuration, the workspace and required database fields, plus Redis when workers are enabled. It does not probe mail providers, check DNS or prove that a message reached a recipient.

## Configuration

Run `node scripts/setup.mjs` once at the repository root. The [example file](../.env.example) lists every normal deployment setting. Protect `.env`, keep an encrypted backup off the server, and avoid sharing rendered Compose configuration or raw logs. Shell variables can take precedence over the file.

| Setting | Purpose |
| --- | --- |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Single administrator login. The generator uses `admin` and a random password. |
| `ADMIN_EMAIL` | Optional address in the administrator session. It does not connect a mailbox. |
| `NEXTAUTH_URL` | Exact external origin without a path. Default `http://localhost:3000`. The HTTPS overlay supplies this from the domain. |
| `NEXTAUTH_SECRET` | Signs sessions and tracking links. Replacing it invalidates previously signed links and sessions. |
| `DATA_ENCRYPTION_KEY` | Base64-encoded 32-byte key for saved credentials and unsubscribe tokens. Keep the original value across backups, moves and upgrades. |
| `POSTGRES_PASSWORD` | Generated database password. Changing this variable alone does not update an existing Postgres volume. |
| `DATABASE_URL`, `REDIS_HOST`, `REDIS_PORT` | Connection settings for a process running on the host. Compose supplies the internal service addresses. |
| `WORKERS_ENABLED` | Defaults to `false`. Set to `true` to run inbox polling, campaigns, warmup, automatic replies and allow manual sending. |
| `TRACKING_ENABLED` | Defaults to `false`. Adds signed open and click URLs to new campaign emails when enabled. |
| `DOMAIN_NAME` | Bare public hostname used by the Caddy overlay, for example `mail.example.org`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional OAuth web client for linking a Gmail mailbox. |
| `FIRECRAWL_API_KEY` | Optional discovery provider key. Searches can consume paid credits. |
| `ANTHROPIC_MODEL` | Optional model override. See the [reply adapter](../src/lib/reply-guy.ts) for the default. Store the provider key in Settings. |

Recreate the app after changing environment values. For local Compose run `docker compose up -d --wait`. A simple process restart can retain the old environment. Use both Compose files on HTTPS installations.

## Serve the app over HTTPS

1. Point a hostname you control at the server. Allow public HTTP and HTTPS traffic to Caddy. Keep the app and database ports private.
2. Set `DOMAIN_NAME` in `.env` to the bare hostname. Use a current Compose plugin that supports [resetting inherited ports](https://docs.docker.com/reference/compose-file/merge/#reset-value).
3. From a POSIX shell run `sh deploy.sh`. It checks the configuration, builds, stops this project's app for migration, then starts the HTTPS stack.
4. Visit `https://your-hostname/api/health`, sign in at the same origin and inspect **Settings → Installation**. Confirm that **Campaign opt-out** shows links and replies.

To inspect the HTTPS stack, use the same two files for every command.

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps -a
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --tail=40 caddy app
```

With an existing reverse proxy, keep the default loopback binding, set `NEXTAUTH_URL` to the public HTTPS origin, and pass the original host and scheme. Keep the public unsubscribe and tracking endpoints reachable by email recipients. Avoid caching authenticated pages or recording query strings with tokens.

## Connect a mailbox

In **Mailboxes → Add mailbox**, enter the provider’s SMTP and IMAP host, port, username and password. Use an app-specific password if the provider requires it. SMTP port 465 and IMAP port 993 use implicit TLS. Other remote ports require STARTTLS. The connection check authenticates to both protocols and opens the inbox read-only.

For Gmail OAuth, create a web OAuth client with the exact redirect URI `https://your-hostname/api/auth/callback/google`. Configure both Google variables and recreate the app. Sign in as the administrator before linking a verified Google account. The connector requires offline access and the full mail scope for IMAP and SMTP. Review [Google’s XOAUTH2 scope requirements](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol#oauth_20_scopes) before offering it to other users.

New connections start with outreach and warmup off. Select a mailbox row to configure its policy. A disconnected mailbox retains history and any attempts already used today. Disconnecting clears its saved connection secrets. Check provider-side grants separately.

### Delivery and inbox behavior

- The worker checks inboxes at startup before processing retained queue work. It then polls on a one-minute timer and skips overlapping cycles. **Sync inbox** in Unibox requests a manual scan.
- The first scan, or one after a folder identity change, looks back seven days using IMAP search. Later scans use UID cursors. The worker reads the provider’s special-use Sent folder when available, then INBOX, in groups of 50 headers. Text from matching messages is stored. Attachments are discarded.
- Matching starts from campaign mail sent by that account. A reply reference takes precedence. An address-only match must identify a single eligible contact. Unrelated personal mail and older history may be absent. Check ambiguous replies in the provider’s inbox.
- A failed sync holds delivery on that mailbox until a successful sync. A failure associated with one mailbox leaves healthy mailboxes available. A new reply can arrive after the most recent poll.
- Campaigns use the configured local weekdays and start-inclusive, end-exclusive times. Keep a window within one day. Wait days are elapsed 24-hour periods from the previous send, with a one-minute minimum. A closed window postpones delivery.
- A follow-up with a blank subject looks up the exact preceding campaign step for the same contact and mailbox. It uses the stored subject and the [In-Reply-To and References headers](https://datatracker.ietf.org/doc/html/rfc5322#section-3.6.4). An explicit subject begins a new thread. If an imported contact lacks that history, review the delivery plan and enter a subject to start a new thread.
- Postgres stores due dates. The worker checks for due contacts every five seconds, prioritizes follow-ups and rechecks the sender budget when claiming work. An SMTP rejection with a permanent bad-recipient code suppresses the address. Other uncertain failures stay held. Delivery reports received later may require manual review.
- Daily usage counts attempts made through this installation. Messages sent from a phone, provider webmail or another app can also consume your provider quota. Leave room for them when setting limits.

## Investigate an unconfirmed send

1. Open the campaign and expand **Unconfirmed sends**. The list shows failed attempts and reservations still pending after five minutes. Neither state proves that the provider rejected the message.
2. Match the message ID, sender, recipient, subject and UTC time against the provider’s Sent folder or delivery logs. **Export attempts** includes all matching rows, even when only the latest 50 appear on screen. The CSV contains addresses and subjects. Keep it private.
3. Review the conversation and blocklist. An incoming reply with the same sender address and an exact `In-Reply-To` match on that mailbox can reach Unibox even if the original send is still unconfirmed. Later replies can continue the same conversation by message ID. The address alone cannot establish that an unconfirmed send reached someone. A direct opt-out stops future sends. These matches never confirm delivery in analytics, trigger an automatic reply or release the original reservation.

A missing Sent copy alone is inconclusive. Keep uncertain contacts on hold and avoid replaying jobs. In the demo, open **Campaigns → Design studios** to inspect a fictional example.

## Unsubscribe and tracking

With an HTTPS origin, campaign mail carries a visible unsubscribe link, `List-Unsubscribe` and `List-Unsubscribe-Post`. A browser GET displays confirmation. A valid one-click POST or confirmed form adds the address to the workspace blocklist. The address-bound link can still work after a campaign is deleted if the original installation URL, workspace and key remain available.

Your outbound service must provide the required DKIM signature covering both list headers for [RFC 8058 one-click unsubscribe](https://datatracker.ietf.org/doc/html/rfc8058#section-4). Check the received message source and the [mail provider’s sender guidelines](https://support.google.com/mail/answer/81126?hl=en). A provider may choose whether to display its own unsubscribe control.

On local HTTP the footer requests a reply containing `unsubscribe`. The inbox worker checks the subject and first nonblank line for explicit standalone commands. Other phrasings, forwarded mail, new addresses and unmatched conversations need human review. Use **Leads → Blocklist** to honor any other opt-out.

Enable tracking only where appropriate and after configuring a reachable origin. The app signs an open pixel and the HTTP(S) links in campaign HTML. It records at most one open per message and one click per destination per message. It leaves the unsubscribe link, warmup checks and Unibox replies untracked. Turning tracking off stops new event collection. Keep the original signing secret and origin to preserve already-issued links.

## Data and external services

| Feature | Data flow |
| --- | --- |
| Mail | Your providers receive the SMTP submission and IMAP requests. The app stores contact details, campaign text, matching messages, timestamps and settings in Postgres. |
| Stored secrets | SMTP and IMAP passwords, Google tokens, the saved Anthropic key and legacy Sender password use AES-256-GCM field encryption. Contact details and message content remain readable in the database. Protect the database, exports and backups accordingly. |
| AI draft | A user request sends the subject, up to 12,000 characters of the incoming body and configured instructions and business context to Anthropic. The suggestion returns to the editor. |
| Automatic replies | A separate switch allows the subject, incoming message body and instructions to go to Anthropic for eligible conversations. An automatic reply can be sent without review. New replies, suppression, changed settings and campaign state are checked again. |
| Discovery | The local browser sends the selected platform and keywords to Google. Firecrawl sends the same query to its search API. Each search requests up to 20 web results. Firecrawl uses US search results. Results depend on provider access and page structure. Stop and review any provider limit or consent response. |
| Browser | The theme and navigation preference use local storage. Unsent reply drafts use session storage. Use a trusted device. |

The demo disables external mail, provider search and real AI calls. All sample responses are simulated locally.

## Back up and restore

The commands below use the local stack. For HTTPS add both `-f` arguments shown above. Pick fresh filenames for each backup. Store the final backup outside the checkout and protect it as carefully as the live database.

### Make a consistent copy

Pause delivery in Settings and let work already in progress finish. Stop the app to keep mail and settings stable. Preserve `.env` separately. Copy a binary dump through Compose to avoid shell encoding changes.

```sh
docker compose stop app
docker compose exec -T postgres pg_dump -U postgres -Fc --no-owner --no-privileges -d open_cold_email -f /tmp/oce.dump
docker compose exec -T postgres pg_restore --list /tmp/oce.dump
docker compose cp postgres:/tmp/oce.dump ../oce.dump
docker compose exec -T postgres rm /tmp/oce.dump
docker compose up -d --wait
```

Check the copy and rehearse a restore before depending on it. The workspace pause survives a restart. Resume intentionally after verifying the result.

### Restore into an empty installation

Use a separate directory and Compose project with fresh volumes. Keep the original deployment stopped during cutover. Do not restore over a populated database. Use the source deployment’s `DATA_ENCRYPTION_KEY` and, if keeping existing tracking links, `NEXTAUTH_SECRET`. Preserve its public URL. Keep the new database password consistent with the destination's own configuration.

1. Generate a fresh `.env`, transfer the required values privately and leave `WORKERS_ENABLED=false`.
2. Move a copy of the dump to `../oce.dump` relative to the new checkout.
3. Start just the data services, restore the dump, then run setup and the app.

```sh
docker compose up -d --wait postgres redis
docker compose cp ../oce.dump postgres:/tmp/oce.dump
docker compose exec -T postgres pg_restore --exit-on-error --no-owner --no-privileges -U postgres -d open_cold_email /tmp/oce.dump
docker compose exec -T postgres rm /tmp/oce.dump
docker compose up -d --build --wait
```

Verify the workspace, mailbox history, blocklist, recent replies and campaign counts. Redis starts empty. Campaign work can be reconstructed from Postgres. Delayed AI jobs are not restored from the database dump. Reconcile sends, replies and opt-outs that happened after the backup before enabling delivery. A stale backup alone cannot rule out duplicate outreach.

## Update and troubleshoot

Back up first. Record the current commit with `git rev-parse HEAD`. Review changes, stop the app, update the checkout and rebuild with your deployment’s Compose files. Use `sh deploy.sh` for the Caddy configuration. Restoring an older version may require restoring its matching database and keys.

| Symptom | What to check |
| --- | --- |
| Setup failed | Inspect setup logs, configuration and Postgres health. Confirm the original encryption key and exactly one workspace. Avoid resetting a volume to fix a migration. |
| Blank or empty workspace | Check the Compose project, volume and database URL. Demo data is temporary and separate. |
| Campaign is waiting | Open **Delivery plan**. Check the window, next due date, sender selection, sync health, daily limit and pause state. |
| Warmup has no activity | Check both opt-ins, provider permission, matching IMAP identities, different domains, sync, weekday, UTC time and remaining capacity. Missed slots are skipped. |
| Unconfirmed attempt | [Compare message IDs with provider records](#investigate-an-unconfirmed-send). |
| No incoming reply | Try **Sync inbox**, confirm IMAP access, look in INBOX and check the original sending address and message references. |
| AI draft unavailable | Check the saved key, selected model, provider limits and whether the latest message is still eligible. |
| Worker configuration changes seem ignored | Recreate the app with the original Compose files. Confirm the values shown under **Settings → Installation**. |
