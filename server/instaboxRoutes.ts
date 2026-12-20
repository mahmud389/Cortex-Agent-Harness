import {
  captureInstaboxScreenshot,
  controlInstaboxDesktop,
  controlInstaboxLifecycle,
  createInstaboxDesktopStream,
  execInInstabox,
  getInstaboxMachine,
  getInstaboxMetrics,
  getInstaboxProcesses,
  hydrateInstaboxSecretFromFirestore,
  isValidMachineRef,
  listInstaboxMachines,
  listInstaboxPorts,
  publishInstaboxPort,
  readInstaboxPath,
  resolveInstaboxConfig,
  runInstaboxBrowserAction,
  runInstaboxComputerAction,
  writeInstaboxFile,
  type InstaboxComputerAction,
} from './instaboxClient.ts';
import type { VerifiedFirebaseUser } from './firebaseAuth.ts';

export interface InstaboxRouteRequest {
  pathname: string;
  method: string;
  searchParams: URLSearchParams;
  body: Record<string, unknown>;
  firebaseUser: VerifiedFirebaseUser | null;
  firebaseIdToken?: string | null;
}

export interface InstaboxRouteResponse {
  handled: boolean;
  status: number;
  data?: unknown;
}

import {
  authorizeVmAccess,
  checkStudioRateLimit,
  recordStudioAudit,
  resolveStudioIdentity,
} from './studioSecurity.ts';

const LIFECYCLE_ACTIONS = new Set(['wake', 'start', 'stop', 'suspend', 'resume']);
const DESKTOP_ACTIONS = new Set(['status', 'install', 'start', 'stop']);
const COMPUTER_ACTIONS = new Set([
  'click',
  'double_click',
  'right_click',
  'move',
  'drag',
  'scroll',
  'type',
  'key',
  'open_url',
]);
const BROWSER_ACTIONS = new Set(['navigate', 'dom', 'screenshot', 'click', 'fill', 'eval']);

function normalizeMachineParam(raw: string): { ok: boolean; ref?: string; error?: string } {
  const decoded = decodeURIComponent(raw).trim();
  if (!decoded || decoded === 'default') return { ok: true, ref: undefined };
  if (!isValidMachineRef(decoded)) {
    return { ok: false, error: `Invalid InstaBox machine reference "${decoded}".` };
  }
  return { ok: true, ref: decoded };
}

export async function handleInstaboxRoute(
  req: InstaboxRouteRequest,
): Promise<InstaboxRouteResponse> {
  const { pathname, method, searchParams, body, firebaseUser } = req;
  if (!pathname.startsWith('/api/instabox/')) {
    return { handled: false, status: 404 };
  }

  const identity = resolveStudioIdentity(firebaseUser, 'firebase');
  if (!identity) {
    return {
      handled: true,
      status: 401,
      data: { ok: false, error: 'Sign in with Google before accessing VM controls.' },
    };
  }
  await hydrateInstaboxSecretFromFirestore(identity.uid, req.firebaseIdToken ?? null);
  const vmAuth = authorizeVmAccess(identity);
  if (!vmAuth.authorized) {
    recordStudioAudit({
      uid: identity.uid,
      email: identity.email,
      action: `vm.${method} ${pathname}`,
      ok: false,
      detail: vmAuth.reason || 'Unauthorized VM access attempt blocked',
    });
    return {
      handled: true,
      status: 403,
      data: { ok: false, error: vmAuth.reason || 'Forbidden: VM access is restricted to authorized users.' },
    };
  }
  const rl = checkStudioRateLimit(identity.uid, method === 'POST' ? 'heavy' : 'standard');
  if (!rl.allowed) {
    return {
      handled: true,
      status: 429,
      data: { ok: false, error: `Rate limit exceeded. Retry in ${rl.retryAfterSeconds}s.` },
    };
  }

  const ownerUid = identity.uid;

  try {
    // 1. Config readiness + live machines list (never leaks API key)
    if (pathname === '/api/instabox/status' && method === 'GET') {
      const cfg = resolveInstaboxConfig(ownerUid);
      if (!cfg.configured) {
        return {
          handled: true,
          status: 200,
          data: {
            ok: true,
            configured: false,
            source: cfg.source,
            accessScope: vmAuth.accessScope,
            apiBase: cfg.apiBase,
            defaultMachine: cfg.defaultMachine,
            machines: [],
            envVars: [
              { key: 'INSTABOX_API_KEY', required: true, configured: Boolean(process.env['INSTABOX_API_KEY']?.trim()) },
              { key: 'INSTABOX_DEFAULT_MACHINE', required: false, configured: Boolean(cfg.defaultMachine) },
              { key: 'INSTABOX_API_BASE', required: false, configured: Boolean(process.env['INSTABOX_API_BASE']?.trim()) },
            ],
          },
        };
      }
      const listed = await listInstaboxMachines(ownerUid);
      return {
        handled: true,
        status: listed.ok ? 200 : 502,
        data: {
          ok: listed.ok,
          configured: true,
          source: cfg.source,
          accessScope: vmAuth.accessScope,
          apiBase: cfg.apiBase,
          defaultMachine: cfg.defaultMachine,
          machines: listed.machines,
          ...(listed.error ? { error: listed.error } : {}),
        },
      };
    }

    if (pathname === '/api/instabox/machines' && method === 'GET') {
      const listed = await listInstaboxMachines(ownerUid);
      return {
        handled: true,
        status: listed.ok ? 200 : listed.status || 400,
        data: listed,
      };
    }

    const match = pathname.match(/^\/api\/instabox\/machines\/([^/]+)(?:\/(.+))?$/);
    if (!match) {
      return {
        handled: true,
        status: 404,
        data: { ok: false, error: `Unknown InstaBox route: ${method} ${pathname}` },
      };
    }

    const param = normalizeMachineParam(match[1]);
    if (!param.ok) {
      return { handled: true, status: 400, data: { ok: false, error: param.error } };
    }
    const machineRef = param.ref;
    const sub = (match[2] || '').replace(/\/+$/, '');

    // 2. Machine info
    if (!sub && method === 'GET') {
      const res = await getInstaboxMachine(machineRef, ownerUid);
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machine: res.data } : { ok: false, error: res.error },
      };
    }

    // 3. Lifecycle: wake | start | stop | suspend | resume
    if (sub === 'lifecycle' && method === 'POST') {
      const action = typeof body['action'] === 'string' ? body['action'].trim().toLowerCase() : '';
      if (!LIFECYCLE_ACTIONS.has(action)) {
        return {
          handled: true,
          status: 400,
          data: { ok: false, error: 'Invalid lifecycle action. Use wake, start, stop, suspend, or resume.' },
        };
      }
      const res = await controlInstaboxLifecycle(
        machineRef,
        action as 'wake' | 'start' | 'stop' | 'suspend' | 'resume',
        ownerUid,
      );
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, action, machine: res.data } : { ok: false, action, error: res.error },
      };
    }

    // 4. Linux Terminal Exec
    if (sub === 'exec' && method === 'POST') {
      const cmd = typeof body['cmd'] === 'string' ? body['cmd'] : undefined;
      const argv = Array.isArray(body['argv'])
        ? body['argv'].filter((v): v is string => typeof v === 'string')
        : undefined;
      const cwd = typeof body['cwd'] === 'string' ? body['cwd'] : undefined;
      const stdin = typeof body['stdin'] === 'string' ? body['stdin'] : undefined;
      const timeoutSeconds = typeof body['timeoutSeconds'] === 'number' ? body['timeoutSeconds'] : 60;
      const res = await execInInstabox(
        { machineId: machineRef, cmd, argv, cwd, stdin, timeoutSeconds, autoWake: body['autoWake'] !== false },
        ownerUid,
      );
      return {
        handled: true,
        status: res.status && res.status >= 400 ? res.status : 200,
        data: res,
      };
    }

    // 5. Files list/read & write
    if (sub === 'files' && method === 'GET') {
      const filePath = searchParams.get('path') || '/data/home';
      const res = await readInstaboxPath(machineRef, filePath, ownerUid);
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machineId: res.machineId, path: filePath, entry: res.data } : { ok: false, error: res.error },
      };
    }
    if (sub === 'files' && method === 'PUT') {
      const filePath = typeof body['path'] === 'string' ? body['path'].trim() : '';
      if (!filePath) {
        return { handled: true, status: 400, data: { ok: false, error: '"path" is required.' } };
      }
      const isBase64 = body['encoding'] === 'base64';
      const rawContent = typeof body['content'] === 'string' ? body['content'] : '';
      const payload = isBase64 ? Buffer.from(rawContent, 'base64') : rawContent;
      const mode = typeof body['mode'] === 'string' ? body['mode'].trim() : undefined;
      const res = await writeInstaboxFile(machineRef, filePath, payload, ownerUid, {
        parents: body['parents'] !== false,
        mode,
      });
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machineId: res.machineId, path: filePath, result: res.data } : { ok: false, error: res.error },
      };
    }

    // 6. Desktop status / install / start / stop
    if (sub === 'desktop' && (method === 'GET' || method === 'POST')) {
      const rawAction =
        method === 'GET'
          ? 'status'
          : typeof body['action'] === 'string'
            ? body['action'].trim().toLowerCase()
            : 'status';
      if (!DESKTOP_ACTIONS.has(rawAction)) {
        return {
          handled: true,
          status: 400,
          data: { ok: false, error: 'Invalid desktop action. Use status, install, start, or stop.' },
        };
      }
      const width = typeof body['width'] === 'number' ? body['width'] : undefined;
      const height = typeof body['height'] === 'number' ? body['height'] : undefined;
      const res = await controlInstaboxDesktop(
        machineRef,
        rawAction as 'status' | 'install' | 'start' | 'stop',
        ownerUid,
        { width, height },
      );
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machineId: res.machineId, desktop: res.data } : { ok: false, error: res.error },
      };
    }

    // 7. Desktop live stream URL (time-limited signed link)
    if (sub === 'desktop/stream' && method === 'POST') {
      const ttlSeconds = typeof body['ttlSeconds'] === 'number' ? body['ttlSeconds'] : 900;
      const viewOnly = Boolean(body['viewOnly']);
      const res = await createInstaboxDesktopStream(machineRef, ownerUid, { ttlSeconds, viewOnly });
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok
          ? { ok: true, machineId: res.machineId, stream: res.data }
          : { ok: false, error: res.error },
      };
    }

    // 8. Computer Use: Screenshot
    if (sub === 'computer/screenshot' && method === 'POST') {
      const display = typeof body['display'] === 'string' ? body['display'] : undefined;
      const res = await captureInstaboxScreenshot(machineRef, ownerUid, display);
      return {
        handled: true,
        status: res.ok ? 200 : 502,
        data: res,
      };
    }

    // 9. Computer Use: Mouse / Keyboard / Open URL
    if (sub === 'computer/action' && method === 'POST') {
      const action = typeof body['action'] === 'string' ? body['action'].trim().toLowerCase() : '';
      if (!COMPUTER_ACTIONS.has(action)) {
        return {
          handled: true,
          status: 400,
          data: {
            ok: false,
            error: 'Invalid computer action. Use click, double_click, right_click, move, drag, scroll, type, key, or open_url.',
          },
        };
      }
      const actionInput: InstaboxComputerAction = {
        action: action as InstaboxComputerAction['action'],
        x: typeof body['x'] === 'number' ? body['x'] : undefined,
        y: typeof body['y'] === 'number' ? body['y'] : undefined,
        toX: typeof body['toX'] === 'number' ? body['toX'] : undefined,
        toY: typeof body['toY'] === 'number' ? body['toY'] : undefined,
        button:
          body['button'] === 'middle' || body['button'] === 'right' ? body['button'] : 'left',
        deltaY: typeof body['deltaY'] === 'number' ? body['deltaY'] : undefined,
        text: typeof body['text'] === 'string' ? body['text'] : undefined,
        key: typeof body['key'] === 'string' ? body['key'] : undefined,
        url: typeof body['url'] === 'string' ? body['url'] : undefined,
        display: typeof body['display'] === 'string' ? body['display'] : undefined,
      };
      const res = await runInstaboxComputerAction(machineRef, actionInput, ownerUid);
      return {
        handled: true,
        status: res.ok ? 200 : 400,
        data: res,
      };
    }

    // 10. Browser Orchestration
    if (sub === 'browser/action' && method === 'POST') {
      const action = typeof body['action'] === 'string' ? body['action'].trim().toLowerCase() : '';
      if (!BROWSER_ACTIONS.has(action)) {
        return {
          handled: true,
          status: 400,
          data: {
            ok: false,
            error: 'Invalid browser action. Use navigate, dom, screenshot, click, fill, or eval.',
          },
        };
      }
      const res = await runInstaboxBrowserAction(
        machineRef,
        {
          action: action as 'navigate' | 'dom' | 'screenshot' | 'click' | 'fill' | 'eval',
          url: typeof body['url'] === 'string' ? body['url'] : undefined,
          selector: typeof body['selector'] === 'string' ? body['selector'] : undefined,
          value: typeof body['value'] === 'string' ? body['value'] : undefined,
          script: typeof body['script'] === 'string' ? body['script'] : undefined,
        },
        ownerUid,
      );
      return {
        handled: true,
        status: res.ok ? 200 : 400,
        data: res,
      };
    }

    // 11. Processes, Metrics & Ports
    if (sub === 'processes' && method === 'GET') {
      const all = searchParams.get('all') === '1' || searchParams.get('all') === 'true';
      const res = await getInstaboxProcesses(machineRef, ownerUid, all);
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machineId: res.machineId, ...(res.data || {}) } : { ok: false, error: res.error },
      };
    }
    if (sub === 'metrics' && method === 'GET') {
      const res = await getInstaboxMetrics(machineRef, ownerUid);
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machineId: res.machineId, metrics: res.data } : { ok: false, error: res.error },
      };
    }
    if (sub === 'ports' && method === 'GET') {
      const res = await listInstaboxPorts(machineRef, ownerUid);
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machineId: res.machineId, ...(res.data || {}) } : { ok: false, error: res.error },
      };
    }
    if (sub === 'ports' && method === 'POST') {
      const port = typeof body['port'] === 'number' ? body['port'] : Number(body['port']);
      const name = typeof body['name'] === 'string' ? body['name'] : undefined;
      const access = body['access'] === 'private' ? 'private' : body['access'] === 'public' ? 'public' : undefined;
      const protocol = body['protocol'] === 'tcp' ? 'tcp' : body['protocol'] === 'http' ? 'http' : undefined;
      const res = await publishInstaboxPort(machineRef, { port, name, access, protocol }, ownerUid);
      return {
        handled: true,
        status: res.ok ? 200 : res.status || 400,
        data: res.ok ? { ok: true, machineId: res.machineId, port: res.data } : { ok: false, error: res.error },
      };
    }

    return {
      handled: true,
      status: 404,
      data: { ok: false, error: `Unknown InstaBox machine route: ${method} ${sub || '/'}` },
    };
  } catch (err) {
    return {
      handled: true,
      status: 500,
      data: { ok: false, error: err instanceof Error ? err.message : 'Unexpected InstaBox route error.' },
    };
  }
}
