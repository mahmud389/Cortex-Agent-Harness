import { hydrateInstaboxSecretFromFirestore, registerInstaboxUserEmail, resolveInstaboxConfig } from './instaboxClient.ts';
import type { VerifiedFirebaseUser } from './firebaseAuth.ts';
import type { PkceAccessTokenClaims } from './oauthHelpers.ts';
import {
  studioDeployVercel,
  studioDirectoryList,
  studioEditorApplyEdit,
  studioEditorGetActiveFile,
  studioEditorGetDiagnostics,
  studioEditorGetWorkspaceSymbols,
  studioEditorOpenFile,
  studioFileCreate,
  studioFileDelete,
  studioFileMove,
  studioFileRead,
  studioFileSearch,
  studioFileWrite,
  studioGitCommand,
  studioGithubPull,
  studioGithubPush,
  studioIdeControl,
  studioIdeInstall,
  studioIdeLaunchDesktop,
  studioIdeStatus,
  studioPreviewList,
  studioPreviewOpen,
  studioPreviewStart,
  studioPreviewStop,
  studioProjectRunTask,
  studioProxyPreviewRequest,
  studioRuntimeExecuteCode,
  studioRuntimeInspect,
  studioRuntimeInstalledPackages,
  studioSnapshotCompare,
  studioSnapshotCreate,
  studioSnapshotList,
  studioSnapshotRestore,
  studioTerminalCreate,
  studioTerminalExecute,
  studioTerminalList,
  studioTerminalReadOutput,
  studioTerminalTerminate,
  studioVmControl,
  studioWorkspaceClose,
  studioWorkspaceCreate,
  studioWorkspaceInfo,
  studioWorkspaceList,
  studioWorkspaceOpen,
  type StudioCallContext,
  type StudioResult,
} from './studioEngine.ts';
import {
  authorizeVmAccess,
  buildPreviewKeySetCookie,
  issueStudioSessionToken,
  listStudioAuditEntries,
  resolveStudioIdentity,
  revokeStudioSession,
} from './studioSecurity.ts';

export interface StudioRouteRequest {
  pathname: string;
  method: string;
  searchParams: URLSearchParams;
  body: Record<string, unknown>;
  baseUrl?: string;
  firebaseUser: VerifiedFirebaseUser | null;
  firebaseIdToken?: string | null;
  pkceClaims?: PkceAccessTokenClaims | null;
  cookieSessionId?: string | null;
  cookieHeader?: string;
}

export interface StudioRouteResponse {
  handled: boolean;
  status: number;
  data?: unknown;
  rawBuffer?: Buffer;
  contentType?: string;
  setCookie?: string;
}

function fromStudioResult(res: StudioResult): StudioRouteResponse {
  return {
    handled: true,
    status: res.ok ? 200 : res.status || 400,
    data: res.data,
  };
}

export async function handleStudioRoute(req: StudioRouteRequest): Promise<StudioRouteResponse> {
  const { pathname, method, searchParams, body, firebaseUser, pkceClaims, cookieSessionId, baseUrl } = req;

  if (!pathname.startsWith('/api/studio/') && pathname !== '/api/studio') {
    return { handled: false, status: 404 };
  }

  // Authenticated gateway proxy for VM loopback preview URLs: /api/studio/preview/<prv1_token>/<subpath>
  const previewProxyMatch = pathname.match(/^\/api\/studio\/preview\/([^/]+)(\/.*)?$/);
  if (previewProxyMatch) {
    const token = decodeURIComponent(previewProxyMatch[1]);
    const subPath = previewProxyMatch[2] || '/';
    const proxied = await studioProxyPreviewRequest({
      token,
      subPath: searchParams.toString() ? `${subPath}?${searchParams.toString()}` : subPath,
      method,
      cookieHeader: req.cookieHeader,
    });
    return {
      handled: true,
      status: proxied.status,
      contentType: proxied.contentType,
      rawBuffer: proxied.body,
    };
  }

  const identity = resolveStudioIdentity(firebaseUser, 'firebase');
  if (!identity) {
    return {
      handled: true,
      status: 401,
      data: { ok: false, error: 'Sign in with Google before accessing Cortex Studio.' },
    };
  }
  registerInstaboxUserEmail(identity.uid, identity.email);
  await hydrateInstaboxSecretFromFirestore(identity.uid, req.firebaseIdToken ?? null);

  const machineId =
    (typeof body['machineId'] === 'string' && body['machineId'].trim()) ||
    searchParams.get('machineId') ||
    undefined;

  const ctx: StudioCallContext = {
    identity,
    machineId,
    baseUrl,
    pkceClaims,
    cookieSessionId,
  };

  try {
    // 1. Health, Authorization, Sessions & Audit
    if ((pathname === '/api/studio' || pathname === '/api/studio/health') && method === 'GET') {
      const vmAuth = authorizeVmAccess(identity);
      const cfg = resolveInstaboxConfig(identity.uid, identity.email);
      return {
        handled: true,
        status: 200,
        data: {
          ok: true,
          product: 'Cortex Studio',
          organization: 'AIRCIMPco',
          upstream: {
            project: 'gitpod-io/openvscode-server',
            tag: 'openvscode-server-v1.109.5',
            license: 'MIT',
          },
          identity: {
            uid: identity.uid,
            email: identity.email,
            userSlug: identity.userSlug,
          },
          authorization: vmAuth,
          vmConfigured: cfg.configured,
          vmConfigSource: cfg.source,
        },
      };
    }

    if (pathname === '/api/studio/sessions' && method === 'POST') {
      const wsId = typeof body['workspaceId'] === 'string' ? body['workspaceId'] : null;
      const session = issueStudioSessionToken(identity, wsId);
      return {
        handled: true,
        status: 200,
        data: { ok: true, session: { id: session.id, token: session.token, expiresAt: session.expiresAt, userSlug: session.userSlug } },
      };
    }

    if (pathname.startsWith('/api/studio/sessions/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/studio/sessions/'.length));
      const revoked = revokeStudioSession(id, identity.uid);
      return { handled: true, status: revoked ? 200 : 404, data: { ok: revoked } };
    }

    if (pathname === '/api/studio/audit' && method === 'GET') {
      return {
        handled: true,
        status: 200,
        data: { ok: true, entries: listStudioAuditEntries(identity.uid) },
      };
    }

    // 2. IDE Installer & Lifecycle
    if (pathname === '/api/studio/ide/status' && method === 'GET') {
      return fromStudioResult(await studioIdeStatus(ctx));
    }
    if (pathname === '/api/studio/ide/install' && method === 'POST') {
      return fromStudioResult(await studioIdeInstall(ctx));
    }
    if (pathname === '/api/studio/ide/start' && method === 'POST') {
      return fromStudioResult(await studioIdeControl(ctx, 'start'));
    }
    if (pathname === '/api/studio/ide/stop' && method === 'POST') {
      return fromStudioResult(await studioIdeControl(ctx, 'stop'));
    }
    if ((pathname === '/api/studio/ide/launch-desktop' || pathname === '/api/studio/ide/launch') && method === 'POST') {
      const workspaceId = typeof body['workspaceId'] === 'string' ? body['workspaceId'].trim() : undefined;
      const reopen = Boolean(body['reopen']);
      return fromStudioResult(await studioIdeLaunchDesktop(ctx, workspaceId, reopen));
    }

    // 3. VM Controls
    const vmActionMatch = pathname.match(/^\/api\/studio\/vm\/(status|start|stop|restart|resources)$/);
    if (vmActionMatch) {
      return fromStudioResult(
        await studioVmControl(ctx, vmActionMatch[1] as 'status' | 'start' | 'stop' | 'restart' | 'resources'),
      );
    }

    // 4. Workspaces List & Create
    if (pathname === '/api/studio/workspaces' && method === 'GET') {
      return fromStudioResult(await studioWorkspaceList(ctx));
    }
    if (pathname === '/api/studio/workspaces' && method === 'POST') {
      return fromStudioResult(
        await studioWorkspaceCreate(ctx, {
          workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
          name: typeof body['name'] === 'string' ? body['name'] : undefined,
          template: typeof body['template'] === 'string' ? body['template'] : 'blank',
        }),
      );
    }

    // 5. Terminals
    if (pathname === '/api/studio/terminals' && method === 'GET') {
      return fromStudioResult(await studioTerminalList(ctx));
    }
    if (pathname === '/api/studio/terminals' && method === 'POST') {
      return fromStudioResult(
        await studioTerminalCreate(ctx, {
          workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
          name: typeof body['name'] === 'string' ? body['name'] : undefined,
        }),
      );
    }
    if (pathname === '/api/studio/terminals/exec' && method === 'POST') {
      return fromStudioResult(
        await studioTerminalExecute(ctx, {
          terminalId: typeof body['terminalId'] === 'string' ? body['terminalId'] : undefined,
          workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
          command: typeof body['command'] === 'string' ? body['command'] : '',
          timeoutSeconds: typeof body['timeoutSeconds'] === 'number' ? body['timeoutSeconds'] : undefined,
        }),
      );
    }
    const termOutMatch = pathname.match(/^\/api\/studio\/terminals\/([^/]+)\/output$/);
    if (termOutMatch && method === 'GET') {
      return fromStudioResult(
        await studioTerminalReadOutput(ctx, {
          terminalId: decodeURIComponent(termOutMatch[1]),
          offset: Number(searchParams.get('offset') || 0),
        }),
      );
    }
    const termDelMatch = pathname.match(/^\/api\/studio\/terminals\/([^/]+)$/);
    if (termDelMatch && method === 'DELETE') {
      return fromStudioResult(
        await studioTerminalTerminate(ctx, {
          terminalId: decodeURIComponent(termDelMatch[1]),
        }),
      );
    }

    // 6. Runtime Inspect & Execution
    if (pathname === '/api/studio/runtime/inspect' && method === 'GET') {
      return fromStudioResult(await studioRuntimeInspect(ctx));
    }
    if (pathname === '/api/studio/runtime/exec' && method === 'POST') {
      const rt = body['runtime'] === 'python' ? 'python' : 'node';
      return fromStudioResult(
        await studioRuntimeExecuteCode(ctx, rt, {
          workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
          code: typeof body['code'] === 'string' ? body['code'] : '',
          timeoutSeconds: typeof body['timeoutSeconds'] === 'number' ? body['timeoutSeconds'] : undefined,
        }),
      );
    }

    // 7. Previews
    if (pathname === '/api/studio/previews' && method === 'GET') {
      return fromStudioResult(await studioPreviewList(ctx));
    }
    if (pathname === '/api/studio/previews/start' && method === 'POST') {
      const res = await studioPreviewStart(ctx, {
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : '',
        command: typeof body['command'] === 'string' ? body['command'] : undefined,
        port: typeof body['port'] === 'number' ? body['port'] : undefined,
      });
      const cfg = resolveInstaboxConfig(identity.uid);
      const setCookie =
        res.ok && cfg.source === 'user_secret' && cfg.apiKey
          ? buildPreviewKeySetCookie(identity.uid, cfg.apiKey)
          : undefined;
      return { ...fromStudioResult(res), setCookie };
    }
    if (pathname === '/api/studio/previews/stop' && method === 'POST') {
      return fromStudioResult(
        await studioPreviewStop(ctx, {
          previewId: typeof body['previewId'] === 'string' ? body['previewId'] : undefined,
          token: typeof body['token'] === 'string' ? body['token'] : undefined,
        }),
      );
    }
    if (pathname === '/api/studio/previews/open' && method === 'POST') {
      const res = await studioPreviewOpen(ctx, {
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : '',
        previewId: typeof body['previewId'] === 'string' ? body['previewId'] : undefined,
      });
      const cfg = resolveInstaboxConfig(identity.uid);
      const setCookie =
        res.ok && cfg.source === 'user_secret' && cfg.apiKey
          ? buildPreviewKeySetCookie(identity.uid, cfg.apiKey)
          : undefined;
      return { ...fromStudioResult(res), setCookie };
    }

    // 8. Scoped Workspace Operations: /api/studio/workspaces/:id/...
    const wsMatch = pathname.match(/^\/api\/studio\/workspaces\/([^/]+)\/(.+)$/);
    if (wsMatch) {
      const workspaceId = decodeURIComponent(wsMatch[1]);
      const sub = wsMatch[2].replace(/\/+$/, '');

      if (sub === 'open' && method === 'POST') return fromStudioResult(await studioWorkspaceOpen(ctx, { workspaceId }));
      if (sub === 'close' && method === 'POST') return fromStudioResult(await studioWorkspaceClose(ctx, { workspaceId }));
      if (sub === 'info' && method === 'GET') return fromStudioResult(await studioWorkspaceInfo(ctx, { workspaceId }));
      if (sub === 'restore' && method === 'POST') {
        return fromStudioResult(
          await studioSnapshotRestore(ctx, {
            workspaceId,
            snapshotId: typeof body['snapshotId'] === 'string' ? body['snapshotId'] : undefined,
          }),
        );
      }

      if (sub === 'tree' && method === 'GET') {
        return fromStudioResult(
          await studioDirectoryList(ctx, {
            workspaceId,
            path: searchParams.get('path') || '.',
          }),
        );
      }

      if (sub === 'files' && method === 'GET') {
        return fromStudioResult(
          await studioFileRead(ctx, {
            workspaceId,
            path: searchParams.get('path') || '',
          }),
        );
      }
      if (sub === 'files' && method === 'PUT') {
        return fromStudioResult(
          await studioFileWrite(ctx, {
            workspaceId,
            path: typeof body['path'] === 'string' ? body['path'] : '',
            content: typeof body['content'] === 'string' ? body['content'] : '',
            expectedSha256: typeof body['expectedSha256'] === 'string' ? body['expectedSha256'] : undefined,
          }),
        );
      }
      if (sub === 'files' && method === 'POST') {
        return fromStudioResult(
          await studioFileCreate(ctx, {
            workspaceId,
            path: typeof body['path'] === 'string' ? body['path'] : '',
            type: body['type'] === 'directory' ? 'directory' : 'file',
            content: typeof body['content'] === 'string' ? body['content'] : '',
          }),
        );
      }
      if (sub === 'files' && method === 'DELETE') {
        return fromStudioResult(
          await studioFileDelete(ctx, {
            workspaceId,
            path: searchParams.get('path') || (typeof body['path'] === 'string' ? body['path'] : ''),
          }),
        );
      }
      if (sub === 'files/move' && method === 'POST') {
        return fromStudioResult(
          await studioFileMove(ctx, {
            workspaceId,
            fromPath: typeof body['fromPath'] === 'string' ? body['fromPath'] : '',
            toPath: typeof body['toPath'] === 'string' ? body['toPath'] : '',
          }),
        );
      }
      if (sub === 'files/search' && (method === 'GET' || method === 'POST')) {
        const q = searchParams.get('q') || (typeof body['query'] === 'string' ? body['query'] : '');
        return fromStudioResult(await studioFileSearch(ctx, { workspaceId, query: q }));
      }

      if (sub === 'editor/open' && method === 'POST') {
        return fromStudioResult(
          await studioEditorOpenFile(ctx, {
            workspaceId,
            path: typeof body['path'] === 'string' ? body['path'] : '',
          }),
        );
      }
      if (sub === 'editor/active' && method === 'GET') {
        return fromStudioResult(await studioEditorGetActiveFile(ctx, { workspaceId }));
      }
      if (sub === 'editor/edit' && method === 'POST') {
        return fromStudioResult(
          await studioEditorApplyEdit(ctx, {
            workspaceId,
            path: typeof body['path'] === 'string' ? body['path'] : '',
            find: typeof body['find'] === 'string' ? body['find'] : undefined,
            replace: typeof body['replace'] === 'string' ? body['replace'] : undefined,
            startLine: typeof body['startLine'] === 'number' ? body['startLine'] : undefined,
            endLine: typeof body['endLine'] === 'number' ? body['endLine'] : undefined,
            content: typeof body['content'] === 'string' ? body['content'] : undefined,
            expectedSha256: typeof body['expectedSha256'] === 'string' ? body['expectedSha256'] : undefined,
          }),
        );
      }
      if (sub === 'editor/diagnostics' && method === 'GET') {
        return fromStudioResult(await studioEditorGetDiagnostics(ctx, { workspaceId }));
      }
      if (sub === 'editor/symbols' && method === 'GET') {
        return fromStudioResult(
          await studioEditorGetWorkspaceSymbols(ctx, {
            workspaceId,
            query: searchParams.get('q') || undefined,
          }),
        );
      }

      if (sub === 'packages' && method === 'GET') {
        return fromStudioResult(await studioRuntimeInstalledPackages(ctx, { workspaceId }));
      }

      if (sub === 'tasks/build' && method === 'POST') return fromStudioResult(await studioProjectRunTask(ctx, 'build', { workspaceId }));
      if (sub === 'tasks/test' && method === 'POST') return fromStudioResult(await studioProjectRunTask(ctx, 'test', { workspaceId }));
      if (sub === 'tasks/lint' && method === 'POST') return fromStudioResult(await studioProjectRunTask(ctx, 'lint', { workspaceId }));
      if (sub === 'tasks/format' && method === 'POST') return fromStudioResult(await studioProjectRunTask(ctx, 'format', { workspaceId }));

      if (sub === 'git/status' && method === 'GET') return fromStudioResult(await studioGitCommand(ctx, 'status', { workspaceId }));
      if (sub === 'git/diff' && method === 'GET') return fromStudioResult(await studioGitCommand(ctx, 'diff', { workspaceId }));
      if (sub === 'git/branches' && method === 'GET') return fromStudioResult(await studioGitCommand(ctx, 'branches', { workspaceId }));
      if (sub === 'git/commit' && method === 'POST') {
        return fromStudioResult(
          await studioGitCommand(ctx, 'commit', {
            workspaceId,
            message: typeof body['message'] === 'string' ? body['message'] : undefined,
          }),
        );
      }
      if (sub === 'git/checkout' && method === 'POST') {
        return fromStudioResult(
          await studioGitCommand(ctx, 'checkout', {
            workspaceId,
            branch: typeof body['branch'] === 'string' ? body['branch'] : '',
            create: Boolean(body['create']),
          }),
        );
      }
      if (sub === 'git/pull' && method === 'POST') {
        return fromStudioResult(
          await studioGithubPull(ctx, {
            workspaceId,
            repo: typeof body['repo'] === 'string' ? body['repo'] : '',
            branch: typeof body['branch'] === 'string' ? body['branch'] : undefined,
          }),
        );
      }
      if (sub === 'git/push' && method === 'POST') {
        return fromStudioResult(
          await studioGithubPush(ctx, {
            workspaceId,
            repo: typeof body['repo'] === 'string' ? body['repo'] : '',
            branch: typeof body['branch'] === 'string' ? body['branch'] : undefined,
            message: typeof body['message'] === 'string' ? body['message'] : undefined,
          }),
        );
      }

      if (sub === 'deploy/vercel' && method === 'POST') {
        return fromStudioResult(
          await studioDeployVercel(ctx, {
            workspaceId,
            project: typeof body['project'] === 'string' ? body['project'] : undefined,
            environment: body['environment'] === 'production' ? 'production' : 'preview',
          }),
        );
      }

      if (sub === 'snapshots' && method === 'GET') return fromStudioResult(await studioSnapshotList(ctx, { workspaceId }));
      if (sub === 'snapshots' && method === 'POST') {
        return fromStudioResult(
          await studioSnapshotCreate(ctx, {
            workspaceId,
            label: typeof body['label'] === 'string' ? body['label'] : undefined,
          }),
        );
      }
      if (sub === 'snapshots/restore' && method === 'POST') {
        return fromStudioResult(
          await studioSnapshotRestore(ctx, {
            workspaceId,
            snapshotId: typeof body['snapshotId'] === 'string' ? body['snapshotId'] : undefined,
          }),
        );
      }
      if (sub === 'snapshots/compare' && method === 'POST') {
        return fromStudioResult(
          await studioSnapshotCompare(ctx, {
            workspaceId,
            snapshotId: typeof body['snapshotId'] === 'string' ? body['snapshotId'] : '',
            targetSnapshotId: typeof body['targetSnapshotId'] === 'string' ? body['targetSnapshotId'] : undefined,
          }),
        );
      }
    }

    return {
      handled: true,
      status: 404,
      data: { ok: false, error: `Unknown Cortex Studio route: ${method} ${pathname}` },
    };
  } catch (err) {
    return {
      handled: true,
      status: 500,
      data: { ok: false, error: err instanceof Error ? err.message : 'Unexpected Cortex Studio error.' },
    };
  }
}
