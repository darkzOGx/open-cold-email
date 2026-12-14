# Open Cold Email

[![CI](https://github.com/darkzOGx/open-cold-email/actions/workflows/ci.yml/badge.svg)](https://github.com/darkzOGx/open-cold-email/actions/workflows/ci.yml) · [MIT license](LICENSE) · [Try the demo](#try-the-demo) · [Self-host with Docker](#self-host-with-docker) · [Migration guide](docs/migration.md)

**Open Cold Email is a self-hosted, open-source cold email platform with 28-day email warmup, multi-step sequences, a unified inbox and optional AI replies.** It combines [darkzBOX](https://github.com/darkzOGx/darkzBOX) and [darkzwarmer](https://github.com/darkzOGx/darkzwarmer) in one workspace.

Before you launch, see which contacts can receive a message, what each version will say and how many sends your mailboxes can handle. A single daily budget covers campaigns, replies and warmup. If a contact has to wait, the delivery plan explains why.

![Open Cold Email overview showing a 30-day campaign report and the remaining mailbox capacity after warmup and reply reservations](docs/images/overview.png)

Looking for a self-hosted **Instantly.ai or Smartlead alternative**? [Compare the workflows](docs/comparison.md). This version is designed for one administrator managing multiple mailboxes. You bring your own mail service and control where the data lives.

## Try the demo

Use Node.js 24 and npm. Run these commands in a terminal.

```sh
git clone https://github.com/darkzOGx/open-cold-email.git
cd open-cold-email
npm ci
npm run demo
```

Open [127.0.0.1:3000](http://127.0.0.1:3000). The demo starts a temporary PostgreSQL-compatible database in memory, applies the application migrations and loads fictional contacts. It needs no Docker, Redis, login, API key or email account. **Email delivery and external integrations are disabled.** Stop with Ctrl+C to discard the workspace.

### A short walkthrough

1. Open **Mailboxes → Warmup**. Compare a new mailbox with one on the steady schedule. Under **Activity**, compare attempted routing checks with those seen in the receiving inbox.
2. Open **Campaigns → Community roundtable → Start campaign**. Select two senders and watch the launch estimate change. Starting this demo campaign only changes its status.
3. Open **SaaS founders → Delivery plan**. Search for `guest104`, select **Preview** and download **Sample .eml** for either version. Switch to step 2 to check the follow-up. **Needs review** includes a contact who opted out.
4. Open **Unibox**. Try a demo AI draft, record an outcome and set a reminder. The **Due** tab already has conversations ready for follow-up.
5. In **Analytics → Reply outcomes**, choose **Meeting booked**. Unibox opens the conversations behind the count with the same campaign and date filters.

Use **Ctrl+K** or **⌘K** for workspace search. Press **?** for keyboard help.

<details>
<summary>See the mobile layout</summary>

<p>
  <img width="32%" src="docs/images/mobile-overview.png" alt="Mobile overview and email performance chart">
  <img width="32%" src="docs/images/mobile-warmup.png" alt="Mobile warmup plan in dark mode">
  <img width="32%" src="docs/images/mobile-inbox.png" alt="Mobile Unibox with unread messages, reminders and outcomes">
</p>

</details>

## Self-host with Docker

For a persistent installation, use a fresh checkout and Docker with a current Compose plugin. The setup script runs on Node.js 24. On Linux you can also [run setup entirely in Docker](docs/self-hosting.md#docker-only-setup-on-linux). Stop the demo first if it occupies port 3000. If you already use either original project, read [the migration guide](docs/migration.md) before configuring a database.

```sh
git clone https://github.com/darkzOGx/open-cold-email.git
cd open-cold-email
node scripts/setup.mjs
docker compose up -d --build --wait
```

Open [localhost:3000](http://localhost:3000). Sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD` from the generated `.env`. The setup script refuses to overwrite an existing file. Back up the file privately alongside the database. You need the original encryption key to recover stored mailbox credentials.

The default installation binds the web app to loopback and keeps Postgres and Redis on the Compose network. Delivery workers, tracking and automatic replies are disabled by default. To stop the stack while retaining its volumes, run `docker compose down`.

### Before the first live campaign

1. **Connect a mailbox.** In **Mailboxes → Add mailbox**, supply SMTP and IMAP settings. Verification checks both connections without sending a test message. Open its policy, set a daily limit and enable **Campaigns and replies**.
2. **Prepare a draft.** Add contacts you have permission to email. Write the sequence, choose the sending days and time zone, then open the delivery plan. Fix missing fields and overlapping campaigns.
3. **Set up the public URL.** Follow the [HTTPS guide](docs/self-hosting.md#serve-the-app-over-https) for reachable unsubscribe links. Configure mail authentication and check your provider’s sending rules.
4. **Enable workers intentionally.** Review any enabled warmup plans and existing campaigns first. Change `WORKERS_ENABLED` to `true` in `.env` and recreate the app using your deployment’s Compose files. For the local installation run `docker compose up -d --wait`.
5. **Review and start.** Choose the sending mailboxes in launch review. Start with a recipient mailbox you control. Check the received message, reply and unsubscribe handling before using a larger list.

**Settings → Pause all delivery** stops new claims across the workspace. Inbox sync continues. A message already submitted to the provider can still go out.

[Configuration, updates, backups and troubleshooting →](docs/self-hosting.md)

## How the workspace fits together

### Mailboxes and shared capacity

The overview and launch dialog use the same capacity calculation as the sending worker. Addresses with the same SMTP host and login share the lowest configured limit and the largest reply reserve. Attempts from a disconnected alias still count for that UTC day.

For example, take a daily limit of 40. Eight attempts have already used slots, six warmup checks remain and four slots are reserved for replies. That leaves **22 campaign slots**. Selecting another address on the same login adds zero slots.

![SMTP and IMAP mailboxes with usage, warmup reservations, reply reserves and available campaign slots](docs/images/mailboxes.png)

A reservation is written to Postgres before SMTP starts. If delivery cannot be confirmed, the attempt stays on hold. The worker never automatically resends it. Expand **Unconfirmed sends** on the campaign to find the mailbox, UTC time, subject and message ID, or export the full list. [Check those details against the provider’s records](docs/self-hosting.md#investigate-an-unconfirmed-send).

### 28-day email warmup

Enroll only mailboxes you control with permission to run automated routing checks. A pair needs distinct domains, matching IMAP logins and an unblocked address at each end. Warmup and outreach are separate switches.

![The 28-day email warmup schedule for six mailboxes in dark mode, including a disabled plan and several ramp stages](docs/images/warmup.png)

- The schedule starts at five checks per weekday and reaches 35 before applying the mailbox cap. The default cap is 18.
- Checks run from 07:00 to 19:00 UTC on weekdays. Weekends advance the day counter. Turning warmup off freezes progress. After day 28 the target stays steady.
- Missed slots expire. A matching check observed through IMAP can receive one automated receipt after 30 minutes and within 24 hours. Receipts also consume capacity.
- **Observed** means the worker matched the generated message ID and both endpoints in the receiving inbox. The seven-day chart groups checks by attempt date. The table shows the latest 100 attempts, including receipts.

<details>
<summary>See the routing history</summary>

![Weekly routing checks observed by IMAP and the most recent check attempts](docs/images/routing.png)

</details>

This is a controlled routing test. There is no shared warmup network, artificial open or click activity, or spam-folder manipulation. Warmup stays out of outreach analytics. A completed plan cannot guarantee inbox placement or a change in sender reputation.

### Campaign sequences and launch review

Create a sequence with follow-up delays, weighted A/B variants, personalized fields and a local sending window. Preview the alternatives before activating the campaign. Duplicate a campaign to reuse its copy and schedule with an empty audience.

![Cold email sequence editor with two weighted variants, personalized copy and a four-day follow-up](docs/images/sequence.png)

At launch, the server checks the remaining steps for every eligible contact. Missing required fields and conflicts with another active sequence block launch. Suppressed addresses and unconfirmed attempts stay excluded. The forecast covers the next sending window up to midnight UTC. Other campaigns and replies can consume the same slots.

<details>
<summary>See sender selection and the capacity forecast</summary>

![Launch review with selected sending mailboxes, daily limits and an estimate of new contacts and follow-ups](docs/images/launch.png)

</details>

**Leave the subject blank on a follow-up to continue the previous thread.** The worker reuses the subject that recipient actually saw, including their A/B version, and sends the previous message ID in the reply headers. Enter a subject to start a separate thread. The first step always needs a subject. The recipient’s mail client controls how messages appear.

Due follow-ups have priority and keep the original sender. A reply stops the sequence. Editing a running campaign pauses it for a fresh review. Step order and wait times are fixed after launch.

### Delivery plan and recipient previews

Open a campaign’s **Delivery plan** to see the next step, sender and reason for each remaining contact. Filter by **Eligible now**, **Waiting** or **Needs review**. Export the complete plan as CSV, or download only exceptions from launch review.

![Delivery plan with searchable contacts, the next scheduled step, sender assignment and reasons for waiting](docs/images/delivery-plan.png)

**Preview** shows every remaining step and A/B version for one contact. In a draft or paused campaign, select **Edit fields** to try a correction and **Save contact** to keep it. The preview uses the first spintax option and never queues a message.

**Sample .eml** downloads the selected version as an email file with HTML and plain text. Open it in a compatible mail client to check formatting before connecting a mailbox. The sample uses fictional addresses in the headers, saved contact fields in the message and an opt-out instruction by reply. It has no live unsubscribe token or app tracking. Keep it private and remember that links and remote images in your template can still point to external sites.

For a threaded sample, an earlier confirmed message supplies the subject. If the preceding step is unsent, the sample follows its first listed version. The campaign worker uses the version each contact actually received.

<details>
<summary>See a personalized A/B preview</summary>

![Personalized A/B subject lines and a downloadable .eml sample for each variant](docs/images/preview.png)

</details>

### Leads, CSV import and personalization

Try [example-leads.csv](docs/example-leads.csv) in the demo. It includes a quoted company name and an empty city. The example domains are for testing only.

```csv
email,firstName,lastName,companyName,var:city
avery@example.com,Avery,Miller,Studio Oak,Detroit
taylor@example.net,Taylor,Reyes,Northwind,
```

| In the message | Result |
| --- | --- |
| `{{firstName}}` | Use the contact’s first name. A missing value appears in launch review. |
| `{{companyName}}` | Use the standard company column. |
| `{{city}}` | Read the custom `var:city` column. |
| `{{city\|your area}}` | Use the fallback if the field is empty. |
| `{Hi\|Hello}` | Pick one greeting when sending. |
| `{{email}}` | Insert the contact’s saved address. |

Import a CSV or paste rows into a draft. Unrecognized columns are ignored unless their headers start with `var:`. Use distinct custom names beginning with a letter, followed by letters, digits or underscores. The importer trims and lowercases addresses, rejects invalid rows and skips duplicates.

**Leads → Blocklist** applies across campaigns. A hard bounce or unsubscribe remains suppressed if you later delete the contact. Export all matching exclusions across pages, then [import the blocklist before moving contacts](docs/migration.md#transfer-a-blocklist). The separate Leads export includes outcomes, reminders and custom fields.

<details>
<summary>See contacts and campaign status</summary>

![Lead management with CSV import, campaign filters, search, statuses and a workspace blocklist](docs/images/leads.png)

</details>

**Discovery** can review public Instagram or TikTok profile results through a local browser or Firecrawl. Searches are optional and can be incomplete. The operator reviews the addresses and confirms permission before importing into a draft. A public address alone establishes no permission to contact its owner.

<details>
<summary>See profile discovery with fictional data</summary>

![Review public profile search results, choose a draft and confirm addresses before importing](docs/images/discovery.png)

</details>

### Unibox and AI replies

Use one inbox for campaign conversations across connected mailboxes. Search messages, filter by sender or campaign, apply an outcome, set a reminder or resolve a thread. An automated notice stops follow-ups without counting as a human reply. If a new message arrives while you write, Unibox keeps your draft and asks you to review the latest reply before sending.

![Unibox in dark mode showing a conversation, outcomes, follow-up reminders and an editable suggested reply](docs/images/unibox.png)

Templates work without an AI provider. For assisted writing, save an Anthropic API key under **Settings → AI replies**. **AI draft** lets you review and edit a suggestion. Automatic replies require a separate opt-in. Review [what leaves the server](docs/self-hosting.md#data-and-external-services) before enabling either path.

### Analytics

Filter reports by period and campaign. Sent messages and distinct contacts reached are separate counts. Open and reply rates count distinct lead records with a campaign send and the corresponding event in the selected period. Repeated events for one lead affect that rate only once. Warmup traffic, manual replies and AI replies are excluded from campaign sends.

**Reply outcomes** counts conversations with a non-automated reply during the period. A lead who replies this week to last week’s message appears here even if you sent them nothing this week. Select a label to open those conversations in Unibox. Labels reflect their current state, so reclassifying or removing a conversation changes earlier reports. **Export CSV** downloads the chart’s daily or monthly activity totals.

<details>
<summary>See campaign analytics, reply outcomes and CSV export</summary>

![Analytics view comparing sends, opens, replies, bounces and the current outcome of each conversation](docs/images/analytics.png)

</details>

Tracking is optional. Historical opens can remain visible after you turn tracking off. Image blocking, automatic downloads and link scanners affect these signals. Use replies and recorded outcomes alongside them.

## Frequently asked questions

**Can I use it without paid APIs?** Yes. The demo, CSV import, campaigns, routing checks, inbox, templates and reports require no external AI or discovery service. Hosting, mailboxes and optional services can have their own costs.

**Does it support Gmail?** It supports SMTP and IMAP, plus optional Google OAuth for connecting a Gmail mailbox. The workspace administrator still signs in separately. See [mailbox setup](docs/self-hosting.md#connect-a-mailbox).

**Can I migrate from the original repositories?** Yes. Use a copy of your darkzBOX web database or archive a darkzwarmer SQLite snapshot. Review [what carries over](docs/migration.md) before switching workers.

**Can I host multiple clients?** Each installation is a single workspace with one administrator. Use separate installations and storage for isolated clients.

**How do I handle unsubscribes?** With a public HTTPS origin, campaign mail includes an unsubscribe link and one-click list headers. On local HTTP the footer asks the recipient to reply with “unsubscribe”. Check the [provider requirements and limitations](docs/self-hosting.md#unsubscribe-and-tracking).

## Development

The app uses Next.js, TypeScript, React, Prisma, PostgreSQL, Redis and BullMQ. The web server and mail workers run in one long-lived Node process. The demo substitutes an in-memory PGlite database and disables workers.

- [Contributing and running tests](CONTRIBUTING.md)
- [Setup and operating guide](docs/self-hosting.md)
- [Migration from darkzBOX and darkzwarmer](docs/migration.md)
- [Hosted product comparison](docs/comparison.md)
- [Reporting a security issue](SECURITY.md)

## License and origins

Released under the [MIT License](LICENSE). The project adapts the [darkzBOX web application](https://github.com/darkzOGx/darkzBOX/tree/a59a67c9dac59a348bd90c5c4599d0b6a51c5306/web) and the [darkzwarmer schedule and dashboard artwork](https://github.com/darkzOGx/darkzwarmer/tree/61cf935f74e4199f301021ea8b62a129fccd3ec6). Original notices are preserved for [darkzBOX](licenses/darkzBOX.txt) and [darkzwarmer](licenses/darkzwarmer.txt). The separately licensed Python scraper from darkzBOX is excluded.

All screenshots show synthetic demo data. Instantly and Smartlead are independent products. This project is unaffiliated with them.
