-- Robots: staff can take a robot offline, the owner confirms the emergency stop test,
-- new robots start private. Existing robots keep their settings.
ALTER TABLE "robots"
  ADD COLUMN "takenOffline" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "emergencyStopTestedAt" TIMESTAMP(3),
  ALTER COLUMN "visibility" SET DEFAULT 'PRIVATE';

UPDATE "robots"
SET "metadata" = ("metadata" #- '{access,estop}') - 'streamKeyIssuedAt'
WHERE jsonb_typeof("metadata") = 'object';

ALTER TABLE "robots" DROP CONSTRAINT "robots_swarmGroupId_fkey";
DROP INDEX "robots_streamKeyHash_key";
DROP INDEX "robots_visibility_isFeatured_viewerCount_createdAt_idx";
ALTER TABLE "robots"
  DROP COLUMN "streamKeyHash",
  DROP COLUMN "livekitRoom",
  DROP COLUMN "maxViewers",
  DROP COLUMN "maxControllers",
  DROP COLUMN "scheduleStart",
  DROP COLUMN "scheduleEnd",
  DROP COLUMN "timezone",
  DROP COLUMN "isFeatured",
  DROP COLUMN "recordSessions",
  DROP COLUMN "aiAssistEnabled",
  DROP COLUMN "ros2Enabled",
  DROP COLUMN "swarmGroupId",
  DROP COLUMN "totalViewers";
CREATE INDEX "robots_visibility_viewerCount_createdAt_idx"
  ON "robots"("visibility", "viewerCount" DESC, "createdAt" DESC);
DROP TABLE "swarm_groups";

-- Command history stays for the ledger when a robot is deleted.
ALTER TABLE "control_commands" DROP CONSTRAINT "control_commands_robotId_fkey";
ALTER TABLE "control_commands" ALTER COLUMN "robotId" DROP NOT NULL;
ALTER TABLE "control_commands"
  ADD CONSTRAINT "control_commands_robotId_fkey" FOREIGN KEY ("robotId") REFERENCES "robots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Values no version ever wrote. Rows added by hand keep the old value in errorCode or metadata.
UPDATE "control_commands"
SET "errorCode" = COALESCE("errorCode", "status"::text), "status" = 'COMPENSATED'
WHERE "status" IN ('NACKED', 'TIMED_OUT');
ALTER TYPE "ControlCommandStatus" RENAME TO "ControlCommandStatus_old";
CREATE TYPE "ControlCommandStatus" AS ENUM ('PENDING', 'ACKED', 'COMPENSATED');
ALTER TABLE "control_commands"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "ControlCommandStatus" USING ("status"::text::"ControlCommandStatus"),
  ALTER COLUMN "status" SET DEFAULT 'PENDING';
DROP TYPE "ControlCommandStatus_old";

UPDATE "transactions"
SET "metadata" = CASE WHEN jsonb_typeof("metadata") = 'object' THEN "metadata" ELSE '{}'::jsonb END
      || jsonb_build_object('previousType', "type"::text),
    "type" = 'ADMIN_ADJUSTMENT'
WHERE "type" IN ('PRIORITY_QUEUE', 'FEATURED_ROBOT', 'BATTLE_ENTRY');
ALTER TYPE "TransactionType" RENAME TO "TransactionType_old";
CREATE TYPE "TransactionType" AS ENUM ('DEPOSIT', 'WITHDRAWAL', 'REWARD', 'BUTTON_SPEND', 'BUTTON_PAYOUT', 'DONATION_SENT', 'DONATION_RECEIVED', 'PLATFORM_FEE', 'ADMIN_ADJUSTMENT', 'REFUND', 'CHARGEBACK');
ALTER TABLE "transactions"
  ALTER COLUMN "type" TYPE "TransactionType" USING ("type"::text::"TransactionType");
DROP TYPE "TransactionType_old";

-- Subscriptions are gone. Keep the reference of any old purchase in its metadata.
UPDATE "billing_intents"
SET "metadata" = CASE WHEN jsonb_typeof("metadata") = 'object' THEN "metadata" ELSE '{}'::jsonb END
      || jsonb_strip_nulls(jsonb_build_object(
           'purchaseType', "purchaseType"::text,
           'providerSubscriptionRef', "providerSubscriptionRef"))
WHERE "purchaseType" = 'SUBSCRIPTION' OR "providerSubscriptionRef" IS NOT NULL;
DROP INDEX "billing_intents_provider_providerSubscriptionRef_key";
DROP INDEX "billing_intents_userId_purchaseType_status_idx";
ALTER TABLE "billing_intents"
  DROP COLUMN "providerSubscriptionRef",
  DROP COLUMN "purchaseType";
CREATE INDEX "billing_intents_userId_status_idx" ON "billing_intents"("userId", "status");
DROP TYPE "BillingPurchaseType";

-- An inactive webhook could never be switched on again; it must not start sending now.
DELETE FROM "robot_webhooks" WHERE NOT "isActive";
DROP INDEX "robot_webhooks_robotId_isActive_idx";
ALTER TABLE "robot_webhooks" DROP COLUMN "isActive";

ALTER TABLE "sessions"
  DROP COLUMN "recordingUrl",
  DROP COLUMN "avgLatencyMs";

DROP INDEX "users_emailVerificationToken_key";
ALTER TABLE "users"
  DROP COLUMN "emailVerificationToken",
  DROP COLUMN "emailVerificationExpiry";

CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'RESOLVED');
CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "reporterId" UUID,
    "robotId" UUID,
    "userId" UUID,
    "reason" VARCHAR(64) NOT NULL,
    "details" VARCHAR(1000),
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reports_status_createdAt_idx" ON "reports"("status", "createdAt");
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_robotId_fkey" FOREIGN KEY ("robotId") REFERENCES "robots"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
