import { createWorkerD1Client, type CloudflareD1Binding } from '../../shared/db-adapter';
import {
  dispatchDailyBottegaOrdersToDropSync,
  ensureSeeded,
  getDropSyncConfig,
  getLabReport,
  getRomeDateTimeParts,
  sendLabConsolidatedReport,
  syncBottegaFromDropSync,
  syncMenuFromPizzorto,
} from '../../shared/domain-service';
import type { DropSyncEnv } from '../../shared/dropsync-client';
import type { NotificationEnv } from '../../shared/notification-providers';
import {
  buildSecurityHeaders,
  cleanSecretEnvValue,
  timingSafeEqualString,
} from '../../shared/security';

interface Env extends NotificationEnv, DropSyncEnv {
  DB: CloudflareD1Binding;
  CRON_ACCESS_TOKEN?: string;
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
      if (getDropSyncConfig(env).configured) {
        try {
          const dsLog = await syncBottegaFromDropSync(db, env, {
            triggerType: 'cron',
            fullReconcile: true,
          });
          console.log(
            `[Cron DropSync] Status=${dsLog.status} Sources=${dsLog.sources_count} Added=${dsLog.added_count} Updated=${dsLog.updated_count} Deactivated=${dsLog.deactivated_count}`
          );
        } catch (err) {
          console.error('[Cron DropSync Error]', err);
        }
      }
      const report = await getLabReport(db, rome.dateStr);
      console.log(
        `[Morning Lab Report ${rome.dateStr}] Orders=${report.total_orders} Items=${report.total_items} (CS=${report.orders_by_location.cesate} GB=${report.orders_by_location.garbagnate} AR=${report.orders_by_location.arese})`
      );
    }

    if (rome.hour === 19) {
      let dropSyncSummary = undefined;
      try {
        dropSyncSummary = await dispatchDailyBottegaOrdersToDropSync(db, env);
        console.log(
          `[Cron 19:00 DropSync Dispatch] Configured=${dropSyncSummary.configured} Orders=${dropSyncSummary.dispatched_orders} PointReqs=${dropSyncSummary.dispatched_point_requests} Skipped=${dropSyncSummary.skipped_already_sent} Errors=${dropSyncSummary.errors.length}`
        );
      } catch (err) {
        console.error('[Cron 19:00 DropSync Dispatch Error]', err);
      }

      const dispatched = await sendLabConsolidatedReport(db, env, {
        dispatchType: 'auto_19',
        dropSyncSummary,
      });
      console.log(
        `[Cron 19:00 Lab+Bottega Dispatch] Skipped=${dispatched.skipped_already_sent} Date=${dispatched.log.pickup_date} Orders=${dispatched.log.total_orders} Status=${dispatched.log.status}`
      );
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const isHttps = url.protocol === 'https:';
    const baseHeaders = {
      ...buildSecurityHeaders(isHttps),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    };

    if (request.method.toUpperCase() !== 'GET') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: baseHeaders,
      });
    }

    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, worker: 'pizzorto-cesate-cron' }), {
        status: 200,
        headers: baseHeaders,
      });
    }

    if (url.pathname === '/status') {
      const expectedToken = cleanSecretEnvValue(env.CRON_ACCESS_TOKEN);
      const authHeader = request.headers.get('authorization') || '';
      const bearer = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const headerToken = (request.headers.get('x-cron-token') || bearer).trim();

      if (!expectedToken || !headerToken || !timingSafeEqualString(headerToken, expectedToken)) {
        return new Response(JSON.stringify({ error: 'Forbidden' }), {
          status: 403,
          headers: baseHeaders,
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
          status: 200,
          headers: baseHeaders,
        }
      );
    }

    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: baseHeaders,
    });
  },
};
