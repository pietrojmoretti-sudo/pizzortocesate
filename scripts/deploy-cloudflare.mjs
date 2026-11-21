#!/usr/bin/env node
import 'dotenv/config';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_ACCOUNT_ID = '3f82a3b27979c9c6b34a42725bcbfff1';
const DB_NAME = 'pizzorto-cesate-db';
const PAGES_PROJECT = 'pizzorto-point-cesate';
const R2_BUCKET = 'pizzortopointcesate';
const LIVE_URL = 'https://pizzortocesate.phoenixonline.it';

function cleanEnv(val) {
  const s = String(val || '').trim();
  if (!s || /^x+$/i.test(s)) return '';
  const l = s.toLowerCase();
  if (l === 'placeholder' || l === 'changeme' || l.startsWith('your-')) return '';
  return s;
}

const accountId = cleanEnv(process.env.CLOUDFLARE_ACCOUNT_ID) || DEFAULT_ACCOUNT_ID;
const apiToken = cleanEnv(process.env.CLOUDFLARE_API_TOKEN);
const backupOnly = process.argv.includes('--backup-only');
const skipBackup = process.argv.includes('--skip-backup');

if (!apiToken) {
  console.error(
    '[Deploy Cloudflare] CLOUDFLARE_API_TOKEN mancante o impostato a "xxxxxxx". Configuralo in .env o nelle variabili CI.'
  );
  process.exit(1);
}

const cfEnv = {
  ...process.env,
  CLOUDFLARE_ACCOUNT_ID: accountId,
  CLOUDFLARE_API_TOKEN: apiToken,
  CI: 'true',
};

function run(cmd, options = {}) {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, {
    stdio: 'inherit',
    env: cfEnv,
    ...options,
  });
}

async function verifyToken() {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/tokens/verify`,
    { headers: { Authorization: `Bearer ${apiToken}` } }
  );
  const data = await res.json();
  if (!res.ok || !data?.success || data?.result?.status !== 'active') {
    throw new Error(`Token Cloudflare non valido o non attivo (HTTP ${res.status}).`);
  }
  console.log(`✓ Token Cloudflare verificato (status=${data.result.status})`);
}

function backupD1ToR2() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const tmpFile = path.resolve('/tmp', `pizzorto-d1-backup-${stamp}.sql`);
  try {
    run(`npx --yes wrangler d1 export ${DB_NAME} --remote --output "${tmpFile}"`);
    if (fs.existsSync(tmpFile)) {
      const r2Key = `${R2_BUCKET}/backups/${stamp}.sql`;
      run(`npx --yes wrangler r2 object put "${r2Key}" --file "${tmpFile}" --remote`);
      console.log(`✓ Backup D1 salvato su R2: ${r2Key}`);
    }
  } catch (err) {
    console.warn(
      `[Backup Warning] Backup D1->R2 non completato (${err instanceof Error ? err.message : String(err)}). Proseguo con il deploy.`
    );
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.rmSync(tmpFile, { force: true });
    }
  }
}

async function verifyLive() {
  const healthRes = await fetch(`${LIVE_URL}/api/health`);
  if (!healthRes.ok) {
    throw new Error(`Live health check fallito: HTTP ${healthRes.status}`);
  }
  const health = await healthRes.json();
  if (!health.ok) {
    throw new Error(`Live /api/health ha risposto ok=false`);
  }

  const bootRes = await fetch(`${LIVE_URL}/api/bootstrap`);
  if (!bootRes.ok) {
    throw new Error(`Live bootstrap check fallito: HTTP ${bootRes.status}`);
  }
  const boot = await bootRes.json();
  const locsCount = Array.isArray(boot.locations) ? boot.locations.length : 0;
  const menuCount = Array.isArray(boot.menu) ? boot.menu.length : 0;
  console.log(
    `✓ Live verificato (${LIVE_URL}): runtime=${health.runtime}, sedi=${locsCount}, articoli=${menuCount}, providers=${JSON.stringify(boot.settings?.payment_capabilities?.active_providers || [])}`
  );
}

(async () => {
  await verifyToken();

  if (!skipBackup) {
    backupD1ToR2();
  }

  if (backupOnly) {
    console.log('\n✓ Backup D1 su R2 completato.');
    return;
  }

  // 1. Migrazioni D1 remote idempotenti (non interattivo grazie a echo y + CI=true)
  run(`bash -lc 'printf "y\\n" | npx --yes wrangler d1 migrations apply ${DB_NAME} --remote'`);

  // 2. Verifica TypeScript & Build Vite Frontend + Assets
  run('npm run lint && npm run build');

  // 3. Deploy Cloudflare Pages (Frontend + Functions)
  run(
    `npx --yes wrangler pages deploy dist --project-name ${PAGES_PROJECT} --commit-dirty=true`
  );

  // 4. Deploy Worker Cron Giornaliero (04:00 UTC sync + 19:00 Europe/Rome consuntivo)
  run('npx --yes wrangler deploy --config workers/cron-sync/wrangler.toml');

  // 5. Verifica live post-deploy (sola lettura)
  await verifyLive();

  console.log('\n✅ Deploy automatico su Cloudflare completato con successo!');
})().catch((err) => {
  console.error('\n❌ Errore deploy Cloudflare:', err instanceof Error ? err.message : err);
  process.exit(1);
});
