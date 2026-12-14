BEGIN;
-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "deliveryPaused" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EmailAccount" ADD COLUMN     "lastSyncAt" TIMESTAMP(3),
ADD COLUMN     "outreachEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "repliesToday" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "replyReserve" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "syncFailedAt" TIMESTAMP(3),
ADD COLUMN     "warmupBaseDay" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "warmupCap" INTEGER NOT NULL DEFAULT 18,
ADD COLUMN     "warmupStartedAt" TIMESTAMP(3),
ALTER COLUMN "dailyLimit" SET DEFAULT 30;

-- CreateTable
CREATE TABLE "CampaignMailbox" (
    "campaignId" TEXT NOT NULL,
    "emailAccountId" TEXT NOT NULL,

    CONSTRAINT "CampaignMailbox_pkey" PRIMARY KEY ("campaignId","emailAccountId")
);

-- CreateTable
CREATE TABLE "WarmupMessage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "slotKey" TEXT NOT NULL,
    "replyToId" TEXT,
    "day" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),

    CONSTRAINT "WarmupMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WarmupIdentity" (
    "workspaceId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "lastReset" TEXT NOT NULL,

    CONSTRAINT "WarmupIdentity_pkey" PRIMARY KEY ("workspaceId","email")
);

-- CreateTable
CREATE TABLE "WarmupHistory" (
    "workspaceId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WarmupHistory_pkey" PRIMARY KEY ("workspaceId","sourceKey")
);

-- CreateIndex
CREATE INDEX "CampaignMailbox_emailAccountId_idx" ON "CampaignMailbox"("emailAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "WarmupMessage_messageId_key" ON "WarmupMessage"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "WarmupMessage_slotKey_key" ON "WarmupMessage"("slotKey");

-- CreateIndex
CREATE UNIQUE INDEX "WarmupMessage_replyToId_key" ON "WarmupMessage"("replyToId");

-- CreateIndex
CREATE INDEX "WarmupMessage_workspaceId_createdAt_idx" ON "WarmupMessage"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "WarmupMessage_toId_receivedAt_idx" ON "WarmupMessage"("toId", "receivedAt");

-- CreateIndex
CREATE INDEX "WarmupMessage_fromId_createdAt_idx" ON "WarmupMessage"("fromId", "createdAt");

-- CreateIndex
CREATE INDEX "WarmupHistory_workspaceId_at_idx" ON "WarmupHistory"("workspaceId", "at");

-- AddForeignKey
ALTER TABLE "CampaignMailbox" ADD CONSTRAINT "CampaignMailbox_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignMailbox" ADD CONSTRAINT "CampaignMailbox_emailAccountId_fkey" FOREIGN KEY ("emailAccountId") REFERENCES "EmailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WarmupMessage" ADD CONSTRAINT "WarmupMessage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WarmupMessage" ADD CONSTRAINT "WarmupMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "WarmupMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WarmupIdentity" ADD CONSTRAINT "WarmupIdentity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WarmupHistory" ADD CONSTRAINT "WarmupHistory_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Preserve old credentials and history, but never enroll old identities or replay old work.
UPDATE "EmailAccount" SET "warmupEnabled"=false;
UPDATE "Campaign" SET status='PAUSED', "pauseReason"='Review recipients and select sending mailboxes after upgrading.' WHERE status='ACTIVE';
UPDATE "SenderCampaign" SET status='PAUSED' WHERE status IN ('PENDING','RUNNING');
UPDATE "ReplyGuyConfig" SET enabled=false;
UPDATE "EmailLog" SET type='MANUAL_SENT' WHERE type='SENT' AND "deliveryKey" LIKE 'reply:%';
COMMIT;
