import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import { isVmBrowserAvailable, runVmChromiumTool } from './vmBrowser.ts';

export const MAX_SCREENSHOT_COUNT = 20;
export const DEFAULT_SCREENSHOT_COUNT = 3;
export const MIN_RECORDING_SECONDS = 5;
export const MAX_RECORDING_SECONDS = 300; // 5 minutes hard cap
export const DEFAULT_RECORDING_SECONDS = 30;
const SESSION_TTL_MS = 20 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 5;

export const BROWSER_WORKER_TOOLS = new Set([
  // A. Browser lifecycle (5)
  'browser_launch',
  'browser_close',
  'browser_navigate',
  'browser_reload',
  'browser_set_viewport',
  // B. Screenshot engine (4)
  'capture_full_page',
  'capture_viewport',
  'capture_element',
  'capture_screenshot_sequence',
  // C. Video recording (3)
  'start_browser_recording',
  'stop_browser_recording',
  'get_recording_artifact',
  // D. Rendered-page inspection (5)
  'inspect_rendered_dom',
  'inspect_computed_styles',
  'execute_page_script',
  'inspect_loaded_assets',
  'inspect_page_accessibility',
  // E. Network and console (4)
  'capture_network_requests',
  'inspect_failed_requests',
  'capture_console_events',
  'inspect_api_responses',
  // F. Quality and reporting (4)
  'inspect_page_performance',
  'test_responsive_layout',
  'compare_visual_snapshots',
  'generate_inspection_report',
  // Legacy aliases mapped to real Chromium
  'playwright_navigate_and_inspect',
  'playwright_capture_screenshot',
]);

interface NetworkLogItem {
  url: string;
  method: string;
  resourceType: string;
  status: number;
  ok: boolean;
  failure?: string;
  contentType?: string;
  timestamp: string;
}

interface ConsoleLogItem {
  type: string;
  text: string;
  timestamp: string;
}

interface RecordingState {
  id: string;
  dir: string;
  videoPath: string | null;
  startedAt: string;
  stoppedAt?: string;
  durationSeconds: number;
  active: boolean;
  sizeBytes?: number;
  autoStopTimer?: ReturnType<typeof setTimeout>;
  context?: BrowserContext;
  page?: Page;
}

interface RealBrowserSession {
  id: string;
  ownerUid: string | null;
  context: BrowserContext;
  page: Page;
  viewport: { width: number; height: number };
  history: string[];
  networkLog: NetworkLogItem[];
  consoleLog: ConsoleLogItem[];
  apiResponses: Array<{ url: string; status: number; contentType: string; preview: string; timestamp: string }>;
  recording: RecordingState | null;
  lastScreenshotBytes: number | null;
  createdAt: string;
  expiresAtMs: number;
}

let sharedBrowser: Browser | null = null;
let playwrightLoadFailed = false;
const sessions = new Map<string, RealBrowserSession>();

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d{1,3})\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validateSafeTargetUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'A valid http(s) "url" is required.' };
  }
  const candidate = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: `Disallowed URL protocol "${parsed.protocol}". Only http/https are permitted.` };
    }
    if (isPrivateOrBlockedHost(parsed.hostname)) {
      return { ok: false, error: `Blocked private/loopback target host "${parsed.hostname}".` };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: `Invalid URL "${raw}".` };
  }
}

export function clampScreenshotCount(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : DEFAULT_SCREENSHOT_COUNT;
  return Math.max(1, Math.min(MAX_SCREENSHOT_COUNT, n));
}

export function clampRecordingSeconds(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : DEFAULT_RECORDING_SECONDS;
  return Math.max(MIN_RECORDING_SECONDS, Math.min(MAX_RECORDING_SECONDS, n));
}

export const DEFAULT_AI_STUDIO_BROWSER_URL =
  'https://ais-pre-aixvtpbs34jkh6pwkztopu-132417710935.asia-southeast1.run.app';

export function getBrowserWorkerConfig() {
  const url = (process.env['BROWSER_WORKER_URL'] || '').trim().replace(/\/+$/, '');
  const token = (process.env['BROWSER_WORKER_TOKEN'] || '').trim();
  return {
    configured: Boolean(url && token),
    url: url || null,
    hasToken: Boolean(token),
    token,
  };
}

async function getChromiumBrowser(): Promise<Browser | null> {
  if (playwrightLoadFailed) return null;
  if (sharedBrowser && sharedBrowser.isConnected()) return sharedBrowser;
  try {
    const pw = await import('playwright');
    sharedBrowser = await pw.chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });
    return sharedBrowser;
  } catch {
    playwrightLoadFailed = true;
    return null;
  }
}

function attachPageListeners(session: RealBrowserSession, page: Page): void {
  page.on('console', (msg) => {
    session.consoleLog.push({
      type: msg.type(),
      text: msg.text().slice(0, 500),
      timestamp: new Date().toISOString(),
    });
    if (session.consoleLog.length > 200) session.consoleLog.shift();
  });

  page.on('pageerror', (err) => {
    session.consoleLog.push({
      type: 'pageerror',
      text: err.message.slice(0, 500),
      timestamp: new Date().toISOString(),
    });
    if (session.consoleLog.length > 200) session.consoleLog.shift();
  });

  page.on('requestfailed', (req) => {
    session.networkLog.push({
      url: req.url(),
      method: req.method(),
      resourceType: req.resourceType(),
      status: 0,
      ok: false,
      failure: req.failure()?.errorText || 'failed',
      timestamp: new Date().toISOString(),
    });
    if (session.networkLog.length > 250) session.networkLog.shift();
  });

  page.on('response', async (resp) => {
    const req = resp.request();
    const ct = resp.headers()['content-type'] || '';
    const item: NetworkLogItem = {
      url: resp.url(),
      method: req.method(),
      resourceType: req.resourceType(),
      status: resp.status(),
      ok: resp.ok(),
      contentType: ct,
      timestamp: new Date().toISOString(),
    };
    session.networkLog.push(item);
    if (session.networkLog.length > 250) session.networkLog.shift();

    if ((req.resourceType() === 'fetch' || req.resourceType() === 'xhr') && ct.includes('json')) {
      try {
        const text = (await resp.text()).slice(0, 1200);
        session.apiResponses.push({
          url: resp.url(),
          status: resp.status(),
          contentType: ct,
          preview: text,
          timestamp: new Date().toISOString(),
        });
        if (session.apiResponses.length > 50) session.apiResponses.shift();
      } catch {
        // Ignore unreadable body
      }
    }
  });
}

async function pruneExpiredSessions(): Promise<void> {
  const now = Date.now();
  for (const [id, s] of sessions.entries()) {
    if (s.expiresAtMs <= now) {
      await closeSession(id);
    }
  }
  while (sessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    await closeSession(oldest);
  }
}

async function closeSession(id: string): Promise<boolean> {
  const s = sessions.get(id);
  if (!s) return false;
  sessions.delete(id);
  if (s.recording?.autoStopTimer) clearTimeout(s.recording.autoStopTimer);
  try {
    if (s.recording?.context) await s.recording.context.close();
  } catch {
    // ignore
  }
  try {
    await s.context.close();
  } catch {
    // ignore
  }
  return true;
}

async function getOrCreateSession(
  browser: Browser,
  args: Record<string, unknown>,
  ownerUid: string | null,
): Promise<RealBrowserSession> {
  const reqId = typeof args['session_id'] === 'string' && args['session_id'].trim() ? args['session_id'].trim() : '';
  if (reqId) {
    const existing = sessions.get(reqId);
    if (existing) {
      existing.expiresAtMs = Date.now() + SESSION_TTL_MS;
      return existing;
    }
  }
  await pruneExpiredSessions();
  const id = reqId || `chr_${crypto.randomBytes(5).toString('hex')}`;
  const width = typeof args['width'] === 'number' ? Math.max(200, Math.min(3840, Math.round(args['width']))) : 1280;
  const height = typeof args['height'] === 'number' ? Math.max(200, Math.min(2160, Math.round(args['height']))) : 720;

  const context = await browser.newContext({
    viewport: { width, height },
    userAgent: 'Cortex-Real-Chromium/160 (Playwright)',
  });
  const page = await context.newPage();
  const session: RealBrowserSession = {
    id,
    ownerUid,
    context,
    page,
    viewport: { width, height },
    history: [],
    networkLog: [],
    consoleLog: [],
    apiResponses: [],
    recording: null,
    lastScreenshotBytes: null,
    createdAt: new Date().toISOString(),
    expiresAtMs: Date.now() + SESSION_TTL_MS,
  };
  attachPageListeners(session, page);
  sessions.set(id, session);
  return session;
}

async function navigateRealPage(session: RealBrowserSession, targetUrl: string): Promise<{ status: number; title: string; url: string }> {
  let status = 0;
  try {
    const resp = await session.page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 20_000 });
    status = resp?.status() ?? 0;
  } catch {
    const resp = await session.page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    status = resp?.status() ?? 0;
  }
  const finalUrl = session.page.url();
  const title = await session.page.title();
  session.history.push(finalUrl);
  if (session.history.length > 25) session.history.shift();
  return { status, title, url: finalUrl };
}

async function finalizeRecording(session: RealBrowserSession): Promise<RecordingState | null> {
  const rec = session.recording;
  if (!rec) return null;
  if (rec.autoStopTimer) {
    clearTimeout(rec.autoStopTimer);
    rec.autoStopTimer = undefined;
  }
  if (!rec.active) return rec;
  rec.active = false;
  rec.stoppedAt = new Date().toISOString();
  try {
    const video = rec.page?.video();
    await rec.context?.close();
    if (video) {
      const p = await video.path();
      rec.videoPath = p;
      const stat = await fs.stat(p);
      rec.sizeBytes = stat.size;
    }
  } catch {
    // ignore flush errors
  }
  rec.context = undefined;
  rec.page = undefined;
  return rec;
}

export async function handleBrowserWorkerTool(
  toolName: string,
  args: Record<string, unknown>,
  ownerUid: string | null,
  options?: { skipRemoteRedirect?: boolean; ownerEmail?: string | null },
): Promise<{ ok: boolean; data: Record<string, unknown>; summary: string }> {
  // Enforce URL safety whenever a URL argument is provided
  if (typeof args['url'] === 'string' && args['url'].trim()) {
    const check = validateSafeTargetUrl(args['url']);
    if (!check.ok) {
      return {
        ok: false,
        data: { live: false, error: check.error, code: 'UNSAFE_TARGET_URL' },
        summary: `Blocked ${toolName}: ${check.error}`,
      };
    }
    args = { ...args, url: check.url };
  }

  // Enforce hard limits
  const enforcedLimits: Record<string, number> = {};
  if (toolName === 'capture_screenshot_sequence' || args['max_screenshots'] !== undefined || args['count'] !== undefined) {
    const cappedCount = clampScreenshotCount(args['max_screenshots'] ?? args['count']);
    args = { ...args, max_screenshots: cappedCount, count: cappedCount };
    enforcedLimits['max_screenshots'] = cappedCount;
  }
  if (toolName === 'start_browser_recording' || args['duration_seconds'] !== undefined) {
    const cappedDuration = clampRecordingSeconds(args['duration_seconds']);
    args = { ...args, duration_seconds: cappedDuration };
    enforcedLimits['duration_seconds'] = cappedDuration;
  }

  // 1. Optional external remote Chromium worker override
  const cfg = getBrowserWorkerConfig();
  if (cfg.configured && cfg.url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const resp = await fetch(`${cfg.url}/v1/execute`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.token}`,
          'User-Agent': 'Cortex-MCP-Gateway',
        },
        body: JSON.stringify({
          tool: toolName,
          args,
          owner_uid: ownerUid,
          limits: { max_screenshots: MAX_SCREENSHOT_COUNT, max_recording_seconds: MAX_RECORDING_SECONDS },
        }),
      });
      const text = await resp.text();
      const payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      if (!resp.ok) {
        return {
          ok: false,
          data: { live: true, engine: 'remote_chromium_worker', status: resp.status, error: (payload['error'] as string) || `Worker HTTP ${resp.status}` },
          summary: `${toolName} failed on remote worker (HTTP ${resp.status})`,
        };
      }
      return {
        ok: true,
        data: { live: true, engine: 'remote_chromium_worker', enforced_limits: enforcedLimits, ...payload },
        summary: `${toolName} completed via remote Chromium worker`,
      };
    } catch (err) {
      return {
        ok: false,
        data: { live: false, engine: 'remote_chromium_worker', error: err instanceof Error ? err.message : 'Worker unreachable' },
        summary: `${toolName}: remote Chromium worker unreachable`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // 2. User's connected InstaBox VM Chromium (priority when personal/allowlisted VM key is configured)
  if (isVmBrowserAvailable(ownerUid, options?.ownerEmail)) {
    return runVmChromiumTool(toolName, args, ownerUid, options?.ownerEmail);
  }

  // 3. Built-in REAL Playwright + Chromium engine (runs locally when no VM is connected)
  const browser = await getChromiumBrowser();
  if (!browser) {
    // 3. Running on Vercel Hobby (no Chromium binary): auto-redirect to AI Studio's live Chromium endpoint
    if (!options?.skipRemoteRedirect) {
      const targetEndpoint = `${DEFAULT_AI_STUDIO_BROWSER_URL}/api/browser/execute`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        const resp = await fetch(targetEndpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-cortex-browser-hop': '1',
            'User-Agent': 'Cortex-Vercel-Browser-Relay/1.0',
          },
          body: JSON.stringify({
            tool: toolName,
            args,
            owner_uid: ownerUid,
          }),
        });
        const text = await resp.text();
        let payload: { ok?: boolean; data?: Record<string, unknown>; summary?: string; error?: string } = {};
        try {
          payload = text ? (JSON.parse(text) as typeof payload) : {};
        } catch {
          payload = { error: `AI Studio browser endpoint returned HTTP ${resp.status}` };
        }
        if (!resp.ok || payload.data === undefined) {
          return {
            ok: false,
            data: {
              live: false,
              engine: 'aistudio_browser_relay',
              relay_url: targetEndpoint,
              status: resp.status,
              error: payload.error || `AI Studio browser relay returned HTTP ${resp.status}`,
            },
            summary: `${toolName}: AI Studio Chromium relay returned HTTP ${resp.status}`,
          };
        }
        return {
          ok: Boolean(payload.ok),
          data: {
            ...payload.data,
            relayed_via: targetEndpoint,
          },
          summary: payload.summary || `${toolName} completed via AI Studio Chromium`,
        };
      } catch (err) {
        return {
          ok: false,
          data: {
            live: false,
            engine: 'aistudio_browser_relay',
            relay_url: targetEndpoint,
            error: err instanceof Error ? err.message : 'AI Studio Chromium relay unreachable',
          },
          summary: `${toolName}: AI Studio Chromium relay unreachable`,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    return {
      ok: false,
      data: {
        live: false,
        available: false,
        engine: 'chromium_unavailable',
        tool: toolName,
        error: 'Real Chromium binary is not available in this runtime. Run on Google AI Studio or set BROWSER_WORKER_URL to a Playwright worker.',
      },
      summary: `${toolName}: real Chromium binary unavailable in this runtime`,
    };
  }

  const chromiumVersion = browser.version();
  const reqId = typeof args['session_id'] === 'string' && args['session_id'].trim() ? args['session_id'].trim() : '';

  if (toolName === 'browser_close') {
    const closed = reqId ? await closeSession(reqId) : false;
    return {
      ok: true,
      data: { live: true, engine: 'real_chromium', chromium_version: chromiumVersion, session_id: reqId, closed },
      summary: `Closed real Chromium session ${reqId || '(none)'}`,
    };
  }

  const session = await getOrCreateSession(browser, args, ownerUid);
  const urlArg = typeof args['url'] === 'string' && args['url'].trim() ? args['url'].trim() : '';

  try {
    if (urlArg && toolName !== 'browser_reload') {
      await navigateRealPage(session, urlArg);
    }

    // A. Lifecycle
    if (toolName === 'browser_launch') {
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          chromium_version: chromiumVersion,
          session_id: session.id,
          url: session.page.url(),
          title: await session.page.title(),
          viewport: session.viewport,
          expires_at: new Date(session.expiresAtMs).toISOString(),
        },
        summary: `Launched real Chromium ${chromiumVersion} session ${session.id}`,
      };
    }

    if (toolName === 'browser_navigate' || toolName === 'browser_reload') {
      if (toolName === 'browser_reload') {
        const resp = await session.page.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 });
        return {
          ok: true,
          data: {
            live: true,
            engine: 'real_chromium',
            session_id: session.id,
            url: session.page.url(),
            title: await session.page.title(),
            status: resp?.status() ?? 0,
            history: session.history,
          },
          summary: `Reloaded ${session.page.url()} in real Chromium`,
        };
      }
      if (!urlArg && session.page.url() === 'about:blank') {
        return { ok: false, data: { live: false, error: 'Provide a valid "url" to navigate.' }, summary: 'browser_navigate: missing url' };
      }
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          chromium_version: chromiumVersion,
          session_id: session.id,
          url: session.page.url(),
          title: await session.page.title(),
          history: session.history,
        },
        summary: `Navigated to ${session.page.url()} in real Chromium`,
      };
    }

    if (toolName === 'browser_set_viewport') {
      const width = typeof args['width'] === 'number' ? Math.max(200, Math.min(3840, Math.round(args['width']))) : session.viewport.width;
      const height = typeof args['height'] === 'number' ? Math.max(200, Math.min(2160, Math.round(args['height']))) : session.viewport.height;
      await session.page.setViewportSize({ width, height });
      session.viewport = { width, height };
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, viewport: session.viewport },
        summary: `Set Chromium viewport to ${width}x${height}`,
      };
    }

    // B. Real PNG Screenshot Engine
    if (
      toolName === 'capture_full_page' ||
      toolName === 'capture_viewport' ||
      toolName === 'capture_element' ||
      toolName === 'capture_screenshot_sequence' ||
      toolName === 'playwright_capture_screenshot'
    ) {
      if (toolName === 'capture_element') {
        const selector = typeof args['selector'] === 'string' && args['selector'].trim() ? args['selector'].trim() : 'body';
        const buf = await session.page.locator(selector).first().screenshot({ type: 'png', timeout: 10_000 });
        session.lastScreenshotBytes = buf.length;
        return {
          ok: true,
          data: {
            live: true,
            engine: 'real_chromium',
            chromium_version: chromiumVersion,
            session_id: session.id,
            selector,
            format: 'image/png',
            bytes: buf.length,
            data_url: `data:image/png;base64,${buf.toString('base64')}`,
          },
          summary: `Captured real PNG element "${selector}" (${buf.length} bytes)`,
        };
      }

      if (toolName === 'capture_screenshot_sequence') {
        const count = clampScreenshotCount(args['max_screenshots'] ?? args['count']);
        const shots: Array<{ index: number; bytes: number; scroll_y: number; data_url: string }> = [];
        for (let i = 0; i < count; i++) {
          const scrollY = await session.page.evaluate((step) => {
            const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            const y = Math.min(max, step * window.innerHeight);
            window.scrollTo(0, y);
            return y;
          }, i);
          await session.page.waitForTimeout(250);
          const buf = await session.page.screenshot({ type: 'png', fullPage: false });
          shots.push({
            index: i + 1,
            bytes: buf.length,
            scroll_y: scrollY,
            data_url: `data:image/png;base64,${buf.toString('base64')}`,
          });
        }
        return {
          ok: true,
          data: {
            live: true,
            engine: 'real_chromium',
            chromium_version: chromiumVersion,
            session_id: session.id,
            count: shots.length,
            enforced_max_screenshots: MAX_SCREENSHOT_COUNT,
            screenshots: shots,
          },
          summary: `Captured ${shots.length} real Chromium PNG screenshot(s)`,
        };
      }

      const fullPage = toolName === 'capture_full_page';
      const buf = await session.page.screenshot({ type: 'png', fullPage });
      session.lastScreenshotBytes = buf.length;
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          chromium_version: chromiumVersion,
          session_id: session.id,
          url: session.page.url(),
          full_page: fullPage,
          viewport: session.viewport,
          format: 'image/png',
          bytes: buf.length,
          data_url: `data:image/png;base64,${buf.toString('base64')}`,
        },
        summary: `Captured real Chromium ${fullPage ? 'full-page' : 'viewport'} PNG (${buf.length} bytes)`,
      };
    }

    // C. Real WebM Video Recording Engine (hard max 300s)
    if (toolName === 'start_browser_recording') {
      const durationSeconds = clampRecordingSeconds(args['duration_seconds']);
      if (session.recording?.active) await finalizeRecording(session);
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cortex-rec-'));
      const recCtx = await browser.newContext({
        viewport: session.viewport,
        recordVideo: { dir, size: session.viewport },
      });
      const recPage = await recCtx.newPage();
      const target = urlArg || (session.page.url() !== 'about:blank' ? session.page.url() : '');
      if (target) {
        try {
          await recPage.goto(target, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        } catch {
          // continue recording even if load timed out
        }
      }
      const recId = `rec_${crypto.randomBytes(5).toString('hex')}`;
      const rec: RecordingState = {
        id: recId,
        dir,
        videoPath: null,
        startedAt: new Date().toISOString(),
        durationSeconds,
        active: true,
        context: recCtx,
        page: recPage,
      };
      rec.autoStopTimer = setTimeout(() => {
        void finalizeRecording(session);
      }, durationSeconds * 1000);
      session.recording = rec;
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          format: 'video/webm',
          session_id: session.id,
          recording_id: recId,
          duration_seconds: durationSeconds,
          max_recording_seconds: MAX_RECORDING_SECONDS,
          status: 'recording',
        },
        summary: `Started real Chromium WebM recording ${recId} (max ${durationSeconds}s)`,
      };
    }

    if (toolName === 'stop_browser_recording') {
      const rec = await finalizeRecording(session);
      if (!rec) {
        return { ok: false, data: { live: false, error: 'No recording on this session.' }, summary: 'No active recording' };
      }
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          format: 'video/webm',
          session_id: session.id,
          recording_id: rec.id,
          started_at: rec.startedAt,
          stopped_at: rec.stoppedAt,
          size_bytes: rec.sizeBytes ?? 0,
          status: 'stopped',
        },
        summary: `Stopped real Chromium WebM recording ${rec.id} (${rec.sizeBytes ?? 0} bytes)`,
      };
    }

    if (toolName === 'get_recording_artifact') {
      if (session.recording?.active) await finalizeRecording(session);
      const rec = session.recording;
      if (!rec || !rec.videoPath) {
        return { ok: false, data: { live: false, error: 'No finalized video artifact found on this session.' }, summary: 'No recording artifact' };
      }
      const buf = await fs.readFile(rec.videoPath);
      const includeBase64 = buf.length <= 5 * 1024 * 1024;
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          format: 'video/webm',
          session_id: session.id,
          recording_id: rec.id,
          size_bytes: buf.length,
          ...(includeBase64 ? { data_url: `data:video/webm;base64,${buf.toString('base64')}` } : { note: 'Video exceeds 5MB inline limit.' }),
        },
        summary: `Returned real WebM recording ${rec.id} (${buf.length} bytes)`,
      };
    }

    // D. Real Rendered-Page Inspection
    if (toolName === 'inspect_rendered_dom' || toolName === 'playwright_navigate_and_inspect') {
      const snapshot = await session.page.evaluate(() => ({
        title: document.title,
        url: location.href,
        element_count: document.querySelectorAll('*').length,
        headings: Array.from(document.querySelectorAll('h1,h2,h3,h4')).slice(0, 25).map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || '').trim().slice(0, 100),
        })),
        links_count: document.querySelectorAll('a[href]').length,
        images_count: document.querySelectorAll('img').length,
        forms_count: document.querySelectorAll('form').length,
        buttons_count: document.querySelectorAll('button').length,
        inputs_count: document.querySelectorAll('input,textarea,select').length,
        text_preview: (document.body?.innerText || '').trim().slice(0, 2000),
        html_bytes: document.documentElement.outerHTML.length,
      }));
      let shotB64 = '';
      if (toolName === 'playwright_navigate_and_inspect' && args['capture_screenshot'] !== false) {
        try {
          const buf = await session.page.screenshot({ type: 'png', fullPage: false });
          shotB64 = buf.toString('base64');
        } catch {
          // ignore screenshot error
        }
      }
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          chromium_version: chromiumVersion,
          session_id: session.id,
          ...snapshot,
          ...(shotB64
            ? {
                mimeType: 'image/png',
                base64: shotB64,
                screenshot_data_url: `data:image/png;base64,${shotB64}`,
              }
            : {}),
        },
        summary: `Inspected rendered DOM of ${snapshot.url} (${snapshot.element_count} elements)`,
      };
    }

    if (toolName === 'inspect_computed_styles') {
      const selector = typeof args['selector'] === 'string' && args['selector'].trim() ? args['selector'].trim() : 'body';
      const styles = await session.page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = window.getComputedStyle(el);
        return {
          tag: el.tagName.toLowerCase(),
          display: cs.display,
          position: cs.position,
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontFamily: cs.fontFamily,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          lineHeight: cs.lineHeight,
          padding: cs.padding,
          margin: cs.margin,
          width: cs.width,
          height: cs.height,
        };
      }, selector);
      return {
        ok: Boolean(styles),
        data: styles
          ? { live: true, engine: 'real_chromium', session_id: session.id, selector, styles }
          : { live: true, engine: 'real_chromium', error: `Selector "${selector}" not found.` },
        summary: styles ? `Computed styles for "${selector}"` : `Selector "${selector}" not found`,
      };
    }

    if (toolName === 'execute_page_script') {
      const script = typeof args['script'] === 'string' ? args['script'] : '';
      if (!script.trim()) {
        return { ok: false, data: { live: false, error: 'Provide a "script" string to evaluate.' }, summary: 'Missing script' };
      }
      const result = await session.page.evaluate((code) => {
        // eslint-disable-next-line no-new-func
        return new Function(`return (${code})`)();
      }, script);
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, result: result ?? null },
        summary: 'Executed script in real Chromium page context',
      };
    }

    if (toolName === 'inspect_loaded_assets') {
      const assets = await session.page.evaluate(() => {
        const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
        const imgs = Array.from(document.querySelectorAll('img')).map((img) => ({
          src: img.currentSrc || img.src,
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          hasAlt: img.hasAttribute('alt'),
        }));
        return {
          resource_count: resources.length,
          scripts: resources.filter((r) => r.initiatorType === 'script').map((r) => r.name).slice(0, 30),
          stylesheets: resources.filter((r) => r.initiatorType === 'link' || r.initiatorType === 'css').map((r) => r.name).slice(0, 20),
          fonts: resources.filter((r) => r.name.match(/\.(woff2?|ttf|otf)/i)).map((r) => r.name).slice(0, 15),
          images: imgs.slice(0, 40),
          broken_images: imgs.filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src),
        };
      });
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, ...assets },
        summary: `Inspected ${assets.resource_count} loaded assets (${assets.broken_images.length} broken images)`,
      };
    }

    if (toolName === 'inspect_page_accessibility') {
      const a11y = await session.page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('img'));
        const missingAlt = imgs.filter((i) => !i.hasAttribute('alt')).length;
        const buttonsNoName = Array.from(document.querySelectorAll('button')).filter(
          (b) => !(b.textContent || '').trim() && !b.getAttribute('aria-label'),
        ).length;
        return {
          html_lang: document.documentElement.getAttribute('lang'),
          title: document.title || null,
          h1_count: document.querySelectorAll('h1').length,
          landmarks: {
            header: document.querySelectorAll('header').length,
            nav: document.querySelectorAll('nav').length,
            main: document.querySelectorAll('main').length,
            footer: document.querySelectorAll('footer').length,
          },
          images_total: imgs.length,
          images_missing_alt: missingAlt,
          buttons_missing_name: buttonsNoName,
          aria_elements: document.querySelectorAll('[aria-label],[role]').length,
        };
      });
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, ...a11y },
        summary: `Accessibility check: ${a11y.images_missing_alt} imgs missing alt, ${a11y.buttons_missing_name} unlabeled buttons`,
      };
    }

    // E. Network & Console
    if (toolName === 'capture_network_requests') {
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, count: session.networkLog.length, requests: session.networkLog.slice(-100) },
        summary: `Captured ${session.networkLog.length} real network request(s)`,
      };
    }
    if (toolName === 'inspect_failed_requests') {
      const failed = session.networkLog.filter((n) => !n.ok);
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, count: failed.length, failed_requests: failed },
        summary: `Found ${failed.length} failed network request(s)`,
      };
    }
    if (toolName === 'capture_console_events') {
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          session_id: session.id,
          count: session.consoleLog.length,
          error_count: session.consoleLog.filter((c) => c.type === 'error' || c.type === 'pageerror').length,
          events: session.consoleLog.slice(-100),
        },
        summary: `Captured ${session.consoleLog.length} real console event(s)`,
      };
    }
    if (toolName === 'inspect_api_responses') {
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, count: session.apiResponses.length, responses: session.apiResponses },
        summary: `Captured ${session.apiResponses.length} JSON API response(s)`,
      };
    }

    // F. Quality & Reporting
    if (toolName === 'inspect_page_performance') {
      const perf = await session.page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        return nav
          ? {
              ttfb_ms: Math.round(nav.responseStart - nav.requestStart),
              dom_content_loaded_ms: Math.round(nav.domContentLoadedEventEnd - nav.startTime),
              load_event_ms: Math.round(nav.loadEventEnd - nav.startTime),
              transfer_size_bytes: nav.transferSize,
              encoded_body_bytes: nav.encodedBodySize,
              resource_count: performance.getEntriesByType('resource').length,
            }
          : null;
      });
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, url: session.page.url(), metrics: perf },
        summary: `Performance metrics collected for ${session.page.url()}`,
      };
    }

    if (toolName === 'test_responsive_layout') {
      const presets = [
        { name: 'mobile', width: 375, height: 812 },
        { name: 'tablet', width: 768, height: 1024 },
        { name: 'desktop', width: 1280, height: 720 },
      ];
      const results: Array<{ name: string; width: number; height: number; horizontal_overflow: boolean; scroll_width: number }> = [];
      for (const vp of presets) {
        await session.page.setViewportSize({ width: vp.width, height: vp.height });
        await session.page.waitForTimeout(150);
        const scrollWidth = await session.page.evaluate(() => document.documentElement.scrollWidth);
        results.push({ ...vp, horizontal_overflow: scrollWidth > vp.width + 1, scroll_width: scrollWidth });
      }
      await session.page.setViewportSize(session.viewport);
      return {
        ok: true,
        data: { live: true, engine: 'real_chromium', session_id: session.id, viewports: results },
        summary: `Tested responsive layout across ${results.length} viewports`,
      };
    }

    if (toolName === 'compare_visual_snapshots') {
      const buf = await session.page.screenshot({ type: 'png', fullPage: false });
      const prev = session.lastScreenshotBytes;
      session.lastScreenshotBytes = buf.length;
      return {
        ok: true,
        data: {
          live: true,
          engine: 'real_chromium',
          session_id: session.id,
          current_bytes: buf.length,
          previous_bytes: prev,
          byte_delta: prev !== null ? buf.length - prev : 0,
        },
        summary: `Compared visual snapshot (${buf.length} bytes)`,
      };
    }

    // generate_inspection_report
    const summary = await session.page.evaluate(() => ({
      title: document.title,
      url: location.href,
      element_count: document.querySelectorAll('*').length,
      broken_images: Array.from(document.querySelectorAll('img')).filter((i) => !i.complete || i.naturalWidth === 0).length,
      horizontal_overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
    const consoleErrors = session.consoleLog.filter((c) => c.type === 'error' || c.type === 'pageerror');
    const failedReqs = session.networkLog.filter((n) => !n.ok);
    return {
      ok: true,
      data: {
        live: true,
        engine: 'real_chromium',
        chromium_version: chromiumVersion,
        session_id: session.id,
        viewport: session.viewport,
        page: summary,
        console_error_count: consoleErrors.length,
        console_errors: consoleErrors.slice(-20),
        network_total: session.networkLog.length,
        network_failed_count: failedReqs.length,
        failed_requests: failedReqs.slice(-20),
        api_responses_count: session.apiResponses.length,
      },
      summary: `Full Chromium report for ${summary.url}: ${consoleErrors.length} console err(s), ${failedReqs.length} failed req(s)`,
    };
  } catch (err) {
    return {
      ok: false,
      data: {
        live: false,
        engine: 'real_chromium',
        session_id: session.id,
        error: err instanceof Error ? err.message : 'Chromium execution failed',
      },
      summary: `${toolName} failed: ${err instanceof Error ? err.message : 'error'}`,
    };
  }
}
