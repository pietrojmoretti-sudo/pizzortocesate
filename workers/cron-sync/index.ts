import { createWorkerD1Client, type CloudflareD1Binding } from '../../shared/db-adapter';
import {
  ensureSeeded,
  getLabReport,
  getRomeDateTimeParts,
  syncMenuFromPizzorto,
} from '../../shared/domain-service';

interface Env {
  DB: CloudflareD1Binding;
}

export default {
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const db = createWorkerD1Client(env.DB);
    await ensureSeeded(db);

    // 1. Daily sync from pizzorto.it (adds new items, disables removed items, keeps local items untouched)
    const syncLog = await syncMenuFromPizzorto(db, 'cron');
    console.log(
      `[Cron Sync] Status=${syncLog.status} Added=${syncLog.added_count} Deactivated=${syncLog.deactivated_count}`
    );

    // 2. Compute today's morning aggregated report for the laboratory
    const { dateStr } = getRomeDateTimeParts();
    const report = await getLabReport(db, dateStr);
    console.log(
      `[Morning Lab Report ${dateStr}] Orders=${report.total_orders} Items=${report.total_items}`
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, worker: 'pizzorto-cesate-cron' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const db = createWorkerD1Client(env.DB);
    await ensureSeeded(db);
    const { dateStr } = getRomeDateTimeParts();
    const report = await getLabReport(db, dateStr);
    return new Response(JSON.stringify({ ok: true, date: dateStr, total_orders: report.total_orders }), {
      headers: { 'Content-Type': 'application/json' },
    });
  },
};
