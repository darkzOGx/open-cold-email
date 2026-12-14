BEGIN;
-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "outcome" TEXT,
ADD COLUMN     "remindAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "CampaignStep_campaignId_order_idx" ON "CampaignStep"("campaignId", "order");

-- CreateIndex
CREATE INDEX "Lead_campaignId_id_idx" ON "Lead"("campaignId", "id");

-- CreateIndex
CREATE INDEX "Lead_remindAt_idx" ON "Lead"("remindAt");

-- CreateIndex
CREATE INDEX "EmailLog_type_leadId_sentAt_idx" ON "EmailLog"("type", "leadId", "sentAt" DESC);


-- Expression indexes for case-insensitive eligibility checks during launch.
CREATE INDEX "Lead_email_lower_idx" ON "Lead" (lower(email));
CREATE INDEX "BlockedEmail_workspace_lower_idx" ON "BlockedEmail" ("workspaceId",lower(email));
ANALYZE "Lead";
ANALYZE "BlockedEmail";
COMMIT;
