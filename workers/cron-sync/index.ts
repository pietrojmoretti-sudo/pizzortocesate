import { createWorkerD1Client, type CloudflareD1Binding } from '../../shared/db-adapter';
import {
  ensureSeeded,
  getLabReport,
  getRomeDateTimeParts,
  sendLabConsolidatedReport,
  syncMenuFromPizzorto,
} from '../../shared/domain-service';
import type { NotificationEnv } from '../../shared/notification-providers';

interface Env extends NotificationEnv {
  DB: CloudflareD1Binding;
}

export default {
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const db = createWorkerD1Client(env.DB);
    await ensureSeeded(db);

    const rome = getRomeDateTimeParts();

    if (rome.hour < 12) {
      const syncLog = await syncMenuFromPizzorto(db, 'cron');
      console.log(
        `[Cron Sync] Status=${syncLog.status} Added=${syncLog.added_count} Deactivated=${syncLog.deactivated_count}`
      );
      const report = await getLabReport(db, rome.dateStr);
      console.log(
        `[Morning Lab Report ${rome.dateStr}] Orders=${report.total_orders} Items=${report.total_items} (CS=${report.orders_by_location.cesate} GB=${report.orders_by_location.garbagnate} AR=${report.orders_by_location.arese})`
      );
    }

    if (rome.hour === 19) {
      const dispatched = await sendLabConsolidatedReport(db, env, {
        dispatchType: 'auto_19',
      });
      console.log(
        `[Cron 19:00 Lab Dispatch] Skipped=${dispatched.skipped_already_sent} Date=${dispatched.log.pickup_date} Orders=${dispatched.log.total_orders} Status=${dispatched.log.status}`
      );
    }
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
    return new Response(
      JSON.stringify({
        ok: true,
        date: dateStr,
        total_orders: report.total_orders,
        orders_by_location: report.orders_by_location,
      }),
      {
        headers: { 'Content-Type': 'application/json' },
      }
    );
  },
};
