import crypto from 'node:crypto';
import {
  CORTEX_PLATFORM_TOOLS,
  EXTERNAL_MCPS,
  GATEWAY_TOOL_DEFINITIONS,
} from './registry.ts';

export const CORTEX_VERSION = '4.0.0';
export const CORTEX_ORG = 'AIRCIMPco';
export const CORTEX_RELEASE_PHASE = '4.0.0-foundation';

export type CortexDomainId =
  | 'cortex_core'
  | 'project_intelligence'
  | 'code_engineering'
  | 'runtime_execution'
  | 'browser_rfau'
  | 'github_engineering'
  | 'vercel_deployments'
  | 'agent_orchestration'
  | 'database_engineering'
  | 'security_intelligence'
  | 'observability'
  | 'documentation_intelligence'
  | 'environment_management';

export type ExecutionMode = 'read' | 'write' | 'execute' | 'deploy' | 'destructive';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type AvailabilityStatus = 'live' | 'requires_auth' | 'adapter_ready';

export interface CortexDomainMeta {
  id: CortexDomainId;
  label: string;
  description: string;
  phase: '4.0.0' | '4.1.0' | '4.2.0' | '4.3.0';
  status: 'implemented' | 'partial' | 'adapter_ready';
}

export const CORTEX_DOMAINS: CortexDomainMeta[] = [
  {
    id: 'cortex_core',
    label: 'Cortex Core',
    description: 'MCP server init, tool registry, discovery, routing, validation, OAuth 2.1 + PKCE, permissions.',
    phase: '4.0.0',
    status: 'implemented',
  },
  {
    id: 'project_intelligence',
    label: 'Project Intelligence',
    description: 'Real workspace file scanning, language/framework/dependency detection, API route mapping.',
    phase: '4.0.0',
    status: 'implemented',
  },
  {
    id: 'code_engineering',
    label: 'Code Engineering',
    description: 'Project file read/write, patches, snapshots, diffs, and syntax inspection tools.',
    phase: '4.1.0',
    status: 'partial',
  },
  {
    id: 'runtime_execution',
    label: 'Runtime & Execution',
    description: 'Controlled command execution, build/test/lint orchestration, and exit-code tracking.',
    phase: '4.1.0',
    status: 'partial',
  },
  {
    id: 'browser_rfau',
    label: 'Browser RFAU 2.0',
    description: 'Playwright + Chromium session engine, screenshots, DOM/a11y/console/network inspection.',
    phase: '4.2.0',
    status: 'implemented',
  },
  {
    id: 'github_engineering',
    label: 'GitHub Engineering',
    description: 'Auto-refreshing GitHub OAuth 2.1 + PKCE REST integration for repos, status, and pushes.',
    phase: '4.2.0',
    status: 'partial',
  },
  {
    id: 'vercel_deployments',
    label: 'Vercel Deployments',
    description: 'Vercel project linking, preview/prod deploy trigger, repoId resolution, deploy checks.',
    phase: '4.2.0',
    status: 'partial',
  },
  {
    id: 'agent_orchestration',
    label: 'Agent Orchestration',
    description: '7 engineering agent role definitions, task delegation queue, and approval checkpoints.',
    phase: '4.2.0',
    status: 'partial',
  },
  {
    id: 'database_engineering',
    label: 'Database Engineering',
    description: 'Firestore live sync active; PostgreSQL/Supabase migration tools operate via adapter interfaces.',
    phase: '4.1.0',
    status: 'adapter_ready',
  },
  {
    id: 'security_intelligence',
    label: 'Security Intelligence',
    description: 'Secret-free pattern scanning, env readiness audit, SSRF guard, and approval boundaries.',
    phase: '4.3.0',
    status: 'implemented',
  },
  {
    id: 'observability',
    label: 'Observability',
    description: 'Live MCP execution metrics, latency stats, OpenTelemetry-style spans, and audit logs.',
    phase: '4.3.0',
    status: 'implemented',
  },
  {
    id: 'documentation_intelligence',
    label: 'Documentation Intelligence',
    description: 'Generated architecture inventory, registry metadata, and release notes from live code.',
    phase: '4.1.0',
    status: 'partial',
  },
  {
    id: 'environment_management',
    label: 'Environment Management',
    description: 'Key-only env availability checks and configuration validation without exposing secret values.',
    phase: '4.0.0',
    status: 'implemented',
  },
];

export type ApprovalBoundary =
  | 'source_modification'
  | 'command_execution'
  | 'database_modification'
  | 'repository_changes'
  | 'production_deployment'
  | 'environment_changes'
  | 'destructive_operations';

export interface ApprovalPolicyRule {
  boundary: ApprovalBoundary;
  label: string;
  requiresApproval: boolean;
  riskLevel: RiskLevel;
  description: string;
}

export const APPROVAL_POLICIES: ApprovalPolicyRule[] = [
  {
    boundary: 'source_modification',
    label: 'Source Code Modification',
    requiresApproval: false,
    riskLevel: 'medium',
    description: 'Tracked project file edits and patch previews inside the scoped workspace.',
  },
  {
    boundary: 'command_execution',
    label: 'Command Execution',
    requiresApproval: true,
    riskLevel: 'high',
    description: 'Restricted execution commands require explicit allowlist and exit-code reporting.',
  },
  {
    boundary: 'database_modification',
    label: 'Database Modification',
    requiresApproval: true,
    riskLevel: 'critical',
    description: 'Schema migrations and data mutations require approval and recovery safeguards.',
  },
  {
    boundary: 'repository_changes',
    label: 'Repository Changes',
    requiresApproval: true,
    riskLevel: 'high',
    description: 'GitHub pushes, branch creation, and PR mutations respect connected account scopes.',
  },
  {
    boundary: 'production_deployment',
    label: 'Production Deployment',
    requiresApproval: true,
    riskLevel: 'critical',
    description: 'Production deploys, promotions, domain changes, and rollbacks require human sign-off.',
  },
  {
    boundary: 'environment_changes',
    label: 'Environment Changes',
    requiresApproval: true,
    riskLevel: 'critical',
    description: 'Setting, updating, or deleting environment variables never reveals secret values.',
  },
  {
    boundary: 'destructive_operations',
    label: 'Destructive Operations',
    requiresApproval: true,
    riskLevel: 'critical',
    description: 'File deletions, project teardowns, and irreversible resets require explicit approval.',
  },
];

export interface RegisteredToolV4 {
  id: string;
  name: string;
  description: string;
  domain: CortexDomainId;
  module: string;
  permission: string;
  executionMode: ExecutionMode;
  riskLevel: RiskLevel;
  mutating: boolean;
  requiresApproval: boolean;
  version: string;
  availability: AvailabilityStatus;
  inputSchema: Record<string, unknown>;
}

function mapModuleToDomain(moduleName: string, toolName: string): CortexDomainId {
  if (toolName.startsWith('cortex4.')) {
    if (toolName.includes('security')) return 'security_intelligence';
    if (toolName.includes('observability')) return 'observability';
    if (toolName.includes('architecture') || toolName.includes('intelligence')) return 'project_intelligence';
    return 'cortex_core';
  }
  switch (moduleName) {
    case 'gateway_auth':
      return 'cortex_core';
    case 'framework_intelligence':
      return 'project_intelligence';
    case 'studio':
    case 'debugging':
    case 'templates_design':
      return 'code_engineering';
    case 'runtime_build':
      return 'runtime_execution';
    case 'browser_qa':
    case 'browser_inspection':
      return 'browser_rfau';
    case 'git_github':
      return 'github_engineering';
    case 'deployment':
      return 'vercel_deployments';
    case 'workflow_orchestration':
    case 'workspace_memory':
      return 'agent_orchestration';
    case 'backend_integrations':
      return 'database_engineering';
    case 'security_quality':
      return 'security_intelligence';
    case 'observability':
      return 'observability';
    case 'environment_intelligence':
      return 'environment_management';
    default:
      return 'documentation_intelligence';
  }
}

function deriveExecutionMode(name: string, permission: string, mutating: boolean): ExecutionMode {
  if (/delete|remove|rollback|drop|clear|destroy/i.test(name)) return 'destructive';
  if (/deploy_production|promote_deployment|configure_deployment_domain/i.test(name) || permission === 'deploy_production') {
    return 'deploy';
  }
  if (permission === 'execute_safe_commands' || /run_command|run_build|run_tests|execute_page_script/i.test(name)) {
    return 'execute';
  }
  return mutating ? 'write' : 'read';
}

function deriveRiskLevel(mode: ExecutionMode, requiresApproval: boolean): RiskLevel {
  if (mode === 'destructive' || (mode === 'deploy' && requiresApproval)) return 'critical';
  if (requiresApproval || mode === 'execute' || mode === 'deploy') return 'high';
  if (mode === 'write') return 'medium';
  return 'low';
}

function deriveAvailability(domain: CortexDomainId, moduleName: string): AvailabilityStatus {
  if (domain === 'github_engineering') {
    return process.env['GITHUB_CLIENT_ID']?.trim() ? 'live' : 'requires_auth';
  }
  if (domain === 'vercel_deployments') {
    return process.env['VERCEL_TOKEN']?.trim() || process.env['VERCEL_CLIENT_ID']?.trim()
      ? 'live'
      : 'requires_auth';
  }
  if (domain === 'database_engineering' && moduleName === 'backend_integrations') {
    return process.env['POSTGRES_URL']?.trim() ? 'live' : 'adapter_ready';
  }
  return 'live';
}

export function getRegisteredToolsV4(): RegisteredToolV4[] {
  const gateway: RegisteredToolV4[] = GATEWAY_TOOL_DEFINITIONS.map((t) => {
    const domain = mapModuleToDomain(t.module, t.name);
    const executionMode = deriveExecutionMode(t.name, t.permission, t.mutating);
    return {
      id: `gw:${t.name}`,
      name: t.name,
      description: t.description,
      domain,
      module: t.module,
      permission: t.permission,
      executionMode,
      riskLevel: deriveRiskLevel(executionMode, t.requiresApproval),
      mutating: t.mutating,
      requiresApproval: t.requiresApproval,
      version: CORTEX_VERSION,
      availability: deriveAvailability(domain, t.module),
      inputSchema: t.inputSchema,
    };
  });

  const platform: RegisteredToolV4[] = CORTEX_PLATFORM_TOOLS.map((t) => {
    const domain = mapModuleToDomain(t.module, t.name);
    const executionMode = deriveExecutionMode(t.name, t.permission, t.mutating);
    return {
      id: `plt:${t.name}`,
      name: t.name,
      description: `Cortex platform capability (${t.module.replace(/_/g, ' ')}) · permission: ${t.permission}`,
      domain,
      module: t.module,
      permission: t.permission,
      executionMode,
      riskLevel: deriveRiskLevel(executionMode, t.requiresApproval),
      mutating: t.mutating,
      requiresApproval: t.requiresApproval,
      version: CORTEX_VERSION,
      availability: deriveAvailability(domain, t.module),
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: true,
      },
    };
  });

  return [...gateway, ...platform];
}

export interface DiscoverToolsFilter {
  query?: string;
  domain?: string;
  module?: string;
  executionMode?: string;
  requiresApproval?: boolean;
  limit?: number;
}

export function discoverToolsV4(filter: DiscoverToolsFilter = {}) {
  const all = getRegisteredToolsV4();
  const q = (filter.query || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(300, typeof filter.limit === 'number' ? filter.limit : 100));

  const matched = all.filter((t) => {
    if (filter.domain && filter.domain !== 'all' && t.domain !== filter.domain) return false;
    if (filter.module && filter.module !== 'all' && t.module !== filter.module) return false;
    if (filter.executionMode && filter.executionMode !== 'all' && t.executionMode !== filter.executionMode) {
      return false;
    }
    if (typeof filter.requiresApproval === 'boolean' && t.requiresApproval !== filter.requiresApproval) {
      return false;
    }
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      t.domain.toLowerCase().includes(q) ||
      t.module.toLowerCase().includes(q) ||
      t.permission.toLowerCase().includes(q)
    );
  });

  const domainCounts: Record<string, number> = {};
  for (const t of all) {
    domainCounts[t.domain] = (domainCounts[t.domain] || 0) + 1;
  }

  return {
    version: CORTEX_VERSION,
    total_registered: all.length,
    total_matched: matched.length,
    returned: Math.min(matched.length, limit),
    domain_counts: domainCounts,
    domains: CORTEX_DOMAINS,
    tools: matched.slice(0, limit),
  };
}

// ---------- SSRF-Safe Public URL Validator ----------

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function validatePublicHttpUrl(rawUrl: string): { ok: boolean; url?: string; reason?: string } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, reason: 'URL is required.' };
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return { ok: false, reason: 'Malformed URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// schemes are permitted.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host === '[::1]' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:') ||
    isPrivateIpv4(host)
  ) {
    return { ok: false, reason: 'Local, loopback, and private network targets are blocked.' };
  }
  return { ok: true, url: parsed.toString() };
}

// ---------- Approval Queue ----------

export interface ApprovalRequest {
  id: string;
  tool: string;
  boundary: ApprovalBoundary;
  riskLevel: RiskLevel;
  summary: string;
  requestedBy: string;
  status: 'pending' | 'approved' | 'denied';
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

const g = globalThis as typeof globalThis & {
  __cortex4Approvals?: ApprovalRequest[];
  __cortex4Spans?: ExecutionSpan[];
};

const approvalQueue = (g.__cortex4Approvals ??= []);

export function createApprovalRequest(input: {
  tool: string;
  boundary: ApprovalBoundary;
  riskLevel?: RiskLevel;
  summary: string;
  requestedBy?: string;
}): ApprovalRequest {
  const entry: ApprovalRequest = {
    id: `apr_${crypto.randomBytes(5).toString('hex')}`,
    tool: input.tool,
    boundary: input.boundary,
    riskLevel: input.riskLevel || 'high',
    summary: input.summary.slice(0, 280),
    requestedBy: input.requestedBy || 'mcp-client',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  approvalQueue.unshift(entry);
  if (approvalQueue.length > 100) approvalQueue.length = 100;
  return entry;
}

export function listApprovalRequests(): ApprovalRequest[] {
  return approvalQueue;
}

export function resolveApprovalRequest(
  id: string,
  decision: 'approved' | 'denied',
  resolvedBy: string,
): ApprovalRequest | null {
  const found = approvalQueue.find((a) => a.id === id);
  if (!found || found.status !== 'pending') return null;
  found.status = decision;
  found.resolvedAt = new Date().toISOString();
  found.resolvedBy = resolvedBy;
  return found;
}

// ---------- Real Observability & OpenTelemetry-Compatible Spans ----------

export interface ExecutionSpan {
  traceId: string;
  spanId: string;
  tool: string;
  domain: CortexDomainId;
  source: string;
  status: 'ok' | 'error';
  durationMs: number;
  timestamp: string;
  errorMessage?: string;
}

const executionSpans = (g.__cortex4Spans ??= []);

export function recordExecutionSpan(input: {
  tool: string;
  module?: string;
  source: string;
  ok: boolean;
  durationMs: number;
  errorMessage?: string;
}): ExecutionSpan {
  const span: ExecutionSpan = {
    traceId: crypto.randomBytes(16).toString('hex'),
    spanId: crypto.randomBytes(8).toString('hex'),
    tool: input.tool,
    domain: mapModuleToDomain(input.module || 'gateway_auth', input.tool),
    source: input.source,
    status: input.ok ? 'ok' : 'error',
    durationMs: Math.max(0, Math.round(input.durationMs)),
    timestamp: new Date().toISOString(),
    ...(input.errorMessage ? { errorMessage: input.errorMessage.slice(0, 240) } : {}),
  };
  executionSpans.unshift(span);
  if (executionSpans.length > 250) executionSpans.length = 250;
  return span;
}

export function getObservabilitySnapshot() {
  const total = executionSpans.length;
  const okCount = executionSpans.filter((s) => s.status === 'ok').length;
  const errorCount = total - okCount;
  const durations = executionSpans.map((s) => s.durationMs).sort((a, b) => a - b);
  const avgLatencyMs = total > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / total) : 0;
  const p95LatencyMs = total > 0 ? durations[Math.min(total - 1, Math.floor(total * 0.95))] : 0;

  const byDomain: Record<string, { total: number; ok: number; error: number; avgMs: number }> = {};
  for (const s of executionSpans) {
    const cur = byDomain[s.domain] || { total: 0, ok: 0, error: 0, avgMs: 0 };
    cur.total += 1;
    if (s.status === 'ok') cur.ok += 1;
    else cur.error += 1;
    cur.avgMs += s.durationMs;
    byDomain[s.domain] = cur;
  }
  for (const d of Object.values(byDomain)) {
    d.avgMs = d.total > 0 ? Math.round(d.avgMs / d.total) : 0;
  }

  return {
    version: CORTEX_VERSION,
    release_phase: CORTEX_RELEASE_PHASE,
    telemetry_format: 'opentelemetry-compatible-spans',
    metrics_window: 'current_runtime_instance',
    total_executions: total,
    ok_count: okCount,
    error_count: errorCount,
    success_rate_pct: total > 0 ? Number(((okCount / total) * 100).toFixed(1)) : null,
    avg_latency_ms: avgLatencyMs,
    p95_latency_ms: p95LatencyMs,
    by_domain: byDomain,
    pending_approvals: approvalQueue.filter((a) => a.status === 'pending').length,
    external_mcps_count: EXTERNAL_MCPS.length,
    recent_spans: executionSpans.slice(0, 40),
  };
}
