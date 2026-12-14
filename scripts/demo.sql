-- All values are fictional. Timestamps are UTC, like Prisma's timestamp columns.
SET TIME ZONE 'UTC';
INSERT INTO "Workspace" (id,name,"updatedAt") VALUES ('studio','Orbit Studio',now());
INSERT INTO "EmailAccount" (id,"workspaceId",email,name,"smtpHost","smtpPort","smtpUser","smtpPass","imapHost","imapPort","imapUser","dailyLimit")
VALUES ('alex','studio','alex@orbit.example','Alex Morgan','smtp.example',587,'alex','','imap.example',993,'alex',360),
       ('mia','studio','mia@orbit.example','Mia Park','smtp.example',587,'mia','','imap.example',993,'mia',325);

INSERT INTO "Campaign" (id,name,status,"workspaceId","createdAt","updatedAt",schedule)
SELECT id,name,status,'studio',now() - age * interval '1 day',now(),
'{"days":[1,2,3,4,5],"start":"09:00","end":"17:00","timezone":"America/Chicago"}'::jsonb
FROM (VALUES ('founders','SaaS founders','ACTIVE',71), ('partners','Agency partnerships','ACTIVE',69),
  ('launch','Product launch','ACTIVE',64), ('design','Design studios','PAUSED',62),
  ('community','Community roundtable','DRAFT',1)) c(id,name,status,age);

INSERT INTO "CampaignStep" (id,"campaignId","order",subject,body)
SELECT id||'-first',id,1,CASE id WHEN 'founders' THEN 'A quick question about {{companyName}}'
 WHEN 'partners' THEN 'Partnering with {{companyName}}' WHEN 'launch' THEN 'An early look at Orbit'
 ELSE 'Studio roundtable invitation' END,
 '<p>Hi {{firstName}},</p><p>We’re hosting a small roundtable for product teams next Thursday. Would you like to join us?</p><p>Alex</p>'
FROM "Campaign";
INSERT INTO "CampaignStep" (id,"campaignId","order",subject,body,"waitDays")
SELECT id||'-next',id,2,'','<p>Hi {{firstName}}, would you like a copy of the discussion guide?</p>',4 FROM "Campaign";
INSERT INTO "CampaignStepVariant" (id,"stepId",name,subject,body,weight)
SELECT 'intro-'||v,id,v,CASE WHEN v='A' THEN subject ELSE 'Roundtable with {{companyName}}' END,body,50
FROM "CampaignStep",unnest(ARRAY['A','B']) v WHERE id='founders-first';

-- Seed one cohort per day. Repeated events are intentional.
CREATE TEMP TABLE samples AS
WITH days AS (
 SELECT d, CASE WHEN d<30 THEN (ARRAY[220,285,268,343,386,315,371,423,351,282,327,314,373,406,359,430,454,374,331,368,406,395,448,483,421,357,407,458,427,495])[30-d] ELSE 220+(d*81)%182 END AS n
 FROM generate_series(0,59) d
), contacts AS (
 SELECT d,i,n, 'contact-'||d||'-'||i AS id, (ARRAY['founders','partners','launch','design'])[1+((i*7+d)%10)/3] AS campaign,
 (ARRAY['Olivia','Ethan','Amara','Noah','Maya','James','Sofia','Liam','Avery','Theo','Leah','Lucas','Zoe','Cameron','Nina','Felix','Naomi','Elliot','Riley','Jordan'])[1+(i+d*9)%20] AS first,
 (ARRAY['Martinez','Chen','Patel','Kim','Davis','Nguyen','Brooks','Carter','Williams','Silva','Morgan','Walker','Reyes','Shah','Wells','Allen','Ross','Bennett','Stone','Hughes','Wilson','Hall','Yang'])[1+(i*3+d*7)%23] AS last,
 (ARRAY['Linear','Arcade','Northwind','Pixelcraft','Studio Oak','Fable','Rise','Atlas','Fjord','Layer','Daylight','Pioneer','Spline','Meridian','Brightside','Acme'])[1+(i+d*3)%16] AS company,
 CASE WHEN d=0 THEN now() - (85 + i / 6.0) * interval '1 minute' ELSE current_date - d + time '08:00' + i * interval '1 minute' END AS ts,
 ((i*67+d*41)%100 < (CASE WHEN d<30 THEN 49 ELSE 42 END)+(d*13)%18) AS opened,
 ((i*37+d*13)%100 < (CASE WHEN d<30 THEN 5 ELSE 4 END)+(d*7)%6) AS replied,
 (i%(105+(d*27)%64)=0) AS bounced
 FROM days, LATERAL generate_series(1,n) i
)
SELECT *, CASE WHEN i%2=0 THEN 'alex' ELSE 'mia' END AS account FROM contacts
WHERE d>1 OR campaign<>'design';

INSERT INTO "Lead" (id,"campaignId",email,"firstName","lastName","companyName",status,"currentStep","assignedAccountId","createdAt","updatedAt","lastReadAt")
SELECT id,campaign,lower(first||'.'||last||'.'||(d*1000+i)||'@example.com'),first,last,company,
 CASE WHEN bounced THEN 'BOUNCED' WHEN replied THEN 'REPLIED' ELSE 'CONTACTED' END,1,account,ts,ts,now() FROM samples;
INSERT INTO "Lead" (id,"campaignId",email,"firstName","lastName","companyName","updatedAt","createdAt")
SELECT 'pending-'||i, (ARRAY['founders','partners','launch','community'])[1+i%4], 'guest'||i||'@example.org','Sam','Lee','Horizon',now(),now()-interval '8 days' FROM generate_series(1,350) i;
-- A recipient who opted out after being added. Their next step stays blocked.
INSERT INTO "BlockedEmail" (id,"workspaceId",email,reason)
  VALUES ('opt-out','studio','guest100@example.org','UNSUBSCRIBED');
INSERT INTO "BlockedEmail" (id,"workspaceId",email,reason,"createdAt")
  SELECT 'bounce-'||id, 'studio', email, 'BOUNCED', "createdAt"
  FROM "Lead" WHERE status='BOUNCED';
INSERT INTO "EmailLog" (id,"leadId","campaignId","emailAccountId",type,"sentAt",subject,"bodySnippet","variantId","deliveryKey","messageId","threadId")
SELECT s.id||kind,s.id,campaign,account,kind,ts+offset_mins*interval '1 minute',
 CASE WHEN kind='REPLIED' THEN 'Re: ' ELSE '' END || replace(CASE WHEN campaign='founders' AND i%2=1 THEN 'Roundtable with {{companyName}}' ELSE step.subject END,'{{companyName}}',company),
 CASE WHEN kind='REPLIED' THEN (ARRAY['Thanks for reaching out! Could you send over the agenda and the start time?',
 'This sounds interesting. Can I bring our head of design along?',
 'Thursday works for us. Please send me a calendar invite.',
 'I would love to see the discussion guide before we meet. Thanks, Alex!',
 'Could we join remotely? Our team is spread across three time zones.'])[1+i%5]
 WHEN kind='SENT' THEN 'Hi '||first||', we’re hosting a small roundtable for product teams next Thursday. Would you like to join us?' END,
 CASE WHEN campaign='founders' THEN CASE WHEN i%2=0 THEN 'intro-A' ELSE 'intro-B' END END,
 CASE WHEN kind='SENT' THEN replace(json_build_array(campaign,s.id,1)::text,', ', ',') END,
 CASE WHEN kind IN ('SENT','REPLIED') THEN '<'||s.id||'-'||kind||'@demo.example>' END,
 '<'||s.id||'-SENT@demo.example>'
FROM samples s JOIN "CampaignStep" step ON step.id=campaign||'-first',
 LATERAL (VALUES ('SENT',0,true),('OPENED',11,(opened OR replied) AND NOT bounced),('REPLIED',32,replied AND NOT bounced),('BOUNCED',5,bounced)) events(kind,offset_mins,enabled)
WHERE enabled;
INSERT INTO "EmailLog" (id,"leadId","campaignId","emailAccountId",type,"sentAt",subject,"bodySnippet","deliveryKey","messageId","threadId")
SELECT s.id||'followup', s.id,campaign,account,'SENT',ts+interval '4 days','Re: '||original.subject,'Can I share the discussion guide?',
 replace(json_build_array(campaign,s.id,2)::text,', ',','), '<'||s.id||'-next@demo.example>',original."messageId"
FROM samples s JOIN "EmailLog" original ON original.id=s.id||'SENT' WHERE d>=4 AND NOT bounced AND NOT replied AND i%5=0 AND (campaign<>'design' OR d>6) AND ts+interval '4 days'<now()-interval '2 hours';
-- A disconnected SMTP session left a reservation that needs human review.
INSERT INTO "Lead" (id,"campaignId",email,"firstName","assignedAccountId","updatedAt","createdAt")
VALUES ('on-hold','design','avery@studio.example','Avery','alex',now()-interval '3 days',now()-interval '9 days');
INSERT INTO "EmailLog" (id,"leadId","campaignId","emailAccountId",type,"sentAt",subject,"deliveryKey","messageId")
VALUES ('uncertain','on-hold','design','alex','FAILED',now()-interval '3 days','Studio roundtable invitation',
  '["design","on-hold",1]','<roundtable-7042@orbit.example>');
-- Stagger the latest events for the activity list and inbox.
WITH recent AS (
 SELECT id,row_number() OVER (PARTITION BY type ORDER BY "sentAt" DESC,id) AS rn,type
 FROM "EmailLog" WHERE "leadId" LIKE 'contact-0-%'
)
UPDATE "EmailLog" l SET "sentAt"=now() - (CASE r.type WHEN 'REPLIED' THEN 2 WHEN 'OPENED' THEN 7 ELSE 11 END + (r.rn-1)*15)*interval '1 minute'
FROM recent r WHERE l.id=r.id AND r.rn<=3 AND r.type<>'BOUNCED';
UPDATE "Lead" SET "lastReadAt"=null WHERE id IN (SELECT "leadId" FROM "EmailLog" WHERE type='REPLIED' ORDER BY "sentAt" DESC LIMIT 8);
INSERT INTO "Template" (id,"workspaceId",name,content,"updatedAt") VALUES ('invite','studio','Roundtable invite','<p>Hi {{firstName}}, can I send you an invite to our next roundtable?</p>',now());
INSERT INTO "BlockedEmail" (id,"workspaceId",email,reason) VALUES ('blocked','studio','unsubscribe@example.org','Opted out');
UPDATE "Lead" SET "currentStep"=2 WHERE id IN (SELECT "leadId" FROM "EmailLog" WHERE id LIKE '%followup');
WITH ranked AS (
  SELECT "leadId", row_number() OVER(ORDER BY "sentAt" DESC, id) AS n
  FROM "EmailLog" WHERE type='REPLIED'
)
UPDATE "Lead" l SET
  "remindAt" = CASE WHEN r.n IN (2,5) THEN now() - interval '12 minutes' WHEN r.n=4 THEN now() + interval '1 day' END,
  outcome = CASE
    WHEN r.n=1 THEN NULL
    WHEN r.n=2 THEN 'INTERESTED'
    WHEN r.n=4 THEN 'MEETING'
    WHEN r.n=5 THEN 'FOLLOW_UP'
    WHEN (r.n*17)%37 < 8 THEN 'INTERESTED'
    WHEN (r.n*17)%37 < 11 THEN 'MEETING'
    WHEN (r.n*17)%37 < 16 THEN 'FOLLOW_UP'
    WHEN (r.n*17)%37 < 30 THEN 'NOT_INTERESTED'
  END
FROM ranked r WHERE l.id=r."leadId";
UPDATE "EmailLog" e SET "bodySnippet" = CASE l.outcome
  WHEN 'NOT_INTERESTED' THEN 'Thanks for the invitation. We’re going to pass on this one.'
  WHEN 'MEETING' THEN 'I’ve booked a spot for Thursday. Thanks for saving me a seat.'
  WHEN 'FOLLOW_UP' THEN 'Can you check back with me on Friday? I’ll know our schedule by then.'
END FROM "Lead" l WHERE e.type='REPLIED' AND e."leadId"=l.id AND l.outcome IN ('NOT_INTERESTED','MEETING','FOLLOW_UP');
UPDATE "Lead" l SET "nextScheduledAt"=s.ts+interval '4 days'
  FROM samples s WHERE l.id=s.id AND l."currentStep"=1 AND l.status='CONTACTED';
DROP TABLE samples;


-- Test traffic has its own event ledger and never becomes a campaign reply.
INSERT INTO "EmailAccount" (id,"workspaceId",email,name,"smtpHost","smtpPort","smtpUser","smtpPass","imapHost","imapPort","imapUser","dailyLimit")
SELECT id, 'studio', addr, full_name, 'smtp.example', 587, addr, '', 'imap.example', 993, addr, cap
FROM (VALUES
  ('noah','noah@orbit.example','Noah Reed',55),
  ('olivia','olivia@atelier.test','Olivia Kim',45),
  ('sam','sam@atelier.test','Sam Chen',35),
  ('zara','zara@paperlane.test','Zara Silva',30)
) AS v(id,addr,full_name,cap);
UPDATE "EmailAccount" SET
  "outreachEnabled"=id IN ('alex','mia','olivia','noah'),
  provider=CASE WHEN id IN ('alex','olivia','sam') THEN 'GMAIL' ELSE 'SMTP' END,
  "warmupEnabled"=id<>'mia', "replyReserve"=CASE WHEN id IN ('alex','mia') THEN 10 ELSE 3 END,
  "imapUser"=email, "smtpUser"=email,
  "warmupStartedAt"=now() - (CASE id WHEN 'alex' THEN 35 WHEN 'noah' THEN 21 WHEN 'olivia' THEN 15 WHEN 'sam' THEN 7 WHEN 'zara' THEN 2 END) * interval '1 day',
  "lastSyncAt"=now() - interval '3 minutes';
INSERT INTO "CampaignMailbox" ("campaignId","emailAccountId")
SELECT c.id, a.id FROM "Campaign" c CROSS JOIN "EmailAccount" a WHERE c.status<>'DRAFT' AND a.id IN ('alex','mia');
-- Model only slots that have actually elapsed, using the same UTC weekdays as the worker.
WITH plans AS (
  SELECT a.id AS src, CASE a.id WHEN 'noah' THEN 'olivia' WHEN 'alex' THEN 'sam' WHEN 'sam' THEN 'alex'
    WHEN 'olivia' THEN 'noah' ELSE 'alex' END AS dest,
    current_date-d AS dt, current_date-d-a."warmupStartedAt"::date+1 AS day
  FROM "EmailAccount" a CROSS JOIN generate_series(0,7) d
  WHERE a."warmupEnabled" AND a."warmupStartedAt"::date<=current_date-d AND extract(isodow FROM current_date-d)<=5
), slots AS (
  SELECT src,dest,day,src||':'||dt||':'||n AS k,
    dt + time '07:00' + (n-1)*interval '12 hours'/target + interval '1 minute' AS at
  FROM plans, LATERAL (SELECT (ARRAY[5,6,8,10,12,15,18])[least(day,7)] AS target) t,
    LATERAL generate_series(1,target) n
)
INSERT INTO "WarmupMessage" (id,"workspaceId","fromId","toId","messageId","slotKey",day,status,"createdAt","sentAt","receivedAt")
SELECT k, 'studio', src, dest, '<oce-check-'||md5(k)||'@example.org>', k, day, 'SENT', at, at,
  CASE WHEN left(md5(k),1)<>'f' THEN at + interval '40 seconds' END FROM slots WHERE at < now()-interval '1 minute';
UPDATE "EmailAccount" a SET "sentToday" =
 (SELECT count(*) FROM "EmailLog" l WHERE l."emailAccountId"=a.id AND l.type IN ('SENT','BOUNCED') AND l."sentAt">=current_date) +
 (SELECT count(*) FROM "WarmupMessage" m WHERE m."fromId"=a.id AND m."createdAt">=current_date),
 "lastSentAt"=now()-interval '10 minutes';

-- PGlite has no background autovacuum daemon to populate planner statistics.
ANALYZE "Lead";
ANALYZE "Campaign";
ANALYZE "EmailLog";
ANALYZE "CampaignStep";
ANALYZE "BlockedEmail";
