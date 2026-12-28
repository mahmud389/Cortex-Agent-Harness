import {
  analyzeSandboxMedia,
  attachProjectToSandbox,
  collectSandboxFilesForProject,
  deleteSandboxFile,
  deleteSandboxSession,
  ensureSandboxSession,
  getSandboxCapabilities,
  listSandboxFiles,
  listSandboxSessions,
  readSandboxFile,
  readSandboxFileBuffer,
  runSandboxCommand,
  runSandboxNode,
  runSandboxPython,
  writeSandboxFile,
} from './sandboxEngine.ts';
import {
  isVmSandboxAvailable,
  vmAnalyzeSandboxMedia,
  vmAttachProjectToSandbox,
  vmCollectSandboxFilesForProject,
  vmDeleteSandboxFile,
  vmDeleteSandboxSession,
  vmEnsureSandboxSession,
  vmGetSandboxCapabilities,
  vmListSandboxFiles,
  vmListSandboxSessions,
  vmReadSandboxFile,
  vmReadSandboxFileBuffer,
  vmRunSandboxCommand,
  vmRunSandboxNode,
  vmRunSandboxPython,
  vmStartSandboxPreview,
  vmStopSandboxPreview,
  vmWriteSandboxFile,
} from './vmSandbox.ts';
import {
  hydrateInstaboxSecretFromFirestore,
  registerInstaboxUserEmail,
} from './instaboxClient.ts';
import {
  createDisposableProject,
  getDisposableProject,
  upsertDisposableProject,
} from './cortexStore.ts';
import {
  firestoreCreateUserProject,
  firestoreGetDisposableProject,
} from './firestoreRest.ts';
import {
  extractSealedTokenFromUrlOrValue,
  sealDisposableProject,
  unsealDisposableProject,
} from './projectSeal.ts';
import type { VerifiedFirebaseUser } from './firebaseAuth.ts';

export interface SandboxRouteRequest {
  pathname: string;
  method: string;
  searchParams: URLSearchParams;
  body: Record<string, unknown>;
  baseUrl: string;
  firebaseUser: VerifiedFirebaseUser | null;
  firebaseIdToken: string | null;
}

export interface SandboxRouteResponse {
  handled: boolean;
  status: number;
  data?: unknown;
  rawBuffer?: Buffer;
  contentType?: string;
  contentDisposition?: string;
  setCookie?: string;
}

export async function handleSandboxRoute(req: SandboxRouteRequest): Promise<SandboxRouteResponse> {
  const { pathname, method, searchParams, body, baseUrl, firebaseUser, firebaseIdToken } = req;

  if (!pathname.startsWith('/api/sandbox/')) {
    return { handled: false, status: 404 };
  }

  try {
    const ownerUid = firebaseUser?.uid ?? null;
    const ownerEmail = firebaseUser?.email ?? null;
    registerInstaboxUserEmail(ownerUid, ownerEmail);
    if (ownerUid && firebaseIdToken) {
      await hydrateInstaboxSecretFromFirestore(ownerUid, firebaseIdToken);
    }
    const useVm = isVmSandboxAvailable(ownerUid, ownerEmail);

    // 1. Capabilities discovery
    if (pathname === '/api/sandbox/capabilities' && method === 'GET') {
      const refresh = searchParams.get('refresh') === '1';
      const caps = useVm ? await vmGetSandboxCapabilities(ownerUid, refresh) : getSandboxCapabilities(refresh);
      return {
        handled: true,
        status: 200,
        data: {
          ...caps,
          executionTarget: useVm ? 'instabox_vm' : 'local_container',
        },
      };
    }

    // 2. Sessions list / create
    if (pathname === '/api/sandbox/sessions' && method === 'GET') {
      const sessions = useVm ? await vmListSandboxSessions(ownerUid) : listSandboxSessions(ownerUid);
      return { handled: true, status: 200, data: { sessions, executionTarget: useVm ? 'instabox_vm' : 'local_container' } };
    }
    if (pathname === '/api/sandbox/sessions' && method === 'POST') {
      const sessionId = typeof body['sessionId'] === 'string' ? body['sessionId'].trim() : undefined;
      const label = typeof body['label'] === 'string' ? body['label'].trim() : undefined;
      const projectId = typeof body['projectId'] === 'string' ? body['projectId'].trim() : null;
      const sealedUrl = extractSealedTokenFromUrlOrValue(body['projectUrl'] ?? body['token']);

      const session = useVm
        ? await vmEnsureSandboxSession(ownerUid, { sessionId, label, projectId })
        : ensureSandboxSession({ sessionId, label, projectId, ownerUid });

      let attachedFilesCount = 0;
      if (projectId) {
        let lookup = getDisposableProject(projectId);
        if (!lookup.found && !lookup.expired && !lookup.revoked) {
          const fsLookup = await firestoreGetDisposableProject(projectId);
          if (fsLookup.found && fsLookup.project) {
            upsertDisposableProject(fsLookup.project);
            lookup = { found: true, expired: false, project: fsLookup.project };
          }
        }
        if (!lookup.found && !lookup.expired && !lookup.revoked && sealedUrl) {
          const unsealed = unsealDisposableProject(sealedUrl, projectId);
          if (unsealed.ok && !unsealed.expired) {
            upsertDisposableProject(unsealed.project);
            lookup = { found: true, expired: false, project: unsealed.project };
          }
        }
        if (lookup.found && lookup.project) {
          const res = useVm
            ? await vmAttachProjectToSandbox(ownerUid, session.id, lookup.project)
            : attachProjectToSandbox(session.id, lookup.project);
          attachedFilesCount = res.filesWritten.length;
        }
      }

      const files = useVm ? await vmListSandboxFiles(ownerUid, session.id) : listSandboxFiles(session.id);
      return {
        handled: true,
        status: 201,
        data: {
          ok: true,
          executionTarget: useVm ? 'instabox_vm' : 'local_container',
          session,
          attachedFilesCount,
          files,
        },
      };
    }

    // 3. Session-scoped routes: /api/sandbox/sessions/:id/...
    const match = pathname.match(/^\/api\/sandbox\/sessions\/([a-zA-Z0-9_-]{3,64})(?:\/(.+))?$/);
    if (!match) {
      return { handled: true, status: 404, data: { error: `Unknown sandbox route: ${method} ${pathname}` } };
    }
    const sessionId = match[1];
    const sub = match[2] || '';

    // Delete session
    if (!sub && method === 'DELETE') {
      const removed = useVm ? await vmDeleteSandboxSession(ownerUid, sessionId) : deleteSandboxSession(sessionId);
      return { handled: true, status: 200, data: { ok: removed, id: sessionId } };
    }

    // List files
    if (sub === 'files' && method === 'GET') {
      if (useVm) {
        const files = await vmListSandboxFiles(ownerUid, sessionId);
        return { handled: true, status: 200, data: { sessionId, executionTarget: 'instabox_vm', files } };
      }
      ensureSandboxSession({ sessionId, ownerUid });
      return { handled: true, status: 200, data: { sessionId, executionTarget: 'local_container', files: listSandboxFiles(sessionId) } };
    }

    // Write / upload file (text or base64 image/video/audio/binary)
    if (sub === 'files' && method === 'POST') {
      const filePath = typeof body['path'] === 'string' ? body['path'].trim() : '';
      if (!filePath) {
        return { handled: true, status: 400, data: { error: 'File "path" is required.' } };
      }
      if (useVm) {
        const out = await vmWriteSandboxFile(ownerUid, sessionId, filePath, {
          content: typeof body['content'] === 'string' ? body['content'] : undefined,
          base64: typeof body['base64'] === 'string' ? body['base64'] : undefined,
        });
        return { handled: true, status: 201, data: { ok: true, executionTarget: 'instabox_vm', ...out } };
      }
      const info = writeSandboxFile(sessionId, filePath, {
        content: typeof body['content'] === 'string' ? body['content'] : undefined,
        base64: typeof body['base64'] === 'string' ? body['base64'] : undefined,
      });
      return {
        handled: true,
        status: 201,
        data: { ok: true, executionTarget: 'local_container', file: info, files: listSandboxFiles(sessionId) },
      };
    }

    // Read / download single file
    if (sub === 'file' && method === 'GET') {
      const relPath = searchParams.get('path') || '';
      if (!relPath) {
        return { handled: true, status: 400, data: { error: 'Query param "path" is required.' } };
      }
      if (searchParams.get('raw') === '1') {
        const { info, buffer } = useVm
          ? await vmReadSandboxFileBuffer(ownerUid, sessionId, relPath)
          : readSandboxFileBuffer(sessionId, relPath);
        const safeName = info.path.split('/').pop() || 'download';
        return {
          handled: true,
          status: 200,
          rawBuffer: buffer,
          contentType: info.mimeType,
          contentDisposition: `inline; filename="${safeName.replace(/"/g, '')}"`,
        };
      }
      const asBase64 = searchParams.get('base64') === '1';
      const data = useVm
        ? await vmReadSandboxFile(ownerUid, sessionId, relPath, { asBase64 })
        : readSandboxFile(sessionId, relPath, { asBase64 });
      return { handled: true, status: 200, data };
    }

    // Delete single file
    if (sub === 'file' && method === 'DELETE') {
      const relPath = searchParams.get('path') || (typeof body['path'] === 'string' ? body['path'] : '');
      if (!relPath) {
        return { handled: true, status: 400, data: { error: 'File "path" is required.' } };
      }
      if (useVm) {
        const out = await vmDeleteSandboxFile(ownerUid, sessionId, relPath);
        return {
          handled: true,
          status: out.removed ? 200 : 404,
          data: { ok: out.removed, path: relPath, files: out.files },
        };
      }
      const removed = deleteSandboxFile(sessionId, relPath);
      return {
        handled: true,
        status: removed ? 200 : 404,
        data: { ok: removed, path: relPath, files: listSandboxFiles(sessionId) },
      };
    }

    // Execute Python 3 code or script
    if (sub === 'python' && method === 'POST') {
      const opts = {
        code: typeof body['code'] === 'string' ? body['code'] : undefined,
        scriptPath: typeof body['scriptPath'] === 'string' ? body['scriptPath'] : undefined,
        args: Array.isArray(body['args']) ? (body['args'] as string[]) : undefined,
        timeoutMs: typeof body['timeoutMs'] === 'number' ? body['timeoutMs'] : undefined,
      };
      if (useVm) {
        const result = await vmRunSandboxPython(ownerUid, sessionId, opts);
        return {
          handled: true,
          status: 200,
          data: { ...result, executionTarget: 'instabox_vm', files: result.artifacts },
        };
      }
      const result = await runSandboxPython(sessionId, opts);
      return {
        handled: true,
        status: 200,
        data: { ...result, executionTarget: 'local_container', files: listSandboxFiles(sessionId) },
      };
    }

    // Execute Node.js (JS/MJS) code or script
    if (sub === 'node' && method === 'POST') {
      const opts = {
        code: typeof body['code'] === 'string' ? body['code'] : undefined,
        scriptPath: typeof body['scriptPath'] === 'string' ? body['scriptPath'] : undefined,
        args: Array.isArray(body['args']) ? (body['args'] as string[]) : undefined,
        timeoutMs: typeof body['timeoutMs'] === 'number' ? body['timeoutMs'] : undefined,
      };
      if (useVm) {
        const result = await vmRunSandboxNode(ownerUid, sessionId, opts);
        return {
          handled: true,
          status: 200,
          data: { ...result, executionTarget: 'instabox_vm', files: result.artifacts },
        };
      }
      const result = await runSandboxNode(sessionId, opts);
      return {
        handled: true,
        status: 200,
        data: { ...result, executionTarget: 'local_container', files: listSandboxFiles(sessionId) },
      };
    }

    // Execute allowlisted safe command
    if (sub === 'exec' && method === 'POST') {
      const command = typeof body['command'] === 'string' ? body['command'] : '';
      const timeoutMs = typeof body['timeoutMs'] === 'number' ? body['timeoutMs'] : undefined;
      if (useVm) {
        const result = await vmRunSandboxCommand(ownerUid, sessionId, command, timeoutMs);
        return {
          handled: true,
          status: 200,
          data: { ...result, executionTarget: 'instabox_vm', files: result.artifacts },
        };
      }
      const result = await runSandboxCommand(sessionId, command, timeoutMs);
      return {
        handled: true,
        status: 200,
        data: { ...result, executionTarget: 'local_container', files: listSandboxFiles(sessionId) },
      };
    }

    // Inspect video / image / audio / text file via ffprobe + ffmpeg + Python
    if (sub === 'analyze' && method === 'POST') {
      const relPath = typeof body['path'] === 'string' ? body['path'].trim() : '';
      if (!relPath) {
        return { handled: true, status: 400, data: { error: 'File "path" is required.' } };
      }
      const opts = {
        extractFrame: Boolean(body['extractFrame']),
        frameAtSeconds: typeof body['frameAtSeconds'] === 'number' ? body['frameAtSeconds'] : 0,
      };
      if (useVm) {
        const analysis = await vmAnalyzeSandboxMedia(ownerUid, sessionId, relPath, opts);
        return {
          handled: true,
          status: 200,
          data: { ...analysis, executionTarget: 'instabox_vm' },
        };
      }
      const analysis = await analyzeSandboxMedia(sessionId, relPath, opts);
      return {
        handled: true,
        status: 200,
        data: { ...analysis, executionTarget: 'local_container', files: listSandboxFiles(sessionId) },
      };
    }

    // Fast Live Preview server on connected VM (loopback proxy + signed iframe token)
    if (sub === 'preview/start' && method === 'POST') {
      if (!useVm) {
        return {
          handled: true,
          status: 400,
          data: {
            ok: false,
            error: 'Connect your personal InstaBox API key to run live server previews inside the VM.',
            executionTarget: 'local_container',
          },
        };
      }
      const started = await vmStartSandboxPreview(ownerUid, sessionId, {
        command: typeof body['command'] === 'string' ? body['command'] : undefined,
        port: typeof body['port'] === 'number' ? body['port'] : undefined,
        baseUrl,
        email: firebaseUser?.email ?? null,
        name: firebaseUser?.name ?? null,
      });
      return {
        handled: true,
        status: 200,
        setCookie: started.setCookie,
        data: { ...started, setCookie: undefined, executionTarget: 'instabox_vm' },
      };
    }

    if (sub === 'preview/stop' && method === 'POST') {
      if (!useVm) {
        return { handled: true, status: 200, data: { ok: true, stopped: [] } };
      }
      const stopped = await vmStopSandboxPreview(ownerUid, {
        sessionId,
        previewId: typeof body['previewId'] === 'string' ? body['previewId'] : undefined,
        token: typeof body['token'] === 'string' ? body['token'] : undefined,
      });
      return { handled: true, status: 200, data: stopped };
    }

    // Share / export sandbox workspace directly into a disposable project link
    if (sub === 'share-project' && method === 'POST') {
      const name = typeof body['name'] === 'string' && body['name'].trim()
        ? body['name'].trim()
        : `sandbox-${sessionId}`;
      const description = typeof body['description'] === 'string' ? body['description'].trim() : 'Exported from Cortex Sandbox Studio';
      const ttlMinutes = body['ttlMinutes'] ?? body['ttl_minutes'] ?? 60;
      const collected = useVm
        ? await vmCollectSandboxFilesForProject(ownerUid, sessionId)
        : collectSandboxFilesForProject(sessionId);

      const created = createDisposableProject({
        ownerUid,
        name,
        description,
        ttlMinutes,
        html: collected.html,
        files: collected.files,
      });

      let persistence: 'firestore+stateless_link' | 'stateless_link' = 'stateless_link';
      if (firebaseUser?.uid && firebaseIdToken) {
        const fsRes = await firestoreCreateUserProject(created, firebaseUser.uid, firebaseIdToken);
        if (fsRes.ok) persistence = 'firestore+stateless_link';
      }

      const sealed = sealDisposableProject(created);
      const shareUrl = `${baseUrl}/p/${created.id}#d=${sealed}`;
      return {
        handled: true,
        status: 201,
        data: {
          ok: true,
          persistence,
          skippedBinaryCount: collected.skippedBinaryCount,
          project: {
            id: created.id,
            name: created.name,
            description: created.description,
            html: created.html,
            files: created.files,
            ttlMinutes: created.ttlMinutes,
            createdAt: created.createdAt,
            expiresAt: created.expiresAt,
            url: shareUrl,
            shortUrl: persistence === 'firestore+stateless_link' ? `${baseUrl}/p/${created.id}` : undefined,
          },
        },
      };
    }

    return { handled: true, status: 404, data: { error: `Unknown sandbox endpoint: ${method} ${pathname}` } };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sandbox error';
    const isSecurityErr = /traversal|escapes|outside|invalid/i.test(message);
    return { handled: true, status: isSecurityErr ? 403 : 400, data: { ok: false, error: message } };
  }
}

