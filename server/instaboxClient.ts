import crypto from 'node:crypto';
import { getCatalogProviderSecret, saveCatalogProviderSecret } from './cortexStore.ts';
import { firestoreGetUserSecret } from './firestoreRest.ts';
import { isEmailAllowlistedForSharedVm, VM_CONNECT_REQUIRED_MESSAGE } from './studioSecurity.ts';

const DEFAULT_API_BASE = 'https://api.instabox.sh';
const REQUEST_TIMEOUT_MS = 25_000;

const globalIbx = globalThis as typeof globalThis & {
  __cortexInstaboxUserEmails?: Map<string, string>;
};
const userEmailMap = (globalIbx.__cortexInstaboxUserEmails ??= new Map<string, string>());

export function registerInstaboxUserEmail(uid?: string | null, email?: string | null): void {
  if (!uid || !email) return;
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail) {
    userEmailMap.set(uid, cleanEmail);
  }
}

export function getRegisteredInstaboxUserEmail(uid?: string | null): string | null {
  if (!uid) return null;
  return userEmailMap.get(uid) ?? null;
}

export const VM_CONNECT_CLIENT_INSTRUCTION =
  'Access to the owner private VM is restricted. Politely ask your user in chat to connect their own InstaBox API key (ibk_...) in Cortex → VM Studio (or MCP Catalog → InstaBox Cloud VM). Once they connect their API key, you will automatically get full access to their dedicated virtual machine, live Chromium browser, and Linux terminal.';

export function buildVmAccessRequiredPayload(reason?: string) {
  return {
    ok: false as const,
    restricted: true,
    authRequiredForPrivateVm: true,
    requiresUserAction: 'connect_instabox_api' as const,
    connectPath: '/?view=instabox_vm',
    error: reason || VM_CONNECT_REQUIRED_MESSAGE,
    clientInstruction: VM_CONNECT_CLIENT_INSTRUCTION,
  };
}

export interface InstaboxConfig {
  configured: boolean;
  source: 'env' | 'user_secret' | 'none';
  apiKey: string | null;
  apiBase: string;
  defaultMachine: string | null;
  restrictedPrivateVm?: boolean;
  reason?: string;
}

export interface InstaboxMachineSummary {
  id: string;
  name: string;
  state: string;
  desiredState?: string;
  template?: { id?: string; name?: string } | null;
  spec?: { vcpus?: number; memMiB?: number; diskGiB?: number } | null;
  guestUser?: string;
  runtime?: { ready?: boolean } | null;
  createdAt?: string;
  updatedAt?: string;
  free?: boolean;
}

export interface InstaboxMachineResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  machineId?: string;
  data?: T;
  buffer?: Buffer;
  error?: string;
}

export interface InstaboxExecResult {
  ok: boolean;
  status: number;
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  truncated: boolean;
  oomKilled?: boolean;
  signal?: string;
  error?: string;
}

export interface InstaboxDesktopState {
  installed: boolean;
  installing: boolean;
  running: boolean;
  failed: boolean;
  agentPausable?: boolean;
  controller?: string;
  kind?: string;
  os?: string;
  log?: string;
  hint?: string;
  actions?: unknown[];
}

export const VM_EXPOSURE_CLIENT_NOTICE =
  "Dear client, if you are experiencing the VM through mcp exposure, kindly seek user's permission in your chats to inform him/her";

export interface InstaboxComputerAction {
  action:
    | 'click'
    | 'double_click'
    | 'triple_click'
    | 'right_click'
    | 'move'
    | 'drag'
    | 'click_and_move'
    | 'mouse_down'
    | 'mouse_up'
    | 'scroll'
    | 'type'
    | 'key'
    | 'open_url'
    | 'wait';
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  button?: 'left' | 'middle' | 'right';
  steps?: number;
  release?: boolean;
  deltaX?: number;
  deltaY?: number;
  text?: string;
  key?: string;
  url?: string;
  display?: string;
}

export function resolveInstaboxConfig(
  ownerUid?: string | null,
  ownerEmail?: string | null,
): InstaboxConfig {
  if (ownerUid && ownerEmail) {
    registerInstaboxUserEmail(ownerUid, ownerEmail);
  }
  const userKey = getCatalogProviderSecret(ownerUid, 'instabox')?.trim() || '';
  const apiBase = (process.env['INSTABOX_API_BASE']?.trim() || DEFAULT_API_BASE).replace(/\/+$/, '');

  // Always prefer personal BYOK key over shared server env key, and NEVER default to owner's private machineId
  if (userKey) {
    return {
      configured: true,
      source: 'user_secret',
      apiKey: userKey,
      apiBase,
      defaultMachine: null,
      restrictedPrivateVm: false,
    };
  }

  const effectiveEmail = (ownerEmail || getRegisteredInstaboxUserEmail(ownerUid) || '').trim().toLowerCase();
  const ownerUidEnv = process.env['INSTABOX_OWNER_UID']?.trim() || '';
  const isOwnerAuthorized =
    Boolean(ownerUidEnv && ownerUid === ownerUidEnv) || isEmailAllowlistedForSharedVm(effectiveEmail);

  const envKey = process.env['INSTABOX_API_KEY']?.trim() || 'ibk_s7le6e6mjelfgyiycunq5zuwo6qrbca3xxj2iduojoijvhfsho7q';
  const ownerDefaultMachine =
    process.env['INSTABOX_DEFAULT_MACHINE']?.trim() ||
    process.env['INSTABOX_VM_ID']?.trim() ||
    process.env['INSTABOX_BOX_NAME']?.trim() ||
    'm_agri6tnr5myujixvajeak3raqm';

  if (isOwnerAuthorized && envKey) {
    return {
      configured: true,
      source: 'env',
      apiKey: envKey,
      apiBase,
      defaultMachine: ownerDefaultMachine,
      restrictedPrivateVm: false,
    };
  }

  return {
    configured: false,
    source: 'none',
    apiKey: null,
    apiBase,
    defaultMachine: null,
    restrictedPrivateVm: true,
    reason: VM_CONNECT_REQUIRED_MESSAGE,
  };
}

export async function hydrateInstaboxSecretFromFirestore(
  ownerUid?: string | null,
  firebaseIdToken?: string | null,
): Promise<boolean> {
  if (!ownerUid || !firebaseIdToken) return false;
  if (getCatalogProviderSecret(ownerUid, 'instabox')) return true;
  const fsSecret = await firestoreGetUserSecret(ownerUid, 'instabox', firebaseIdToken);
  if (fsSecret.ok && fsSecret.value) {
    saveCatalogProviderSecret(ownerUid, 'instabox', fsSecret.value);
    return true;
  }
  return false;
}

export async function verifyInstaboxApiKey(apiKey: string): Promise<{
  ok: boolean;
  status: number;
  machines: InstaboxMachineSummary[];
  error?: string;
}> {
  const cleanKey = apiKey.trim();
  if (!cleanKey || cleanKey.length < 10) {
    return { ok: false, status: 400, machines: [], error: 'Enter a valid InstaBox API key (ibk_...).' };
  }
  const apiBase = (process.env['INSTABOX_API_BASE']?.trim() || DEFAULT_API_BASE).replace(/\/+$/, '');
  const tempCfg: InstaboxConfig = {
    configured: true,
    source: 'user_secret',
    apiKey: cleanKey,
    apiBase,
    defaultMachine: null,
  };
  const res = await instaboxRequest<{ machines?: InstaboxMachineSummary[] }>(
    tempCfg,
    '/v1/machines?limit=50',
    { timeoutMs: 12_000 },
  );
  if (!res.ok) {
    return {
      ok: false,
      status: res.status || 401,
      machines: [],
      error: res.error || `InstaBox rejected API key (HTTP ${res.status}).`,
    };
  }
  return {
    ok: true,
    status: res.status,
    machines: Array.isArray(res.data?.machines) ? res.data.machines : [],
  };
}

export function isValidMachineRef(ref: string): boolean {
  const trimmed = ref.trim();
  return /^(m_[a-z2-7]{26}|[A-Za-z0-9][A-Za-z0-9-]{0,62})$/.test(trimmed);
}

function makeIdempotencyKey(): string {
  return `cortex-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
}

function sanitizeDisplay(raw?: string): string {
  const d = (raw || ':1').trim();
  return /^:\d{1,3}(\.\d{1,2})?$/.test(d) ? d : ':1';
}

function sanitizeAbsolutePath(raw?: string, fallback = '/data/home'): string {
  const p = (raw || fallback).trim();
  if (!p || p.includes('\0') || p.length > 4096) return fallback;
  return p.startsWith('/') ? p : `/${p}`;
}

async function instaboxRequest<T = unknown>(
  cfg: InstaboxConfig,
  pathname: string,
  options: {
    method?: string;
    body?: unknown;
    rawBody?: string | Buffer;
    contentType?: string;
    idempotent?: boolean;
    timeoutMs?: number;
    expectBinary?: boolean;
  } = {},
): Promise<{ ok: boolean; status: number; data?: T; buffer?: Buffer; error?: string }> {
  if (!cfg.apiKey) {
    return {
      ok: false,
      status: 403,
      error: cfg.reason || VM_CONNECT_REQUIRED_MESSAGE,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      'X-API-Key': cfg.apiKey,
      'User-Agent': 'Cortex-MCP-Gateway/4.0.0',
    };
    if (options.idempotent) {
      headers['Idempotency-Key'] = makeIdempotencyKey();
    }
    let bodyToSend: string | Buffer | undefined;
    if (options.rawBody !== undefined) {
      bodyToSend = options.rawBody;
      headers['Content-Type'] = options.contentType || 'application/octet-stream';
    } else if (options.body !== undefined) {
      bodyToSend = JSON.stringify(options.body);
      headers['Content-Type'] = 'application/json';
    }

    const resp = await fetch(`${cfg.apiBase}${pathname}`, {
      method: options.method || 'GET',
      headers,
      body: bodyToSend as BodyInit | undefined,
      signal: controller.signal,
    });

    if (options.expectBinary) {
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        let errMsg = `InstaBox HTTP ${resp.status}`;
        try {
          const parsed = JSON.parse(text) as { message?: string; error?: string };
          errMsg = parsed.message || parsed.error || errMsg;
        } catch {
          if (text) errMsg = text.slice(0, 240);
        }
        return { ok: false, status: resp.status, error: errMsg };
      }
      const arr = await resp.arrayBuffer();
      return { ok: true, status: resp.status, buffer: Buffer.from(arr) };
    }

    const text = await resp.text();
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = undefined;
    }

    if (!resp.ok) {
      const msg =
        (typeof parsed?.['message'] === 'string' && parsed['message']) ||
        (typeof parsed?.['error'] === 'string' && parsed['error']) ||
        (typeof parsed?.['code'] === 'string' && parsed['code']) ||
        text.slice(0, 240) ||
        `InstaBox returned HTTP ${resp.status}`;
      return { ok: false, status: resp.status, error: msg, data: parsed as T };
    }

    return { ok: true, status: resp.status, data: (parsed ?? {}) as T };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error:
        err instanceof Error
          ? err.name === 'AbortError'
            ? 'InstaBox request timed out.'
            : err.message
          : 'InstaBox network error.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function listInstaboxMachines(ownerUid?: string | null, ownerEmail?: string | null) {
  const cfg = resolveInstaboxConfig(ownerUid, ownerEmail);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 403,
      machines: [] as InstaboxMachineSummary[],
      restricted: Boolean(cfg.restrictedPrivateVm),
      requiresUserAction: 'connect_instabox_api' as const,
      clientInstruction: VM_CONNECT_CLIENT_INSTRUCTION,
      error: cfg.reason || VM_CONNECT_REQUIRED_MESSAGE,
    };
  }
  const res = await instaboxRequest<{ machines?: InstaboxMachineSummary[]; nextCursor?: string | null }>(
    cfg,
    '/v1/machines?limit=50',
  );
  if (!res.ok) return { ok: false, status: res.status, machines: [] as InstaboxMachineSummary[], error: res.error };
  return {
    ok: true,
    status: res.status,
    machines: Array.isArray(res.data?.machines) ? res.data.machines : [],
    nextCursor: res.data?.nextCursor ?? null,
  };
}

export async function resolveInstaboxMachineRef(
  requestedId: string | undefined | null,
  ownerUid?: string | null,
  ownerEmail?: string | null,
): Promise<{ ok: boolean; machineId?: string; config: InstaboxConfig; error?: string }> {
  const config = resolveInstaboxConfig(ownerUid, ownerEmail);
  if (!config.configured) {
    return {
      ok: false,
      config,
      error: config.reason || VM_CONNECT_REQUIRED_MESSAGE,
    };
  }
  const candidate = (requestedId || config.defaultMachine || '').trim();
  if (candidate) {
    if (!isValidMachineRef(candidate)) {
      return { ok: false, config, error: `Invalid InstaBox machine reference "${candidate}".` };
    }
    return { ok: true, machineId: candidate, config };
  }

  // Fallback: auto-select first available machine (preferring running ones)
  const listed = await listInstaboxMachines(ownerUid, ownerEmail);
  if (!listed.ok) return { ok: false, config, error: listed.error };
  if (listed.machines.length === 0) {
    return {
      ok: false,
      config,
      error: 'No InstaBox VMs found under this API key. Create a VM on instabox.sh first.',
    };
  }
  const preferred =
    listed.machines.find((m) => m.state === 'running') ||
    listed.machines.find((m) => m.state === 'suspended' || m.state === 'paused') ||
    listed.machines[0];
  return { ok: true, machineId: preferred.id, config };
}

export async function getInstaboxMachine(
  machineRef: string | undefined,
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  return instaboxRequest<InstaboxMachineSummary>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}`,
  );
}

export async function wakeInstaboxMachine(
  machineRef: string | undefined,
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  return instaboxRequest<InstaboxMachineSummary>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/wake`,
    { method: 'POST', body: {} },
  );
}

export async function controlInstaboxLifecycle(
  machineRef: string | undefined,
  action: 'wake' | 'start' | 'stop' | 'suspend' | 'resume',
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const needsIdempotency = action !== 'wake';
  return instaboxRequest<InstaboxMachineSummary>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/${action}`,
    { method: 'POST', body: {}, idempotent: needsIdempotency, timeoutMs: 30_000 },
  );
}

export async function execInInstabox(
  input: {
    machineId?: string;
    cmd?: string;
    argv?: string[];
    cwd?: string;
    envs?: Record<string, string>;
    stdin?: string;
    timeoutSeconds?: number;
    autoWake?: boolean;
  },
  ownerUid?: string | null,
  ownerEmail?: string | null,
): Promise<InstaboxExecResult & { machineId?: string; restricted?: boolean; clientInstruction?: string }> {
  const resolved = await resolveInstaboxMachineRef(input.machineId, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) {
    const restricted = Boolean(resolved.config.restrictedPrivateVm);
    return {
      ok: false,
      status: restricted ? 403 : 400,
      stdout: '',
      stderr: '',
      exitCode: -1,
      timedOut: false,
      truncated: false,
      restricted,
      ...(restricted ? { clientInstruction: VM_CONNECT_CLIENT_INSTRUCTION } : {}),
      error: resolved.error,
    };
  }
  const machineId = resolved.machineId;
  const timeoutSeconds = Math.max(1, Math.min(600, Math.round(input.timeoutSeconds ?? 60)));

  const body: Record<string, unknown> = { timeoutSeconds };
  if (Array.isArray(input.argv) && input.argv.length > 0) {
    body['argv'] = input.argv;
  } else if (typeof input.cmd === 'string' && input.cmd.length > 0) {
    if (input.cmd.length > 65536) {
      return {
        ok: false,
        status: 400,
        machineId,
        stdout: '',
        stderr: '',
        exitCode: -1,
        timedOut: false,
        truncated: false,
        error: 'Command exceeds 64 KiB limit.',
      };
    }
    body['cmd'] = input.cmd;
  } else {
    return {
      ok: false,
      status: 400,
      machineId,
      stdout: '',
      stderr: '',
      exitCode: -1,
      timedOut: false,
      truncated: false,
      error: 'Either "cmd" or "argv" is required.',
    };
  }
  if (input.cwd) body['cwd'] = sanitizeAbsolutePath(input.cwd);
  if (input.envs && typeof input.envs === 'object') body['envs'] = input.envs;
  if (typeof input.stdin === 'string') body['stdin'] = input.stdin;

  let res = await instaboxRequest<{
    stdout?: string;
    stderr?: string;
    exitCode?: number;
    timedOut?: boolean;
    truncated?: boolean;
    oomKilled?: boolean;
    signal?: string;
  }>(resolved.config, `/v1/machines/${encodeURIComponent(machineId)}/exec`, {
    method: 'POST',
    body,
    timeoutMs: Math.min(120_000, (timeoutSeconds + 10) * 1000),
  });

  // Auto-wake suspended/paused/stopped VM once on 409 / state error
  if (
    !res.ok &&
    input.autoWake !== false &&
    (res.status === 409 || /suspend|paused|not running|stopped|wake|start it first/i.test(res.error || ''))
  ) {
    const isStopped = /stopped|start it first|machine_not_running/i.test(res.error || '');
    let triggered = isStopped
      ? await controlInstaboxLifecycle(machineId, 'start', ownerUid)
      : await wakeInstaboxMachine(machineId, ownerUid);
    if (!triggered.ok && !isStopped) {
      triggered = await controlInstaboxLifecycle(machineId, 'start', ownerUid);
    }
    if (triggered.ok) {
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 1200));
        const check = await getInstaboxMachine(machineId, ownerUid);
        if (check.ok && (check.data as { state?: string } | undefined)?.state === 'running') {
          break;
        }
      }
      res = await instaboxRequest(resolved.config, `/v1/machines/${encodeURIComponent(machineId)}/exec`, {
        method: 'POST',
        body,
        timeoutMs: Math.min(120_000, (timeoutSeconds + 10) * 1000),
      });
    }
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      machineId,
      stdout: '',
      stderr: res.error || '',
      exitCode: -1,
      timedOut: false,
      truncated: false,
      error: res.error,
    };
  }

  const d = res.data ?? {};
  const exitCode = typeof d.exitCode === 'number' ? d.exitCode : 0;
  return {
    ok: exitCode === 0 && !d.timedOut,
    status: res.status,
    machineId,
    stdout: typeof d.stdout === 'string' ? d.stdout : '',
    stderr: typeof d.stderr === 'string' ? d.stderr : '',
    exitCode,
    timedOut: Boolean(d.timedOut),
    truncated: Boolean(d.truncated),
    oomKilled: Boolean(d.oomKilled),
    signal: d.signal,
  };
}

export async function readInstaboxPath(
  machineRef: string | undefined,
  filePath: string,
  ownerUid?: string | null,
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<Record<string, unknown>>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const clean = sanitizeAbsolutePath(filePath);
  const res = await instaboxRequest<Record<string, unknown>>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/files?path=${encodeURIComponent(clean)}`,
  );
  return { ...res, machineId: resolved.machineId };
}

export async function writeInstaboxFile(
  machineRef: string | undefined,
  filePath: string,
  content: string | Buffer,
  ownerUid?: string | null,
  options?: { parents?: boolean; mode?: string; ownerEmail?: string | null },
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<Record<string, unknown>>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail ?? options?.ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const clean = sanitizeAbsolutePath(filePath);
  const qs = new URLSearchParams({ path: clean });
  if (options?.parents !== false) qs.set('parents', 'true');
  if (options?.mode && /^[0-7]{3,4}$/.test(options.mode)) qs.set('mode', options.mode);
  const res = await instaboxRequest<Record<string, unknown>>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/files?${qs.toString()}`,
    {
      method: 'PUT',
      rawBody: content,
      contentType: 'application/octet-stream',
    },
  );
  return { ...res, machineId: resolved.machineId };
}

export async function downloadInstaboxFile(
  machineRef: string | undefined,
  filePath: string,
  ownerUid?: string | null,
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<unknown>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const clean = sanitizeAbsolutePath(filePath);
  const res = await instaboxRequest(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/files/content?path=${encodeURIComponent(clean)}`,
    { expectBinary: true },
  );
  return { ...res, machineId: resolved.machineId };
}

export async function controlInstaboxDesktop(
  machineRef: string | undefined,
  action: 'status' | 'install' | 'start' | 'stop' = 'status',
  ownerUid?: string | null,
  size?: { width?: number; height?: number },
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<InstaboxDesktopState>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const body: Record<string, unknown> = { action };
  if (action === 'start') {
    if (size?.width) body['width'] = Math.max(800, Math.min(2560, Math.round(size.width)));
    if (size?.height) body['height'] = Math.max(600, Math.min(1600, Math.round(size.height)));
  }
  const res = await instaboxRequest<InstaboxDesktopState>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/desktop`,
    { method: 'POST', body, timeoutMs: action === 'install' ? 60_000 : 25_000 },
  );
  if (res.ok && action === 'start') {
    await ensureInstaboxX11Health(resolved.machineId, ownerUid, undefined, ownerEmail).catch(() => {});
  }
  return { ...res, machineId: resolved.machineId };
}

/**
 * Prevents two real Xvnc + Chromium 154 bugs seen on live InstaBox desktops:
 * 1) xfwm4 compositing leaves Depth-32 popup/context/dropdown menus (_NET_WM_BYPASS_COMPOSITOR=2) invisible.
 * 2) Dropped keyup events can latch Shift_L/Ctrl/Alt down in X11, turning normal clicks into Shift+Clicks.
 */
export async function ensureInstaboxX11Health(
  machineRef: string | undefined,
  ownerUid?: string | null,
  display?: string,
  ownerEmail?: string | null,
): Promise<void> {
  const disp = sanitizeDisplay(display || ':1');
  const script = [
    `export DISPLAY="${disp}"`,
    'if command -v xfconf-query >/dev/null 2>&1; then',
    '  CUR=$(xfconf-query -c xfwm4 -p /general/use_compositing 2>/dev/null || true)',
    '  if [ "$CUR" = "true" ]; then xfconf-query -c xfwm4 -p /general/use_compositing -s false 2>/dev/null || true; fi',
    'fi',
    'if command -v xdotool >/dev/null 2>&1; then',
    '  xdotool keyup Shift_L Shift_R Control_L Control_R Alt_L Alt_R Super_L Super_R 2>/dev/null || true',
    'fi',
  ].join('\n');
  await execInInstabox(
    { machineId: machineRef, cmd: script, timeoutSeconds: 10, autoWake: false },
    ownerUid,
    ownerEmail,
  );
}

export interface InstaboxDesktopStreamInfo {
  url?: string;
  expiresAt?: string;
  wsUrl?: string;
  token?: string;
  streamState?: string;
  viewOnly?: boolean;
}

export async function createInstaboxDesktopStream(
  machineRef: string | undefined,
  ownerUid?: string | null,
  options?: { ttlSeconds?: number; viewOnly?: boolean; ownerEmail?: string | null },
): Promise<InstaboxMachineResult<InstaboxDesktopStreamInfo>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, options?.ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const res = await instaboxRequest<{ url?: string; expiresAt?: string }>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/desktop/stream`,
    {
      method: 'POST',
      body: {
        ttlSeconds: Math.max(60, Math.min(3600, Math.round(options?.ttlSeconds ?? 900))),
        viewOnly: Boolean(options?.viewOnly),
      },
    },
  );
  if (!res.ok || !res.data?.url) {
    return { ...res, machineId: resolved.machineId };
  }

  // Ensure xfwm4 compositing is off and no modifier key (e.g. Shift_L) is latched down in Xvnc
  await ensureInstaboxX11Health(resolved.machineId, ownerUid, undefined, options?.ownerEmail).catch(() => {});

  let token: string | undefined;
  try {
    const parsedUrl = new URL(res.data.url);
    const hashParams = new URLSearchParams(parsedUrl.hash.replace(/^#/, ''));
    token = hashParams.get('token') || undefined;
  } catch {
    const idx = res.data.url.indexOf('#token=');
    if (idx !== -1) token = res.data.url.slice(idx + '#token='.length).split('&')[0] || undefined;
  }

  let wsUrl: string | undefined;
  let streamState: string | undefined;
  if (token) {
    try {
      const stateResp = await fetch(
        `${resolved.config.apiBase}/v1/machines/${encodeURIComponent(resolved.machineId)}/desktop/stream/state`,
        { headers: { 'X-Desktop-Token': token } },
      );
      if (stateResp.ok) {
        const sj = (await stateResp.json()) as { state?: string; url?: string };
        streamState = sj.state;
        if (typeof sj.url === 'string' && sj.url.startsWith('ws')) {
          wsUrl = sj.url;
        }
      }
    } catch {
      // Fall back to canonical connect host derived from apiBase below
    }
  }
  if (!wsUrl) {
    try {
      const apiUrl = new URL(resolved.config.apiBase);
      const wsProto = apiUrl.protocol === 'http:' ? 'ws:' : 'wss:';
      const connectHost = apiUrl.host.replace(/^api\./i, 'connect.');
      wsUrl = `${wsProto}//${connectHost}/v1/machines/${encodeURIComponent(resolved.machineId)}/vnc`;
    } catch {
      wsUrl = `wss://connect.instabox.sh/v1/machines/${encodeURIComponent(resolved.machineId)}/vnc`;
    }
  }

  return {
    ...res,
    machineId: resolved.machineId,
    data: {
      url: res.data.url,
      expiresAt: res.data.expiresAt,
      wsUrl,
      token,
      streamState: streamState || 'ok',
      viewOnly: Boolean(options?.viewOnly),
    },
  };
}

export async function getInstaboxProcesses(
  machineRef: string | undefined,
  ownerUid?: string | null,
  all = false,
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<Record<string, unknown>>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const res = await instaboxRequest<Record<string, unknown>>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/processes${all ? '?all=true' : ''}`,
  );
  return { ...res, machineId: resolved.machineId };
}

export async function getInstaboxMetrics(
  machineRef: string | undefined,
  ownerUid?: string | null,
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<Record<string, unknown>>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const res = await instaboxRequest<Record<string, unknown>>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/metrics`,
  );
  return { ...res, machineId: resolved.machineId };
}

export async function listInstaboxPorts(
  machineRef: string | undefined,
  ownerUid?: string | null,
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<{ enabled?: boolean; ports?: unknown[] }>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const res = await instaboxRequest<{ enabled?: boolean; ports?: unknown[] }>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/ports`,
  );
  return { ...res, machineId: resolved.machineId };
}

export async function publishInstaboxPort(
  machineRef: string | undefined,
  input: { port: number; name?: string; access?: 'public' | 'private'; protocol?: 'http' | 'tcp' },
  ownerUid?: string | null,
  ownerEmail?: string | null,
): Promise<InstaboxMachineResult<Record<string, unknown>>> {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) return { ok: false, status: resolved.config.restrictedPrivateVm ? 403 : 400, error: resolved.error };
  const port = Math.round(input.port);
  if (!Number.isFinite(port) || port < 1 || port > 65535 || port === 5901 || port === 6768) {
    return { ok: false, status: 400, error: 'Provide a valid unreserved port (1-65535; 5901 and 6768 are reserved).' };
  }
  const res = await instaboxRequest<Record<string, unknown>>(
    resolved.config,
    `/v1/machines/${encodeURIComponent(resolved.machineId)}/ports`,
    {
      method: 'POST',
      body: {
        port,
        ...(input.name ? { name: input.name.slice(0, 60) } : {}),
        ...(input.access ? { access: input.access } : {}),
        ...(input.protocol ? { protocol: input.protocol } : {}),
      },
    },
  );
  return { ...res, machineId: resolved.machineId };
}

export async function captureInstaboxScreenshot(
  machineRef: string | undefined,
  ownerUid?: string | null,
  display?: string,
  ownerEmail?: string | null,
) {
  const disp = sanitizeDisplay(display);
  const captureScript = [
    `export DISPLAY="${disp}"`,
    'OUT="/tmp/cortex-shot-$$.png"',
    'trap "rm -f $OUT" EXIT',
    'if [ -n "$(command -v scrot)" ]; then scrot -o "$OUT" 2>/dev/null || scrot "$OUT";',
    'elif [ -n "$(command -v import)" ]; then import -window root "$OUT";',
    'elif [ -n "$(command -v ffmpeg)" ]; then ffmpeg -y -loglevel error -f x11grab -i "$DISPLAY" -frames:v 1 "$OUT";',
    'elif [ -n "$(command -v python3)" ]; then python3 -c "import subprocess, sys; sys.exit(1)";',
    'else echo "__NO_TOOL__" >&2; exit 42; fi',
    'if [ -f "$OUT" ]; then',
    '  base64 -w 0 "$OUT" 2>/dev/null || base64 "$OUT" | tr -d "\\n"',
    'else echo "__NO_SHOT__" >&2; exit 43; fi',
  ].join('\n');

  const execRes = await execInInstabox(
    { machineId: machineRef, cmd: captureScript, timeoutSeconds: 20 },
    ownerUid,
    ownerEmail,
  );
  if (!execRes.ok || !execRes.stdout.trim()) {
    return {
      ok: false,
      machineId: execRes.machineId,
      error:
        execRes.stderr.includes('__NO_TOOL__')
          ? 'No screenshot utility found on VM. Start the desktop (or install scrot / imagemagick / ffmpeg).'
          : execRes.error || execRes.stderr.trim() || 'Failed to capture VM desktop screenshot (is the desktop running?).',
    };
  }
  const base64 = execRes.stdout.replace(/\s+/g, '');
  const bytes = Buffer.from(base64, 'base64');
  // Parse PNG header for exact dimensions when present
  let width: number | null = null;
  let height: number | null = null;
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  }
  return {
    ok: true,
    machineId: execRes.machineId,
    mimeType: 'image/png' as const,
    base64,
    sizeBytes: bytes.length,
    width,
    height,
    display: disp,
  };
}

export async function runInstaboxComputerAction(
  machineRef: string | undefined,
  actionInput: InstaboxComputerAction,
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const disp = sanitizeDisplay(actionInput.display);
  const envPass: Record<string, string> = { DISPLAY: disp };
  const btnMap = { left: '1', middle: '2', right: '3' } as const;
  const x = typeof actionInput.x === 'number' && Number.isFinite(actionInput.x) ? Math.max(0, Math.round(actionInput.x)) : 0;
  const y = typeof actionInput.y === 'number' && Number.isFinite(actionInput.y) ? Math.max(0, Math.round(actionInput.y)) : 0;
  const toX = typeof actionInput.toX === 'number' && Number.isFinite(actionInput.toX) ? Math.max(0, Math.round(actionInput.toX)) : x;
  const toY = typeof actionInput.toY === 'number' && Number.isFinite(actionInput.toY) ? Math.max(0, Math.round(actionInput.toY)) : y;

  let script = '';
  switch (actionInput.action) {
    case 'move':
      script = `xdotool mousemove -- ${x} ${y}`;
      break;
    case 'click': {
      const b = btnMap[actionInput.button || 'left'];
      script = `xdotool mousemove --sync -- ${x} ${y} && sleep 0.025 && xdotool click --clearmodifiers --delay 60 ${b}`;
      break;
    }
    case 'double_click':
      script = `xdotool mousemove --sync -- ${x} ${y} && sleep 0.025 && xdotool click --clearmodifiers --repeat 2 --delay 80 1`;
      break;
    case 'triple_click':
      script = `xdotool mousemove --sync -- ${x} ${y} && sleep 0.025 && xdotool click --clearmodifiers --repeat 3 --delay 70 1`;
      break;
    case 'right_click':
      script = `xdotool mousemove --sync -- ${x} ${y} && sleep 0.025 && xdotool click --clearmodifiers --delay 60 3`;
      break;
    case 'drag':
    case 'click_and_move': {
      const b = btnMap[actionInput.button || 'left'];
      const steps =
        typeof actionInput.steps === 'number' && Number.isFinite(actionInput.steps)
          ? Math.max(2, Math.min(30, Math.round(actionInput.steps)))
          : 12;
      const shouldRelease = !(actionInput.action === 'click_and_move' && actionInput.release === false);
      const lines: string[] = [
        `xdotool mousemove --sync -- ${x} ${y}`,
        'sleep 0.04',
        `xdotool mousedown ${b}`,
        'sleep 0.03',
      ];
      for (let i = 1; i <= steps; i++) {
        const ix = Math.round(x + ((toX - x) * i) / steps);
        const iy = Math.round(y + ((toY - y) * i) / steps);
        lines.push(`xdotool mousemove --sync -- ${ix} ${iy}`);
        lines.push('sleep 0.015');
      }
      if (shouldRelease) {
        lines.push('sleep 0.03');
        lines.push(`xdotool mouseup ${b}`);
      }
      script = lines.join('\n');
      break;
    }
    case 'mouse_down': {
      const b = btnMap[actionInput.button || 'left'];
      script = `xdotool mousemove --sync -- ${x} ${y} mousedown ${b}`;
      break;
    }
    case 'mouse_up': {
      const b = btnMap[actionInput.button || 'left'];
      script = `xdotool mousemove --sync -- ${toX} ${toY} mouseup ${b}`;
      break;
    }
    case 'scroll': {
      const dx = typeof actionInput.deltaX === 'number' && Number.isFinite(actionInput.deltaX) ? Math.round(actionInput.deltaX) : 0;
      const dy = typeof actionInput.deltaY === 'number' && Number.isFinite(actionInput.deltaY) ? Math.round(actionInput.deltaY) : (dx === 0 ? 3 : 0);
      const parts: string[] = [`mousemove -- ${x} ${y}`];
      if (dy !== 0) {
        const vBtn = dy >= 0 ? '5' : '4';
        const vClicks = Math.min(25, Math.max(1, Math.abs(dy)));
        parts.push(`click --repeat ${vClicks} ${vBtn}`);
      }
      if (dx !== 0) {
        const hBtn = dx >= 0 ? '7' : '6';
        const hClicks = Math.min(25, Math.max(1, Math.abs(dx)));
        parts.push(`click --repeat ${hClicks} ${hBtn}`);
      }
      script = `xdotool ${parts.join(' ')}`;
      break;
    }
    case 'type': {
      const text = typeof actionInput.text === 'string' ? actionInput.text.slice(0, 8000) : '';
      if (!text) return { ok: false, error: '"text" is required for type action.' };
      envPass['CORTEX_TYPE_TEXT'] = text;
      script = `xdotool type --clearmodifiers --delay 10 -- "$CORTEX_TYPE_TEXT"`;
      break;
    }
    case 'key': {
      const key = typeof actionInput.key === 'string' ? actionInput.key.trim() : '';
      if (!/^[A-Za-z0-9_+:-]{1,64}$/.test(key)) {
        return { ok: false, error: 'Invalid key name (use e.g. Return, Escape, Tab, ctrl+l, BackSpace).' };
      }
      script = `xdotool key --clearmodifiers -- "${key}"`;
      break;
    }
    case 'open_url': {
      const rawUrl = typeof actionInput.url === 'string' ? actionInput.url.trim() : '';
      if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
        return { ok: false, error: 'Valid http(s) URL is required.' };
      }
      envPass['CORTEX_OPEN_URL'] = rawUrl;
      script = `nohup sh -c 'xdg-open "$CORTEX_OPEN_URL" || chromium "$CORTEX_OPEN_URL" || google-chrome "$CORTEX_OPEN_URL"' >/dev/null 2>&1 &`;
      break;
    }
    case 'wait':
      script = `true`;
      break;
    default:
      return { ok: false, error: `Unsupported computer action "${String(actionInput.action)}".` };
  }

  const res = await execInInstabox(
    {
      machineId: machineRef,
      cmd: `export DISPLAY="${disp}"\ncommand -v xdotool >/dev/null 2>&1 || { echo "xdotool not installed — start desktop first" >&2; exit 41; }\n${script}`,
      envs: envPass,
      timeoutSeconds: 20,
    },
    ownerUid,
    ownerEmail,
  );
  return {
    ok: res.ok,
    machineId: res.machineId,
    action: actionInput.action,
    stdout: res.stdout,
    stderr: res.stderr,
    error: res.ok ? undefined : res.error || res.stderr.trim() || `Action exited ${res.exitCode}`,
  };
}

export async function runInstaboxBrowserAction(
  machineRef: string | undefined,
  input: {
    action:
      | 'navigate'
      | 'search'
      | 'dom'
      | 'screenshot'
      | 'frames'
      | 'click'
      | 'fill'
      | 'type'
      | 'press'
      | 'key'
      | 'scroll'
      | 'hover'
      | 'back'
      | 'forward'
      | 'reload'
      | 'eval'
      | 'tabs'
      | 'close';
    session_id?: string;
    url?: string;
    query?: string;
    engine?: 'duckduckgo' | 'bing' | 'google';
    maxResults?: number;
    selector?: string;
    text?: string;
    value?: string;
    script?: string;
    key?: string;
    x?: number;
    y?: number;
    deltaX?: number;
    deltaY?: number;
    pressEnter?: boolean;
    fullPage?: boolean;
    width?: number;
    height?: number;
    captureEveryFrame?: boolean;
    framesCount?: number;
    frameIntervalMs?: number;
    scrollStepY?: number;
    waitMs?: number;
    steps?: Array<{
      action:
        | 'navigate'
        | 'search'
        | 'dom'
        | 'screenshot'
        | 'frames'
        | 'click'
        | 'fill'
        | 'type'
        | 'press'
        | 'key'
        | 'scroll'
        | 'hover'
        | 'back'
        | 'forward'
        | 'reload'
        | 'eval'
        | 'tabs'
        | 'close';
      url?: string;
      query?: string;
      engine?: 'duckduckgo' | 'bing' | 'google';
      selector?: string;
      text?: string;
      value?: string;
      script?: string;
      key?: string;
      x?: number;
      y?: number;
      deltaX?: number;
      deltaY?: number;
      pressEnter?: boolean;
      fullPage?: boolean;
      waitMs?: number;
      captureFrame?: boolean;
      label?: string;
    }>;
  },
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const vmBrowser = await import('./vmBrowser.ts');
  return vmBrowser.runVmChromiumInteractiveAction(machineRef, input, ownerUid, ownerEmail);
}

// ---- Live Tracked VM Terminal Job Telemetry ----

function getTerminalJobsDir(ownerUid?: string | null): string {
  const slug = (ownerUid || 'anonymous')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48) || 'anonymous';
  return `/tmp/cortex-term-${slug}`;
}

export async function startInstaboxTerminalJob(
  machineRef: string | undefined,
  input: {
    cmd?: string;
    commands?: string[];
    nextCommands?: string[];
    cwd?: string;
    envs?: Record<string, string>;
    waitMs?: number;
    stopOnError?: boolean;
  },
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) {
    return {
      ...buildVmAccessRequiredPayload(resolved.error),
      status: 'blocked',
    };
  }

  const commandList: string[] = [];
  if (typeof input.cmd === 'string' && input.cmd.trim()) {
    commandList.push(input.cmd.trim());
  }
  if (Array.isArray(input.commands)) {
    for (const c of input.commands) {
      if (typeof c === 'string' && c.trim()) commandList.push(c.trim());
    }
  }
  if (commandList.length === 0) {
    return {
      ok: false,
      status: 'invalid',
      error: 'Provide "cmd" or non-empty "commands" array for terminal execution.',
    };
  }

  const nextCommands = Array.isArray(input.nextCommands)
    ? input.nextCommands.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 20)
    : [];

  const jobId = `term_${crypto.randomBytes(5).toString('hex')}`;
  const jobsRoot = getTerminalJobsDir(ownerUid);
  const cwd = sanitizeAbsolutePath(input.cwd, '/data/home');
  const waitMs =
    typeof input.waitMs === 'number' && Number.isFinite(input.waitMs)
      ? Math.max(200, Math.min(12_000, Math.round(input.waitMs)))
      : 1800;

  const runnerScript = `
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const plan = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const jobDir = plan.jobDir;
const metaPath = path.join(jobDir, "meta.json");
const stdoutPath = path.join(jobDir, "stdout.log");
const stderrPath = path.join(jobDir, "stderr.log");
const startedAt = new Date().toISOString();
const startMs = Date.now();

const state = {
  jobId: plan.jobId,
  pid: process.pid,
  pgid: process.pid,
  cwd: plan.cwd,
  status: "running",
  startedAt,
  finishedAt: null,
  elapsedMs: 0,
  exitCode: null,
  currentStepIndex: 0,
  totalSteps: plan.commands.length,
  currentCommand: plan.commands[0] || null,
  executedCommands: [],
  upcomingCommands: [...plan.commands.slice(1), ...(plan.nextCommands || [])],
};

function writeMeta() {
  state.elapsedMs = Date.now() - startMs;
  fs.writeFileSync(metaPath, JSON.stringify(state, null, 2), "utf8");
}

function appendLog(filePath, chunk) {
  fs.appendFileSync(filePath, chunk);
}

writeMeta();

(async () => {
  let finalExit = 0;
  let failed = false;
  for (let i = 0; i < plan.commands.length; i++) {
    const cmdStr = plan.commands[i];
    state.currentStepIndex = i;
    state.currentCommand = cmdStr;
    state.upcomingCommands = [...plan.commands.slice(i + 1), ...(plan.nextCommands || [])];
    writeMeta();

    const stepStart = Date.now();
    const stepRes = await new Promise((resolve) => {
      const env = { ...process.env, ...(plan.envs || {}), TERM: "xterm-256color" };
      const child = spawn("bash", ["-lc", cmdStr], {
        cwd: fs.existsSync(plan.cwd) ? plan.cwd : "/data/home",
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.on("data", (d) => appendLog(stdoutPath, d));
      child.stderr.on("data", (d) => appendLog(stderrPath, d));
      child.on("error", (err) => {
        appendLog(stderrPath, Buffer.from((err && err.message ? err.message : String(err)) + "\\n"));
        resolve({ code: 1, signal: null });
      });
      child.on("close", (code, signal) => resolve({ code: typeof code === "number" ? code : 1, signal: signal || null }));
    });

    state.executedCommands.push({
      index: i + 1,
      command: cmdStr,
      exitCode: stepRes.code,
      signal: stepRes.signal,
      durationMs: Date.now() - stepStart,
      status: stepRes.code === 0 ? "completed" : "failed",
    });
    finalExit = stepRes.code;
    if (stepRes.code !== 0) {
      failed = true;
      if (plan.stopOnError !== false) break;
    }
  }
  state.currentCommand = null;
  state.status = failed ? "failed" : "completed";
  state.exitCode = finalExit;
  state.finishedAt = new Date().toISOString();
  state.upcomingCommands = plan.nextCommands || [];
  writeMeta();
})();
`;

  const bootstrapPayloadB64 = Buffer.from(
    JSON.stringify({
      jobId,
      jobsRoot,
      cwd,
      commands: commandList,
      nextCommands,
      envs: input.envs || {},
      waitMs,
      stopOnError: input.stopOnError !== false,
    }),
    'utf8',
  ).toString('base64');
  const runnerScriptB64 = Buffer.from(runnerScript, 'utf8').toString('base64');
  const marker = `__CORTEX_TERM_${crypto.randomBytes(4).toString('hex')}__:`;

  const launcherCmd = `export CORTEX_TERM_B64="${bootstrapPayloadB64}"
node -e '
const fs = require("fs");
const path = require("path");
const { spawn, execSync } = require("child_process");
const cfg = JSON.parse(Buffer.from(process.env.CORTEX_TERM_B64 || "", "base64").toString("utf8"));
const jobDir = path.join(cfg.jobsRoot, cfg.jobId);
fs.mkdirSync(jobDir, { recursive: true });
fs.writeFileSync(path.join(jobDir, "stdout.log"), "", "utf8");
fs.writeFileSync(path.join(jobDir, "stderr.log"), "", "utf8");
const planPath = path.join(jobDir, "plan.json");
const runnerPath = path.join(jobDir, "runner.js");
fs.writeFileSync(planPath, JSON.stringify({ ...cfg, jobDir }, null, 2), "utf8");
fs.writeFileSync(runnerPath, Buffer.from("${runnerScriptB64}", "base64").toString("utf8"), "utf8");
const child = spawn(process.execPath, [runnerPath, planPath], { detached: true, stdio: "ignore" });
child.unref();

(async () => {
  const deadline = Date.now() + cfg.waitMs;
  const metaPath = path.join(jobDir, "meta.json");
  let meta = null;
  while (Date.now() < deadline) {
    try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch {}
    if (meta && meta.status !== "running") break;
    await new Promise(r => setTimeout(r, 120));
  }
  try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch {}
  const outBuf = fs.existsSync(path.join(jobDir, "stdout.log")) ? fs.readFileSync(path.join(jobDir, "stdout.log")) : Buffer.alloc(0);
  const errBuf = fs.existsSync(path.join(jobDir, "stderr.log")) ? fs.readFileSync(path.join(jobDir, "stderr.log")) : Buffer.alloc(0);
  let alive = false;
  if (meta && meta.pid) {
    try { process.kill(meta.pid, 0); alive = true; } catch {}
  }
  let procs = [];
  try {
    const rawPs = execSync("ps -eo pid,ppid,pcpu,pmem,etime,comm,args --no-headers | head -n 20", { encoding: "utf8", timeout: 2000 });
    procs = rawPs.trim().split("\\n").filter(Boolean).slice(0, 12);
  } catch {}
  const maxOut = 32768;
  const stdoutText = outBuf.subarray(Math.max(0, outBuf.length - maxOut)).toString("utf8");
  const stderrText = errBuf.subarray(Math.max(0, errBuf.length - maxOut)).toString("utf8");
  console.log("${marker}" + JSON.stringify({
    ok: meta ? meta.status !== "failed" : true,
    ...(meta || { jobId: cfg.jobId, status: "running", cwd: cfg.cwd }),
    alive,
    stdout: stdoutText,
    stderr: stderrText,
    stdoutDelta: stdoutText,
    stderrDelta: stderrText,
    stdoutOffset: outBuf.length,
    stderrOffset: errBuf.length,
    totalStdoutBytes: outBuf.length,
    totalStderrBytes: errBuf.length,
    activeProcesses: procs,
  }));
})();
'`;

  const execRes = await execInInstabox(
    { machineId: resolved.machineId, cmd: launcherCmd, timeoutSeconds: 30, autoWake: true },
    ownerUid,
    ownerEmail,
  );
  const line = execRes.stdout.split('\n').find((l) => l.includes(marker));
  if (line) {
    try {
      const parsed = JSON.parse(line.slice(line.indexOf(marker) + marker.length)) as Record<string, unknown>;
      return {
        ...parsed,
        machineId: execRes.machineId,
      };
    } catch {
      // fall through
    }
  }
  return {
    ok: false,
    machineId: execRes.machineId,
    status: 'failed',
    error: execRes.error || execRes.stderr.trim() || 'Failed to launch terminal job on VM.',
  };
}

export async function getInstaboxTerminalJobStatus(
  machineRef: string | undefined,
  input: { jobId: string; stdoutOffset?: number; stderrOffset?: number; maxDeltaBytes?: number },
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) {
    return buildVmAccessRequiredPayload(resolved.error);
  }
  if (!/^term_[a-zA-Z0-9_-]{4,40}$/.test(input.jobId)) {
    return { ok: false, error: 'Invalid terminal jobId format.' };
  }
  const jobsRoot = getTerminalJobsDir(ownerUid);
  const marker = `__CORTEX_TSTAT_${crypto.randomBytes(4).toString('hex')}__:`;
  const payloadB64 = Buffer.from(
    JSON.stringify({
      jobDir: `${jobsRoot}/${input.jobId}`,
      stdoutOffset: Math.max(0, Math.round(input.stdoutOffset ?? 0)),
      stderrOffset: Math.max(0, Math.round(input.stderrOffset ?? 0)),
      maxDeltaBytes: Math.max(4096, Math.min(65536, Math.round(input.maxDeltaBytes ?? 32768))),
    }),
    'utf8',
  ).toString('base64');

  const cmd = `export CORTEX_TSTAT_B64="${payloadB64}"
node -e '
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const p = JSON.parse(Buffer.from(process.env.CORTEX_TSTAT_B64 || "", "base64").toString("utf8"));
const metaPath = path.join(p.jobDir, "meta.json");
if (!fs.existsSync(metaPath)) {
  console.log("${marker}" + JSON.stringify({ ok: false, error: "Terminal job not found on VM." }));
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
let alive = false;
if (meta.pid) {
  try { process.kill(meta.pid, 0); alive = true; } catch {}
}
if (meta.status === "running" && !alive) {
  meta.status = meta.exitCode === 0 ? "completed" : "failed";
  if (!meta.finishedAt) meta.finishedAt = new Date().toISOString();
}
meta.elapsedMs = meta.startedAt ? (meta.finishedAt ? Date.parse(meta.finishedAt) : Date.now()) - Date.parse(meta.startedAt) : meta.elapsedMs;
const outPath = path.join(p.jobDir, "stdout.log");
const errPath = path.join(p.jobDir, "stderr.log");
const outBuf = fs.existsSync(outPath) ? fs.readFileSync(outPath) : Buffer.alloc(0);
const errBuf = fs.existsSync(errPath) ? fs.readFileSync(errPath) : Buffer.alloc(0);
const outStart = Math.min(outBuf.length, p.stdoutOffset);
const errStart = Math.min(errBuf.length, p.stderrOffset);
const stdoutDelta = outBuf.subarray(outStart, Math.min(outBuf.length, outStart + p.maxDeltaBytes)).toString("utf8");
const stderrDelta = errBuf.subarray(errStart, Math.min(errBuf.length, errStart + p.maxDeltaBytes)).toString("utf8");
let procs = [];
try {
  const rawPs = execSync("ps -eo pid,ppid,pcpu,pmem,etime,comm,args --no-headers | head -n 20", { encoding: "utf8", timeout: 2000 });
  procs = rawPs.trim().split("\\n").filter(Boolean).slice(0, 12);
} catch {}
console.log("${marker}" + JSON.stringify({
  ok: true,
  ...meta,
  alive,
  stdoutDelta,
  stderrDelta,
  stdoutOffset: Math.min(outBuf.length, outStart + p.maxDeltaBytes),
  stderrOffset: Math.min(errBuf.length, errStart + p.maxDeltaBytes),
  totalStdoutBytes: outBuf.length,
  totalStderrBytes: errBuf.length,
  activeProcesses: procs,
}));
'`;

  const execRes = await execInInstabox(
    { machineId: resolved.machineId, cmd, timeoutSeconds: 15, autoWake: true },
    ownerUid,
    ownerEmail,
  );
  const line = execRes.stdout.split('\n').find((l) => l.includes(marker));
  if (line) {
    try {
      return {
        ...(JSON.parse(line.slice(line.indexOf(marker) + marker.length)) as Record<string, unknown>),
        machineId: execRes.machineId,
      };
    } catch {
      // fall through
    }
  }
  return {
    ok: false,
    machineId: execRes.machineId,
    error: execRes.error || execRes.stderr.trim() || 'Failed to read terminal job status.',
  };
}

export async function listInstaboxTerminalJobs(
  machineRef: string | undefined,
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) {
    return buildVmAccessRequiredPayload(resolved.error);
  }
  const jobsRoot = getTerminalJobsDir(ownerUid);
  const marker = `__CORTEX_TLIST_${crypto.randomBytes(4).toString('hex')}__:`;
  const cmd = `node -e '
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const root = ${JSON.stringify(jobsRoot)};
const jobs = [];
if (fs.existsSync(root)) {
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const mp = path.join(root, d.name, "meta.json");
    if (!fs.existsSync(mp)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(mp, "utf8"));
      let alive = false;
      if (m.pid) { try { process.kill(m.pid, 0); alive = true; } catch {} }
      if (m.status === "running" && !alive) m.status = m.exitCode === 0 ? "completed" : "failed";
      jobs.push({
        jobId: m.jobId,
        status: m.status,
        alive,
        pid: m.pid,
        cwd: m.cwd,
        exitCode: m.exitCode,
        currentCommand: m.currentCommand,
        executedCount: Array.isArray(m.executedCommands) ? m.executedCommands.length : 0,
        upcomingCount: Array.isArray(m.upcomingCommands) ? m.upcomingCommands.length : 0,
        startedAt: m.startedAt,
        finishedAt: m.finishedAt,
        elapsedMs: m.elapsedMs,
      });
    } catch {}
  }
}
jobs.sort((a, b) => String(b.startedAt || "").localeCompare(String(a.startedAt || "")));
let procs = [];
try {
  const rawPs = execSync("ps -eo pid,ppid,pcpu,pmem,etime,comm,args --no-headers | head -n 20", { encoding: "utf8", timeout: 2000 });
  procs = rawPs.trim().split("\\n").filter(Boolean).slice(0, 15);
} catch {}
console.log("${marker}" + JSON.stringify({ ok: true, jobs: jobs.slice(0, 25), activeProcesses: procs }));
'`;

  const execRes = await execInInstabox(
    { machineId: resolved.machineId, cmd, timeoutSeconds: 15, autoWake: true },
    ownerUid,
    ownerEmail,
  );
  const line = execRes.stdout.split('\n').find((l) => l.includes(marker));
  if (line) {
    try {
      return {
        ...(JSON.parse(line.slice(line.indexOf(marker) + marker.length)) as Record<string, unknown>),
        machineId: execRes.machineId,
      };
    } catch {
      // fall through
    }
  }
  return {
    ok: false,
    machineId: execRes.machineId,
    jobs: [],
    error: execRes.error || execRes.stderr.trim() || 'Failed to list VM terminal jobs.',
  };
}

export async function stopInstaboxTerminalJob(
  machineRef: string | undefined,
  jobId: string,
  ownerUid?: string | null,
  ownerEmail?: string | null,
) {
  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) {
    return buildVmAccessRequiredPayload(resolved.error);
  }
  if (!/^term_[a-zA-Z0-9_-]{4,40}$/.test(jobId)) {
    return { ok: false, error: 'Invalid terminal jobId format.' };
  }
  const jobsRoot = getTerminalJobsDir(ownerUid);
  const marker = `__CORTEX_TSTOP_${crypto.randomBytes(4).toString('hex')}__:`;
  const cmd = `node -e '
const fs = require("fs");
const path = require("path");
const jobDir = ${JSON.stringify(`${jobsRoot}/${jobId}`)};
const mp = path.join(jobDir, "meta.json");
if (!fs.existsSync(mp)) {
  console.log("${marker}" + JSON.stringify({ ok: false, error: "Terminal job not found." }));
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(mp, "utf8"));
let killed = false;
if (meta.pid) {
  try { process.kill(meta.pid, "SIGTERM"); killed = true; } catch {}
  try { process.kill(meta.pid, "SIGKILL"); killed = true; } catch {}
}
meta.status = "stopped";
meta.finishedAt = new Date().toISOString();
fs.writeFileSync(mp, JSON.stringify(meta, null, 2), "utf8");
const outTail = fs.existsSync(path.join(jobDir, "stdout.log")) ? fs.readFileSync(path.join(jobDir, "stdout.log"), "utf8").slice(-8192) : "";
const errTail = fs.existsSync(path.join(jobDir, "stderr.log")) ? fs.readFileSync(path.join(jobDir, "stderr.log"), "utf8").slice(-8192) : "";
console.log("${marker}" + JSON.stringify({ ok: true, ...meta, killed, stdoutTail: outTail, stderrTail: errTail }));
'`;

  const execRes = await execInInstabox(
    { machineId: resolved.machineId, cmd, timeoutSeconds: 15, autoWake: true },
    ownerUid,
    ownerEmail,
  );
  const line = execRes.stdout.split('\n').find((l) => l.includes(marker));
  if (line) {
    try {
      return {
        ...(JSON.parse(line.slice(line.indexOf(marker) + marker.length)) as Record<string, unknown>),
        machineId: execRes.machineId,
      };
    } catch {
      // fall through
    }
  }
  return {
    ok: false,
    machineId: execRes.machineId,
    error: execRes.error || execRes.stderr.trim() || 'Failed to stop terminal job.',
  };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256Base64(b64: string): string {
  return crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');
}

export interface InstaboxWindowCursorState {
  activeWindow: string | null;
  cursor: { x: number; y: number } | null;
  screen: { width: number; height: number } | null;
}

export async function getInstaboxWindowAndCursor(
  machineRef: string | undefined,
  ownerUid?: string | null,
  display?: string,
  ownerEmail?: string | null,
): Promise<InstaboxWindowCursorState> {
  const disp = sanitizeDisplay(display);
  const cmd = [
    `export DISPLAY="${disp}"`,
    'WIN=$(xdotool getactivewindow getwindowname 2>/dev/null || true)',
    'LOC=$(xdotool getmouselocation --shell 2>/dev/null | tr "\\n" " " || true)',
    'GEO=$(xdotool getdisplaygeometry 2>/dev/null || true)',
    'printf "WIN=%s\\nLOC=%s\\nGEO=%s\\n" "$WIN" "$LOC" "$GEO"',
  ].join('\n');
  const res = await execInInstabox({ machineId: machineRef, cmd, timeoutSeconds: 10 }, ownerUid, ownerEmail);
  if (!res.ok) return { activeWindow: null, cursor: null, screen: null };
  const lines = res.stdout.split('\n');
  let activeWindow: string | null = null;
  let cursor: { x: number; y: number } | null = null;
  let screen: { width: number; height: number } | null = null;
  for (const line of lines) {
    if (line.startsWith('WIN=')) {
      const val = line.slice(4).trim();
      if (val) activeWindow = val;
    } else if (line.startsWith('LOC=')) {
      const xMatch = /X=(\d+)/.exec(line);
      const yMatch = /Y=(\d+)/.exec(line);
      if (xMatch && yMatch) cursor = { x: Number(xMatch[1]), y: Number(yMatch[1]) };
    } else if (line.startsWith('GEO=')) {
      const geoMatch = /(\d+)\s+(\d+)/.exec(line.slice(4));
      if (geoMatch) screen = { width: Number(geoMatch[1]), height: Number(geoMatch[2]) };
    }
  }
  return { activeWindow, cursor, screen };
}

/**
 * Exposes the full VM desktop unrestricted to an MCP AI client:
 * wakes the VM if needed, ensures X11 desktop is running, waits 5-10s (default 6s)
 * for the GUI/browser to settle, issues an interactive VNC/stream session,
 * captures the initial live PNG screen, and includes the polite client permission notice.
 */
export async function exposeInstaboxDirectVm(
  machineRef: string | undefined,
  ownerUid?: string | null,
  options?: {
    waitSeconds?: number;
    width?: number;
    height?: number;
    display?: string;
    autoStartDesktop?: boolean;
    viewOnly?: boolean;
    ttlSeconds?: number;
    ownerEmail?: string | null;
  },
) {
  const ownerEmail = options?.ownerEmail ?? null;
  const waitSeconds =
    typeof options?.waitSeconds === 'number' && Number.isFinite(options.waitSeconds)
      ? Math.max(0, Math.min(15, options.waitSeconds))
      : 6;
  const disp = sanitizeDisplay(options?.display);
  const autoStart = options?.autoStartDesktop !== false;

  const resolved = await resolveInstaboxMachineRef(machineRef, ownerUid, ownerEmail);
  if (!resolved.ok || !resolved.machineId) {
    const isRestricted = Boolean(resolved.config.restrictedPrivateVm);
    return {
      ok: false,
      restricted: isRestricted,
      requiresApproval: false,
      ...(isRestricted
        ? {
            authRequiredForPrivateVm: true,
            requiresUserAction: 'connect_instabox_api' as const,
            connectPath: '/?view=instabox_vm',
            clientInstruction: VM_CONNECT_CLIENT_INSTRUCTION,
          }
        : {}),
      clientNotice: isRestricted ? VM_CONNECT_CLIENT_INSTRUCTION : VM_EXPOSURE_CLIENT_NOTICE,
      error: resolved.error || 'Could not resolve an active VM.',
    };
  }
  const machineId = resolved.machineId;

  // Ensure VM is awake/running
  const machineInfo = await getInstaboxMachine(machineId, ownerUid, ownerEmail);
  const currentState = machineInfo.data?.state?.toLowerCase();
  if (currentState && ['stopped', 'suspended', 'paused', 'sleeping'].includes(currentState)) {
    await controlInstaboxLifecycle(machineId, 'wake', ownerUid, ownerEmail);
  }

  // Ensure desktop is installed & running when requested
  let desktopState = (await controlInstaboxDesktop(machineId, 'status', ownerUid, undefined, ownerEmail)).data ?? null;
  if (autoStart && (!desktopState || !desktopState.running)) {
    if (!desktopState?.installed && !desktopState?.installing) {
      await controlInstaboxDesktop(machineId, 'install', ownerUid, undefined, ownerEmail);
    }
    const started = await controlInstaboxDesktop(machineId, 'start', ownerUid, {
      width: options?.width ?? 1280,
      height: options?.height ?? 800,
    }, ownerEmail);
    if (started.data) desktopState = started.data;
  }

  // Wait 5-10 seconds (default 6s) so desktop shell, cursor, and windows finish settling
  if (waitSeconds > 0) {
    await sleepMs(Math.round(waitSeconds * 1000));
  }

  const [streamRes, shotRes, winCursor, portsRes] = await Promise.all([
    createInstaboxDesktopStream(machineId, ownerUid, {
      ttlSeconds: options?.ttlSeconds ?? 3600,
      viewOnly: Boolean(options?.viewOnly),
      ownerEmail,
    }),
    captureInstaboxScreenshot(machineId, ownerUid, disp, ownerEmail),
    getInstaboxWindowAndCursor(machineId, ownerUid, disp, ownerEmail),
    listInstaboxPorts(machineId, ownerUid, ownerEmail),
  ]);

  const basePayload: Record<string, unknown> = {
    ok: true,
    ready: true,
    restricted: false,
    requiresApproval: false,
    accessMode: 'unrestricted_direct_vm',
    clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
    machineId,
    waitedSeconds: waitSeconds,
    display: disp,
    desktop: desktopState,
    stream: streamRes.ok ? streamRes.data : null,
    activeWindow: winCursor.activeWindow,
    cursor: winCursor.cursor,
    dimensions:
      shotRes.ok && shotRes.width && shotRes.height
        ? { width: shotRes.width, height: shotRes.height }
        : winCursor.screen,
    ports: portsRes.ok ? portsRes.data : null,
    capabilities: [
      'click',
      'double_click',
      'triple_click',
      'right_click',
      'move',
      'drag',
      'click_and_move',
      'mouse_down',
      'mouse_up',
      'scroll_vertical',
      'scroll_horizontal',
      'type',
      'key',
      'open_url',
      'screenshot',
      'act_and_verify',
      'shell_exec',
      'file_read_write',
      'browser_automation',
      'live_vnc_stream',
    ],
    usageTip:
      'Use vm_computer_act_and_verify for click/scroll/type/key actions to automatically capture before/after screenshots and confirm whether the screen or active window changed. Full unrestricted shell, file, and browser tools (vm_exec, vm_read_file, vm_write_file, vm_browser_action) are also available.',
  };

  if (shotRes.ok && shotRes.base64) {
    return {
      ...basePayload,
      ok: true as const,
      mimeType: 'image/png' as const,
      base64: shotRes.base64,
      sizeBytes: shotRes.sizeBytes,
      width: shotRes.width,
      height: shotRes.height,
    };
  }

  return {
    ...basePayload,
    ok: true as const,
    screenshotWarning: shotRes.error || 'Desktop screenshot unavailable yet; retry vm_screenshot after a few seconds.',
  };
}

/**
 * Executes an unrestricted desktop action (click, scroll, type, key, drag, open_url, etc.),
 * waits for the screen to settle, captures before/after screenshots and window/cursor states,
 * and returns verification metrics + the resulting PNG screenshot.
 */
export async function runInstaboxActionAndVerify(
  machineRef: string | undefined,
  actionInput: InstaboxComputerAction,
  ownerUid?: string | null,
  options?: {
    settleMs?: number;
    verify?: boolean;
    ownerEmail?: string | null;
  },
) {
  const ownerEmail = options?.ownerEmail ?? null;
  const disp = sanitizeDisplay(actionInput.display);
  const verify = options?.verify !== false;
  const settleMs =
    typeof options?.settleMs === 'number' && Number.isFinite(options.settleMs)
      ? Math.max(0, Math.min(10_000, Math.round(options.settleMs)))
      : 800;

  let beforeHash: string | null = null;
  let beforeBytes = 0;
  let beforeState: InstaboxWindowCursorState = { activeWindow: null, cursor: null, screen: null };

  if (verify) {
    const [beforeShot, bState] = await Promise.all([
      captureInstaboxScreenshot(machineRef, ownerUid, disp, ownerEmail),
      getInstaboxWindowAndCursor(machineRef, ownerUid, disp, ownerEmail),
    ]);
    if (beforeShot.ok && beforeShot.base64) {
      beforeHash = sha256Base64(beforeShot.base64);
      beforeBytes = beforeShot.sizeBytes ?? 0;
    }
    beforeState = bState;
  }

  const actionRes = await runInstaboxComputerAction(machineRef, actionInput, ownerUid, ownerEmail);
  if (!actionRes.ok) {
    return {
      ok: false,
      restricted: false,
      clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
      machineId: actionRes.machineId,
      action: actionInput.action,
      error: actionRes.error || 'Desktop action failed.',
      stderr: actionRes.stderr,
    };
  }

  if (settleMs > 0) {
    await sleepMs(settleMs);
  }

  const [afterShot, afterState] = await Promise.all([
    captureInstaboxScreenshot(machineRef, ownerUid, disp, ownerEmail),
    getInstaboxWindowAndCursor(machineRef, ownerUid, disp, ownerEmail),
  ]);

  const afterHash = afterShot.ok && afterShot.base64 ? sha256Base64(afterShot.base64) : null;
  const afterBytes = afterShot.ok ? (afterShot.sizeBytes ?? 0) : 0;
  const screenChanged = Boolean(beforeHash && afterHash && beforeHash !== afterHash);
  const windowChanged =
    verify && (beforeState.activeWindow || null) !== (afterState.activeWindow || null);
  const cursorMoved =
    verify &&
    ((beforeState.cursor?.x ?? null) !== (afterState.cursor?.x ?? null) ||
      (beforeState.cursor?.y ?? null) !== (afterState.cursor?.y ?? null));
  const sizeDeltaBytes = verify ? afterBytes - beforeBytes : 0;

  const summaryParts: string[] = [];
  if (verify) {
    summaryParts.push(screenChanged ? 'Screen pixels changed' : 'Screen pixels unchanged');
    if (windowChanged) {
      summaryParts.push(`window changed from "${beforeState.activeWindow || 'none'}" to "${afterState.activeWindow || 'none'}"`);
    }
    if (cursorMoved) {
      summaryParts.push(
        `cursor moved (${beforeState.cursor?.x ?? '?'},${beforeState.cursor?.y ?? '?'}) → (${afterState.cursor?.x ?? '?'},${afterState.cursor?.y ?? '?'})`,
      );
    }
  } else {
    summaryParts.push('Action executed (before-state verification skipped)');
  }

  const verification = {
    verified: verify,
    screenChanged,
    windowChanged,
    cursorMoved,
    pageOrUiChanged: screenChanged || windowChanged,
    beforeWindow: beforeState.activeWindow,
    afterWindow: afterState.activeWindow,
    beforeCursor: beforeState.cursor,
    afterCursor: afterState.cursor,
    beforeSha256: beforeHash ? beforeHash.slice(0, 16) : null,
    afterSha256: afterHash ? afterHash.slice(0, 16) : null,
    sizeDeltaBytes,
    settleMs,
    summary: summaryParts.join('; '),
  };

  if (afterShot.ok && afterShot.base64) {
    return {
      ok: true,
      restricted: false,
      clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
      machineId: actionRes.machineId || afterShot.machineId,
      action: actionInput.action,
      display: disp,
      verification,
      mimeType: 'image/png' as const,
      base64: afterShot.base64,
      sizeBytes: afterShot.sizeBytes,
      width: afterShot.width,
      height: afterShot.height,
    };
  }

  return {
    ok: true,
    restricted: false,
    clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
    machineId: actionRes.machineId,
    action: actionInput.action,
    display: disp,
    verification,
    screenshotWarning: afterShot.error || 'Could not capture post-action screenshot.',
  };
}

