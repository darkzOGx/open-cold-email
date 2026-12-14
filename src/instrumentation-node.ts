export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.OCE_DEMO === "1"
  )
    return;
  if (process.env.TRACKING_ENABLED === "true") (await import("./lib/tracking")).trackingOrigin();
  if (process.env.WORKERS_ENABLED !== "true") return;
  (await import("./lib/secrets")).dataKey();
  if (
    !process.env.DATABASE_URL ||
    !process.env.ADMIN_USERNAME ||
    !process.env.ADMIN_PASSWORD ||
    !process.env.NEXTAUTH_URL ||
    !process.env.NEXTAUTH_SECRET
  )
    throw new Error("Incomplete worker configuration.");

  const state = globalThis as typeof globalThis & { oceWorkers?: boolean };
  if (state.oceWorkers) return;
  const { startCampaignWorker } = await import("./worker/campaign-queue");
  const { startReplyWorker } = await import("./worker/reply-guy-queue");
  const { runWarmupCycle } = await import("./worker/warmup");
  const { syncUnibox, MailboxSyncError } = await import("./worker/imap-listener");
  state.oceWorkers = true;
  let syncing = false;
  let started = false;
  async function sync() {
    if (syncing) return;
    syncing = true;
    try {
      // A reply may have arrived during downtime. Do not let either a retained
      // Redis job or the Postgres due scan beat the first complete sync pass.
      try {
        await syncUnibox();
      } catch (error) {
        console.error("[Sync] Mailbox sync failed. Check connection settings.");
        if (!(error instanceof MailboxSyncError)) return;
      }
      if (!started) {
        startCampaignWorker();
        startReplyWorker();
        started = true;
      }
      await runWarmupCycle();
    } catch {
      console.error("[Delivery] Check held attempts, worker configuration and mailbox settings.");
    } finally {
      syncing = false;
    }
  }
  setInterval(sync, 60_000);
  void sync();
}
