import {
  APPROVAL_POLICIES,
  CORTEX_DOMAINS,
  CORTEX_ORG,
  CORTEX_RELEASE_PHASE,
  CORTEX_VERSION,
  createApprovalRequest,
  discoverToolsV4,
  getObservabilitySnapshot,
  listApprovalRequests,
  resolveApprovalRequest,
} from './cortex4Core.ts';
import {
  addArchitectureDecision,
  addBrainMemory,
  classifyFailureRecovery,
  clearBrainProject,
  createAgentTask,
  getBrainSnapshot,
  listAgentsSnapshot,
  updateAgentTaskStatus,
  type AgentTaskItem,
  type BrainMemoryItem,
} from './cortex4Brain.ts';
import { runProjectIntelligenceScan, runSecurityReport } from './cortex4Intel.ts';
import { EXTERNAL_MCPS } from './registry.ts';
import {
  getActivityEvents,
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
} from './oauthHelpers.ts';
import type { VerifiedFirebaseUser } from './firebaseAuth.ts';

export interface V4RouteResult {
  handled: boolean;
  status: number;
  data?: unknown;
}

export async function handleCortex4Route(input: {
  pathname: string;
  method: string;
  searchParams: URLSearchParams;
  body: Record<string, unknown>;
  firebaseUser: VerifiedFirebaseUser | null;
}): Promise<V4RouteResult> {
  const { pathname, method, searchParams, body, firebaseUser } = input;
  if (!pathname.startsWith('/api/v4/')) {
    return { handled: false, status: 404 };
  }

  // Read-only overview (live backend data, zero secret values)
  if (pathname === '/api/v4/overview' && method === 'GET') {
    const tools = discoverToolsV4({ limit: 1 });
    const intel = runProjectIntelligenceScan();
    const obs = getObservabilitySnapshot();
    const security = runSecurityReport();
    const agents = listAgentsSnapshot();
    const brain = getBrainSnapshot('default');
    const approvals = listApprovalRequests();
    const gh = verifyGithubPkceConnection(firebaseUser?.uid ?? null);
    const vc = verifyVercelClientIdConnection(undefined, firebaseUser?.uid ?? null);

    return {
      handled: true,
      status: 200,
      data: {
        version: CORTEX_VERSION,
        organization: CORTEX_ORG,
        release_phase: CORTEX_RELEASE_PHASE,
        domains: CORTEX_DOMAINS,
        counts: {
          total_tools: tools.total_registered,
          external_mcps: EXTERNAL_MCPS.length,
          agent_roles: agents.roles.length,
          agent_tasks: agents.tasks.length,
          pending_approvals: approvals.filter((a) => a.status === 'pending').length,
          memories: brain.memories.length,
          decisions: brain.decisions.length,
          api_routes: intel.api_routes.length,
          server_modules: intel.server_modules.length,
          ui_components: intel.ui_components.length,
          secret_findings: security.secret_exposure_scan.findings_count,
          env_configured: security.environment_audit.configured_vars,
          env_total: security.environment_audit.total_vars,
        },
        connections: {
          github: { connected: gh.connected, verified: gh.verified, account: gh.account ?? null },
          vercel: { connected: vc.connected, verified: vc.verified, masked: vc.masked_client_id },
        },
        observability: {
          total_executions: obs.total_executions,
          ok_count: obs.ok_count,
          error_count: obs.error_count,
          success_rate_pct: obs.success_rate_pct,
          avg_latency_ms: obs.avg_latency_ms,
          p95_latency_ms: obs.p95_latency_ms,
        },
        recent_activity: getActivityEvents().slice(0, 10),
        frameworks: intel.frameworks,
        package_manager: intel.package_manager,
        domain_counts: tools.domain_counts,
        approval_policies: APPROVAL_POLICIES,
      },
    };
  }

  // Searchable tool registry
  if (pathname === '/api/v4/registry' && method === 'GET') {
    const query = searchParams.get('q') || '';
    const domain = searchParams.get('domain') || 'all';
    const executionMode = searchParams.get('mode') || 'all';
    const limitRaw = Number(searchParams.get('limit') || 250);
    const approvalParam = searchParams.get('approval');
    const requiresApproval =
      approvalParam === 'true' ? true : approvalParam === 'false' ? false : undefined;

    return {
      handled: true,
      status: 200,
      data: discoverToolsV4({
        query,
        domain,
        executionMode,
        requiresApproval,
        limit: Number.isFinite(limitRaw) ? limitRaw : 250,
      }),
    };
  }

  // Real filesystem project intelligence scan
  if (pathname === '/api/v4/intelligence' && method === 'GET') {
    const force = searchParams.get('refresh') === '1';
    return {
      handled: true,
      status: 200,
      data: runProjectIntelligenceScan(force),
    };
  }

  // Secret-free security report
  if (pathname === '/api/v4/security' && method === 'GET') {
    return {
      handled: true,
      status: 200,
      data: runSecurityReport(),
    };
  }

  // Real observability metrics + spans
  if (pathname === '/api/v4/observability' && method === 'GET') {
    return {
      handled: true,
      status: 200,
      data: getObservabilitySnapshot(),
    };
  }

  // Failure recovery classifier
  if (pathname === '/api/v4/diagnose' && method === 'POST') {
    const message = typeof body['message'] === 'string' ? body['message'] : '';
    return {
      handled: true,
      status: 200,
      data: classifyFailureRecovery(message),
    };
  }

  // Engineering Brain (read + authenticated mutations)
  if (pathname === '/api/v4/brain' && method === 'GET') {
    const projectId = searchParams.get('projectId') || 'default';
    return {
      handled: true,
      status: 200,
      data: getBrainSnapshot(projectId),
    };
  }

  if (pathname === '/api/v4/brain/memory' && method === 'POST') {
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in required to save project memory.' } };
    }
    const key = typeof body['key'] === 'string' ? body['key'].trim() : '';
    const value = typeof body['value'] === 'string' ? body['value'].trim() : '';
    if (!key || !value) {
      return { handled: true, status: 400, data: { error: 'key and value are required.' } };
    }
    const categoryRaw = typeof body['category'] === 'string' ? body['category'] : 'note';
    const category = (['architecture', 'constraint', 'file', 'change', 'note'].includes(categoryRaw)
      ? categoryRaw
      : 'note') as BrainMemoryItem['category'];
    const entry = addBrainMemory({
      projectId: typeof body['projectId'] === 'string' ? body['projectId'] : 'default',
      key,
      category,
      value,
      updatedBy: firebaseUser.email || firebaseUser.uid,
    });
    return { handled: true, status: 201, data: { ok: true, memory: entry } };
  }

  if (pathname === '/api/v4/brain/decision' && method === 'POST') {
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in required to record an architecture decision.' } };
    }
    const title = typeof body['title'] === 'string' ? body['title'].trim() : '';
    const decision = typeof body['decision'] === 'string' ? body['decision'].trim() : '';
    if (!title || !decision) {
      return { handled: true, status: 400, data: { error: 'title and decision are required.' } };
    }
    const entry = addArchitectureDecision({
      projectId: typeof body['projectId'] === 'string' ? body['projectId'] : 'default',
      title,
      decision,
      rationale: typeof body['rationale'] === 'string' ? body['rationale'] : '',
      author: firebaseUser.email || firebaseUser.uid,
    });
    return { handled: true, status: 201, data: { ok: true, decision: entry } };
  }

  if (pathname === '/api/v4/brain/project' && method === 'DELETE') {
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in required to clear project context.' } };
    }
    const projectId = searchParams.get('projectId') || 'default';
    clearBrainProject(projectId);
    return { handled: true, status: 200, data: { ok: true, projectId } };
  }

  // Agents roster + task delegation queue
  if (pathname === '/api/v4/agents' && method === 'GET') {
    return { handled: true, status: 200, data: listAgentsSnapshot() };
  }

  if (pathname === '/api/v4/agents/tasks' && method === 'POST') {
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in required to delegate an agent task.' } };
    }
    const agentId = typeof body['agentId'] === 'string' ? body['agentId'].trim() : '';
    const title = typeof body['title'] === 'string' ? body['title'].trim() : '';
    if (!agentId || !title) {
      return { handled: true, status: 400, data: { error: 'agentId and title are required.' } };
    }
    const task = createAgentTask({
      agentId,
      title,
      description: typeof body['description'] === 'string' ? body['description'] : '',
      createdBy: firebaseUser.email || firebaseUser.uid,
    });
    if (!task) {
      return { handled: true, status: 400, data: { error: `Unknown agent role: ${agentId}` } };
    }
    return { handled: true, status: 201, data: { ok: true, task } };
  }

  const taskStatusMatch = /^\/api\/v4\/agents\/tasks\/([^/]+)\/status$/.exec(pathname);
  if (taskStatusMatch && method === 'POST') {
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in required to update task status.' } };
    }
    const rawStatus = typeof body['status'] === 'string' ? body['status'] : '';
    if (!['queued', 'in_progress', 'awaiting_approval', 'completed', 'failed'].includes(rawStatus)) {
      return { handled: true, status: 400, data: { error: 'Invalid status value.' } };
    }
    const updated = updateAgentTaskStatus(
      decodeURIComponent(taskStatusMatch[1]),
      rawStatus as AgentTaskItem['status'],
      typeof body['resultSummary'] === 'string' ? body['resultSummary'] : undefined,
    );
    if (!updated) {
      return { handled: true, status: 404, data: { error: 'Agent task not found.' } };
    }
    return { handled: true, status: 200, data: { ok: true, task: updated } };
  }

  // Human Approval Checkpoint Queue
  if (pathname === '/api/v4/approvals' && method === 'GET') {
    return {
      handled: true,
      status: 200,
      data: {
        policies: APPROVAL_POLICIES,
        requests: listApprovalRequests(),
      },
    };
  }

  if (pathname === '/api/v4/approvals' && method === 'POST') {
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in required to submit an approval request.' } };
    }
    const tool = typeof body['tool'] === 'string' ? body['tool'].trim() : '';
    const summary = typeof body['summary'] === 'string' ? body['summary'].trim() : '';
    const boundaryRaw = typeof body['boundary'] === 'string' ? body['boundary'] : 'production_deployment';
    if (!tool || !summary) {
      return { handled: true, status: 400, data: { error: 'tool and summary are required.' } };
    }
    const policy = APPROVAL_POLICIES.find((p) => p.boundary === boundaryRaw) || APPROVAL_POLICIES[4];
    const reqItem = createApprovalRequest({
      tool,
      boundary: policy.boundary,
      riskLevel: policy.riskLevel,
      summary,
      requestedBy: firebaseUser.email || firebaseUser.uid,
    });
    return { handled: true, status: 201, data: { ok: true, request: reqItem } };
  }

  const resolveMatch = /^\/api\/v4\/approvals\/([^/]+)\/resolve$/.exec(pathname);
  if (resolveMatch && method === 'POST') {
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in required to approve or deny actions.' } };
    }
    const decision = body['decision'] === 'approved' ? 'approved' : body['decision'] === 'denied' ? 'denied' : null;
    if (!decision) {
      return { handled: true, status: 400, data: { error: 'decision must be "approved" or "denied".' } };
    }
    const resolved = resolveApprovalRequest(
      decodeURIComponent(resolveMatch[1]),
      decision,
      firebaseUser.email || firebaseUser.uid,
    );
    if (!resolved) {
      return { handled: true, status: 404, data: { error: 'Pending approval request not found.' } };
    }
    return { handled: true, status: 200, data: { ok: true, request: resolved } };
  }

  return { handled: true, status: 404, data: { error: `Unknown Cortex 4.0 route: ${method} ${pathname}` } };
}
