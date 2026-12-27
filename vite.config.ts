import { defineConfig, Plugin } from 'vite';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * CSRF guard for the dev-only endpoints (M-1): a malicious page the developer
 * visits could otherwise fire no-preflight POSTs at localhost and spawn
 * claude -p / write files. Require same-origin (when Origin is present) and a
 * JSON content type — cross-site JSON POSTs always trigger preflight, which we
 * never answer.
 */
function guardDevEndpoint(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method !== 'POST') { res.statusCode = 405; res.end(); return false; }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!host || (origin !== `http://${host}` && origin !== `https://${host}`)) {
    res.statusCode = 403; res.end(); return false;
  }
  if (!String(req.headers['content-type'] ?? '').includes('application/json')) {
    res.statusCode = 415; res.end(); return false;
  }
  return true;
}

/** Shared dev representation of the assets that make-demo-cards writes at build. */
import { buildFictionalAssets } from './scripts/fictional-campaign.mjs';
function fictionalCampaignAssets(): { manifest: Record<string, unknown>; cards: Map<string, Record<string, unknown>> } {
  const { cards, manifest } = buildFictionalAssets(process.cwd());
  return { cards, manifest };
}

/**
 * Dev-only QA telemetry sink: the game POSTs gameplay events to /__qa and they
 * land as JSONL in qa-logs/ for analysis. Exists only in the dev server —
 * production builds have no endpoint and fall back to localStorage.
 */
function qaTelemetryPlugin(): Plugin {
  return {
    name: 'qa-telemetry',
    configureServer(server) {
      const dir = join(process.cwd(), 'qa-logs');
      mkdirSync(dir, { recursive: true });
      server.middlewares.use('/__qa', (req, res) => {
        if (!guardDevEndpoint(req, res)) return;
        let body = '';
        req.on('data', (chunk) => { body += chunk; if (body.length > 1e6) req.destroy(); });
        req.on('end', () => {
          try {
            const payload = JSON.parse(body);
            const day = new Date().toISOString().slice(0, 10);
            const line = JSON.stringify({ received: new Date().toISOString(), ...payload });
            appendFileSync(join(dir, `qa-${day}.jsonl`), line + '\n');
            res.statusCode = 204;
          } catch {
            res.statusCode = 400;
          }
          res.end();
        });
      });
    },
  };
}

/**
 * Dev-only local campaign enrichment. It is started only from the explicit
 * ENRICH flow (or npm run enrich), never merely by opening a session. One job
 * owns the staging manifest at a time; a second start attaches to its status.
 */
function campaignEnrichmentPlugin(): Plugin {
  let job: { child: ReturnType<typeof spawn>; status: Record<string, unknown> } | null = null;
  const statusPath = join(process.cwd(), 'qa-logs', 'enrichment-status.json');
  const readStatus = (): Record<string, unknown> => {
    try { return JSON.parse(readFileSync(statusPath, 'utf8')); } catch { return { status: 'idle' }; }
  };
  const json = (res: ServerResponse, value: unknown, code = 200) => {
    res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));
  };
  return {
    name: 'campaign-enrichment',
    configureServer(server) {
      const fictional = fictionalCampaignAssets();
      // The build writes these assets to dist/cards. The dev server creates the
      // identical fictional surface in memory, without putting it in a player's
      // private public/cards directory.
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET') { next(); return; }
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
        if (pathname === '/cards/campaigns/openclaw-hermes.json') {
          res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(fictional.manifest)); return;
        }
        const match = pathname.match(/^\/cards\/(openclaw-hermes\/\d{2}\.json)$/);
        if (match) {
          const card = fictional.cards.get(match[1]);
          if (card) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(card)); return; }
        }
        next();
      });
      server.middlewares.use('/__enrich/status', (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return; }
        // llmCmd powers the consent screen: the player sees WHICH command
        // will read their excerpts before confirming
        json(res, { ...(job?.status ?? readStatus()), llmCmd: process.env.AIAIO_LLM_CMD ? 'custom AIAIO_LLM_CMD (verify locally before proceeding)' : 'claude -p', jobLive: !!job });
      });
      server.middlewares.use('/__enrich/cancel', (req, res) => {
        if (!guardDevEndpoint(req, res)) return;
        req.resume(); // consume the body — 'end' never fires on an unread stream
        req.on('end', () => {
          if (job) job.child.kill();
          job = null;
          try {
            const campaignDir = join(process.cwd(), 'public', 'cards', 'campaigns');
            for (const file of readdirSync(campaignDir)) {
              if (file.startsWith('latest.json.') && file.endsWith('.staging')) rmSync(join(campaignDir, file));
            }
          } catch { /* no staging directory yet */ }
          const status = { status: 'cancelled', detail: 'Campaign staging discarded; the prior ready campaign remains available.', updatedAt: new Date().toISOString() };
          try { writeFileSync(statusPath, JSON.stringify(status, null, 2) + '\n'); } catch { /* best effort */ }
          json(res, status);
        });
      });
      server.middlewares.use('/__enrich/campaign', (req, res) => {
        if (!guardDevEndpoint(req, res)) return;
        let body = '';
        req.on('data', (chunk) => { body += chunk; if (body.length > 20_000) req.destroy(); });
        req.on('end', () => {
          let payload: { profile?: string; selection?: string; pace?: string; tone?: string; remix?: string; baseline?: boolean };
          try { payload = JSON.parse(body); } catch { json(res, { status: 'failed', detail: 'Malformed enrichment request.' }, 400); return; }
          if (job) { json(res, { ...job.status, attached: true }); return; }
          const profile = payload.profile === 'opening' ? 'opening' : payload.profile === 'campaign' ? 'campaign' : null;
          const selection = ['story', 'hardest', 'longest'].includes(String(payload.selection)) ? String(payload.selection) : 'story';
          const pace = ['calm', 'balanced', 'intense'].includes(String(payload.pace)) ? String(payload.pace) : 'balanced';
          const remix = ['gentle', 'balanced', 'brutal'].includes(String(payload.remix)) ? String(payload.remix) : null;
          if (!profile) { json(res, { status: 'failed', detail: 'Choose an Opening or Campaign.' }, 400); return; }
          const command = ['scripts/enrich-campaign.mjs', '--profile', profile, '--selection', selection, '--pace', pace, '--tone', String(payload.tone ?? 'dry mission control').slice(0, 80), '--status', statusPath];
          if (remix) command.push('--remix', remix);
          if (payload.baseline === true) command.push('--baseline'); // the failure path's "build it deterministic" rescue
          const child = spawn('node', command, { stdio: ['ignore', 'pipe', 'pipe'] });
          const initial = { status: 'running', detail: 'Starting local campaign enrichment.', profile, updatedAt: new Date().toISOString() };
          try { writeFileSync(statusPath, JSON.stringify(initial, null, 2) + '\n'); } catch { /* poller can still use in-memory status */ }
          job = { child, status: initial };
          child.stdout.on('data', () => { if (job) job.status = readStatus(); });
          child.on('close', () => { const finished = readStatus(); if (job) job.status = finished; job = null; });
          child.on('error', () => { const failed = { status: 'failed', detail: 'Could not start the local enrichment job.' }; try { writeFileSync(statusPath, JSON.stringify(failed)); } catch { /* ignore */ } job = null; });
          json(res, initial);
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1', cors: false,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,db,sqlite}', '**/.git/**', '**/qa-logs/**', '**/session-dumps/**', '**/*.jsonl'] },
  },
  build: { copyPublicDir: false, target: 'es2020' },
  plugins: [...(process.env.VITE_AIAIO_QA === '1' ? [qaTelemetryPlugin()] : []), campaignEnrichmentPlugin()],
});
