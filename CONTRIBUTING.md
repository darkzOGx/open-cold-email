# Contributing to Open Cold Email

Start with the [demo](README.md#try-the-demo). It runs real migrations against a temporary database and gives you a populated workspace. Use it for interface changes, copy, keyboard navigation and screenshots. It cannot exercise delivery.

## Work on a local installation

Use Node.js 24, npm and Docker Compose. Choose a clean checkout and a dedicated Compose project with disposable data. Stop the demo first to free port 3000.

```sh
npm ci
npm run setup
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait postgres redis
npm run db:setup
npm run dev
```

Sign in at [localhost:3000](http://localhost:3000) with the generated values from `.env`. Leave delivery and tracking disabled. The development overlay binds PostgreSQL to port 5433 and Redis to 6381 on loopback. To stop them and keep the data, run `docker compose -f docker-compose.yml -f docker-compose.dev.yml down`.

## Find the relevant code

| If you are changing… | Start here |
| --- | --- |
| Navigation, forms and reports | [App routes](src/app), [components](src/components), [server actions](src/actions) |
| Sending decisions | [Capacity](src/lib/mailboxes.ts), [launch review](src/lib/campaign-review.ts), [delivery claims](src/lib/delivery.ts) |
| Scheduling, IMAP or reply processing | [Startup](src/instrumentation-node.ts), [workers](src/worker) and [local mailbox fixture](tests/helpers/mailbox.ts) |
| Data storage and upgrades | [Schema](prisma/schema.prisma), [migrations](prisma/migrations) and [upgrade tests](tests/upgrade.test.ts) |
| Demo data | [Fixture](scripts/demo.sql) and [demo launcher](scripts/demo.mjs) |

Keep existing migration files unchanged. Add a new migration for schema changes and exercise both a fresh database and an upgrade. Keep a single source for capacity and suppression decisions across previews and sending. Preserve an uncertain SMTP submission for review and never retry it automatically.

## Check a change

Add a test that reproduces the behavior. Stop the development server before rebuilding. The build regenerates Prisma and Next.js types.

```sh
npm run format:check
npm run build
npm run typecheck
npm test
npm run test:compose
```

Use `npm run format` to apply Prettier. The Compose check renders configurations in memory and needs the Compose CLI. The default test suite uses synthetic records, in-memory Postgres and local test doubles. No provider accounts are required.

The app uses Nodemailer directly for SMTP. The NextAuth configuration uses credentials and Google only. Its optional email provider declares an older Nodemailer peer, so the npm override keeps a single transport version. Revisit that override if you change the sign-in providers.

The [fresh Docker job](.github/workflows/ci.yml) uses the Docker-only instructions, builds the standalone image, signs in through Chrome and adds a fictional contact. It restarts with workers enabled and checks that the draft persists with zero sends. Run this check only against empty test volumes.

### Test the full mail flow

Use disposable PostgreSQL and Redis services on `127.0.0.1` and a local Chrome installation. Set the variables below in the test shell. See the [CI workflow](.github/workflows/ci.yml) for a working example.

| Variable | Value |
| --- | --- |
| `TEST_POSTGRES_URL` | A `postgresql://` URL with permission to create and drop a temporary schema |
| `TEST_REDIS_PORT` | Port of a dedicated Redis instance with empty databases 14 and 15 |
| `PUPPETEER_EXECUTABLE_PATH` | Absolute path to Chrome if the system installation is not automatically detected |

After the build, run `npm test` with these settings to include the Redis reply queue case. Run `npm run test:e2e` to migrate a temporary schema, start the production server and drive it through Chrome. The test runs local SMTP and IMAP servers, checks delivery and unsubscribe behavior, and restarts the worker. Never point test scripts at a working installation.

### Check the interface and screenshots

Start a fresh `npm run demo` in another terminal. Use Chrome and the same `PORT` in both shells if you chose a different port. Run `npm run test:a11y` followed by `npm run test:demo`. The second command changes demo data. Restart the demo to reset it before another run.

To update README images, run `npm run screenshots` against a fresh demo. Review both themes and the mobile layout. Commit only relevant images. Automated checks complement testing the changed flow with a keyboard.

The [repository preview image](.github/social-preview.png) uses the desktop overview and mobile warmup screenshots. Keep its content fictional when updating the artwork.

## Submit a pull request

Describe the operator's problem, your change and how you checked it. For an interface change, include a demo screenshot. For a change that affects delivery or data, explain how you tested failure and recovery. Keep real addresses, message bodies, credentials and database exports out of issues, commits and screenshots.

Use [private reporting](SECURITY.md) for sensitive issues. Contributions are distributed under the [MIT license](LICENSE).
