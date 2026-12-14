-- Old installations can have an opt-out or hard bounce only on a campaign lead.
-- Preserve existing notes, including blocks recorded with different letter case.
WITH exclusions AS (
  SELECT c."workspaceId", lower(btrim(l.email)) AS email,
         min(l.id) AS original_id,
         CASE WHEN bool_or(l.status = 'UNSUBSCRIBED') THEN 'UNSUBSCRIBED' ELSE 'BOUNCED' END AS reason
  FROM "Lead" l JOIN "Campaign" c ON c.id = l."campaignId"
  WHERE l.status IN ('UNSUBSCRIBED', 'BOUNCED') AND btrim(l.email) <> ''
  GROUP BY c."workspaceId", lower(btrim(l.email))
)
INSERT INTO "BlockedEmail" (id, "workspaceId", email, reason)
SELECT 'historical-' || original_id, e."workspaceId", e.email, e.reason
FROM exclusions e
WHERE NOT EXISTS (
  SELECT 1 FROM "BlockedEmail" b
  WHERE b."workspaceId" = e."workspaceId" AND lower(btrim(b.email)) = e.email
)
ON CONFLICT ("workspaceId", email) DO NOTHING;
