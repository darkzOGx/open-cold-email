# Choosing a cold email platform

Open Cold Email is a self-hosted option for one operator who wants to inspect a campaign before connecting a mailbox. The [local demo](../README.md#try-the-demo) runs the real application against disposable data. You can check a sender budget, preview a follow-up and work through the inbox without giving a service access to email.

## Moving familiar workflows over

The linked guides describe the corresponding hosted product. The last column describes the behavior implemented here.

| Workflow | Familiar reference | Open Cold Email |
| --- | --- | --- |
| Approve senders | [Instantly campaign settings](https://help.instantly.ai/en/articles/6222396-campaign-settings) | Pick mailboxes at launch. A shared SMTP login has one budget, including warmup and reserved replies. Follow-ups stay with the original sender. |
| Check for duplicate contacts | [Instantly duplicate checks](https://help.instantly.ai/en/articles/7891047-check-for-duplicate-leads) | Deduplicate a CSV and destination draft. At launch, flag addresses with remaining work in another active campaign. Past participation alone does not count as an overlap. |
| Preview a sequence | [Instantly email preview](https://help.instantly.ai/en/articles/7002900-preview-and-send-test-emails) | Inspect the remaining steps and variants for one contact. Edit fields in a draft or paused campaign. Download each saved version as an HTML and plain-text `.eml` sample without connecting a mail service. |
| Continue a thread | [Instantly threaded sequences](https://help.instantly.ai/en/articles/7914807-keep-email-sequences-in-the-same-thread) and [Smartlead follow-ups](https://helpcenter.smartlead.ai/en/articles/34-creating-a-cold-email-campaign) | Leave a follow-up subject blank to reuse the actual preceding message, version and sender. A missing parent blocks launch until you review the subject. |
| Reuse a campaign | [Smartlead campaign duplication](https://helpcenter.smartlead.ai/en/articles/407-how-to-duplicate-a-campaign-in-smartlead) | Copy sequence, variant weights and schedule to a draft. The audience, sender selections and history stay with the original. |
| Work the inbox | [Smartlead inbox filters](https://helpcenter.smartlead.ai/en/articles/168-how-to-find-and-filter-replies-in-master-inbox) and [lead categories](https://helpcenter.smartlead.ai/en/articles/51-how-to-create-and-use-lead-categories-in-smartlead) | Find a conversation by text, campaign, mailbox or outcome. Set a reminder, use the Due view and mark the conversation resolved. |
| Review interested leads and meetings | [Instantly opportunities](https://help.instantly.ai/en/articles/9160456-opportunities-in-campaign-analytics) | Select any reply outcome to open the corresponding conversations in Unibox. Each conversation with a reply in the period counts once under its current label. |
| Write replies | [Smartlead AI Reply Agent](https://helpcenter.smartlead.ai/en/articles/431-what-is-the-ai-reply-agent-and-how-does-it-work) | Use templates offline or connect Anthropic. Review a suggested reply before sending. Automatic replies have a separate opt-in and recheck the thread. |

## What changes when you self-host

- **You run the mail system.** Bring SMTP and IMAP access, a persistent PostgreSQL database and Redis. You manage availability, domain authentication, provider limits, backups and updates. The included Compose project runs the application and data services. It does not run a mail server.
- **One workspace has one administrator.** Use a separate installation for each independent client. There are no team roles, delegated assignments, billing or shared tenant boundaries.
- **Warmup is a controlled routing check.** You supply both ends. The chart records attempts and IMAP observations. There is no public exchange network, generated human engagement or inbox placement guarantee.
- **Discovery is optional.** Import your own contacts or review public search results. This project includes no contact database, enrichment credits or address verification service.
- **Sequences are linear.** The worker prioritizes due follow-ups. Replies stop the sequence. Review exceptions in the inbox. There are no multichannel steps, CRM writebacks or branching automations.

## How to evaluate it

Use the same small, permitted contact list on a test installation. Include one duplicate, one missing field and one blocked address. The [example CSV](example-leads.csv) uses reserved example domains and belongs in the demo only.

1. Write a first step and a follow-up using `{{city}}`. Open the delivery plan and find the missing value. Preview both steps and fill it in, or give the template a fallback.
2. Compare the launch estimate with the available slots on each selected mailbox. Confirm that selecting a second alias on the same SMTP login adds no capacity.
3. In a controlled installation, test a reply and an unsubscribe from your own recipient mailbox. Check the stopped sequence and workspace blocklist. Never activate the same audience in two systems.
4. Compare the count of sent messages with the count of distinct contacts reached. Repeated opens and replies count once per contacted lead in the corresponding rate.

See [self-hosting](self-hosting.md) for operations and [migration](migration.md) for the two original projects.
