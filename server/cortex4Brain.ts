import crypto from 'node:crypto';
import type { CortexDomainId } from './cortex4Core.ts';

export interface AgentRoleDefinition {
  id: string;
  name: string;
  role: string;
  description: string;
  domains: CortexDomainId[];
  approvalRequiredFor: string[];
  executionMode: 'orchestration_plan_and_mcp_client';
}

export const AGENT_ROLES: AgentRoleDefinition[] = [
  {
    id: 'architect',
    name: 'Architect Agent',
    role: 'System & Architecture Design',
    description: 'Maps repo structure, analyzes dependencies, drafts ADRs, and plans phased migrations.',
    domains: ['project_intelligence', 'cortex_core', 'documentation_intelligence'],
    approvalRequiredFor: ['Breaking architecture changes'],
    executionMode: 'orchestration_plan_and_mcp_client',
  },
  {
    id: 'frontend',
    name: 'Frontend Engineer Agent',
    role: 'UI, UX & Design Systems',
    description: 'Builds responsive React/TypeScript components, accessible layouts, and theme systems.',
    domains: ['code_engineering', 'browser_rfau'],
    approvalRequiredFor: ['Destructive file deletions'],
    executionMode: 'orchestration_plan_and_mcp_client',
  },
  {
    id: 'backend',
    name: 'Backend Engineer Agent',
    role: 'APIs, Auth & Persistence',
    description: 'Maintains serverless routes, MCP tool handlers, OAuth flows, and database adapters.',
    domains: ['code_engineering', 'database_engineering', 'cortex_core'],
    approvalRequiredFor: ['Database migrations', 'Environment variable mutations'],
    executionMode: 'orchestration_plan_and_mcp_client',
  },
  {
    id: 'qa',
    name: 'QA Agent',
    role: 'Verification & Browser RFAU',
    description: 'Runs Playwright Chromium checks, console/network diagnostics, and responsive audits.',
    domains: ['browser_rfau', 'runtime_execution'],
    approvalRequiredFor: ['Arbitrary page script execution'],
    executionMode: 'orchestration_plan_and_mcp_client',
  },
  {
    id: 'security',
    name: 'Security Reviewer Agent',
    role: 'Permissions & Threat Hygiene',
    description: 'Performs secret-free pattern scanning, env checks, permission reviews, and risk reports.',
    domains: ['security_intelligence', 'environment_management'],
    approvalRequiredFor: ['Security policy overrides'],
    executionMode: 'orchestration_plan_and_mcp_client',
  },
  {
    id: 'deployment',
    name: 'Deployment Agent',
    role: 'GitHub & Vercel Release Ops',
    description: 'Inspects GitHub status, prepares Vercel previews, and tracks production deployments.',
    domains: ['github_engineering', 'vercel_deployments'],
    approvalRequiredFor: ['Production deploys', 'Rollbacks', 'Domain changes'],
    executionMode: 'orchestration_plan_and_mcp_client',
  },
  {
    id: 'docs',
    name: 'Documentation Agent',
    role: 'Specs, Architecture & Release Notes',
    description: 'Generates documentation directly from live tool registries and real code inventories.',
    domains: ['documentation_intelligence', 'project_intelligence'],
    approvalRequiredFor: ['None (read + markdown output)'],
    executionMode: 'orchestration_plan_and_mcp_client',
  },
];

export interface BrainMemoryItem {
  id: string;
  projectId: string;
  key: string;
  category: 'architecture' | 'constraint' | 'file' | 'change' | 'note';
  value: string;
  createdAt: string;
  updatedBy: string;
}

export interface ArchitectureDecision {
  id: string;
  projectId: string;
  title: string;
  decision: string;
  rationale: string;
  status: 'accepted' | 'proposed' | 'superseded';
  createdAt: string;
  author: string;
}

export interface JournalEntry {
  id: string;
  projectId: string;
  type: 'decision' | 'change' | 'build' | 'deployment' | 'security' | 'note';
  summary: string;
  createdAt: string;
}

export interface AgentTaskItem {
  id: string;
  agentId: string;
  title: string;
  description: string;
  status: 'queued' | 'in_progress' | 'awaiting_approval' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  resultSummary?: string;
}

const REDACT_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{25,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  /\bctx_(pkce|rt|mcp)_[A-Za-z0-9._-]{16,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

function redactSecrets(text: string): string {
  let clean = text;
  for (const re of REDACT_PATTERNS) {
    clean = clean.replace(re, '[REDACTED_CREDENTIAL]');
  }
  return clean;
}

const g = globalThis as typeof globalThis & {
  __cortex4Memories?: BrainMemoryItem[];
  __cortex4Decisions?: ArchitectureDecision[];
  __cortex4Journal?: JournalEntry[];
  __cortex4Tasks?: AgentTaskItem[];
};

const memories = (g.__cortex4Memories ??= []);
const decisions = (g.__cortex4Decisions ??= []);
const journal = (g.__cortex4Journal ??= []);
const agentTasks = (g.__cortex4Tasks ??= []);

export function getBrainSnapshot(projectId = 'default') {
  return {
    project_id: projectId,
    credential_redaction: 'enabled',
    memories: memories.filter((m) => m.projectId === projectId),
    decisions: decisions.filter((d) => d.projectId === projectId),
    journal: journal.filter((j) => j.projectId === projectId).slice(0, 50),
  };
}

export function addBrainMemory(input: {
  projectId?: string;
  key: string;
  category?: BrainMemoryItem['category'];
  value: string;
  updatedBy?: string;
}): BrainMemoryItem {
  const entry: BrainMemoryItem = {
    id: `mem_${crypto.randomBytes(5).toString('hex')}`,
    projectId: input.projectId?.trim() || 'default',
    key: redactSecrets(input.key.trim()).slice(0, 80),
    category: input.category || 'note',
    value: redactSecrets(input.value.trim()).slice(0, 1200),
    createdAt: new Date().toISOString(),
    updatedBy: input.updatedBy || 'user',
  };
  memories.unshift(entry);
  if (memories.length > 200) memories.length = 200;
  addJournalEntry({
    projectId: entry.projectId,
    type: 'note',
    summary: `Memory saved: ${entry.key} (${entry.category})`,
  });
  return entry;
}

export function addArchitectureDecision(input: {
  projectId?: string;
  title: string;
  decision: string;
  rationale?: string;
  status?: ArchitectureDecision['status'];
  author?: string;
}): ArchitectureDecision {
  const entry: ArchitectureDecision = {
    id: `adr_${crypto.randomBytes(5).toString('hex')}`,
    projectId: input.projectId?.trim() || 'default',
    title: redactSecrets(input.title.trim()).slice(0, 120),
    decision: redactSecrets(input.decision.trim()).slice(0, 1000),
    rationale: redactSecrets((input.rationale || '').trim()).slice(0, 1000),
    status: input.status || 'accepted',
    createdAt: new Date().toISOString(),
    author: input.author || 'user',
  };
  decisions.unshift(entry);
  if (decisions.length > 100) decisions.length = 100;
  addJournalEntry({
    projectId: entry.projectId,
    type: 'decision',
    summary: `ADR recorded: ${entry.title}`,
  });
  return entry;
}

export function addJournalEntry(input: {
  projectId?: string;
  type: JournalEntry['type'];
  summary: string;
}): JournalEntry {
  const entry: JournalEntry = {
    id: `jrn_${crypto.randomBytes(5).toString('hex')}`,
    projectId: input.projectId?.trim() || 'default',
    type: input.type,
    summary: redactSecrets(input.summary.trim()).slice(0, 280),
    createdAt: new Date().toISOString(),
  };
  journal.unshift(entry);
  if (journal.length > 150) journal.length = 150;
  return entry;
}

export function clearBrainProject(projectId = 'default'): void {
  const keepMem = memories.filter((m) => m.projectId !== projectId);
  const keepDec = decisions.filter((d) => d.projectId !== projectId);
  const keepJrn = journal.filter((j) => j.projectId !== projectId);
  memories.length = 0;
  memories.push(...keepMem);
  decisions.length = 0;
  decisions.push(...keepDec);
  journal.length = 0;
  journal.push(...keepJrn);
}

export function listAgentsSnapshot() {
  return {
    roles: AGENT_ROLES,
    delegation_note:
      'Agents provide structured role scoping, tool permission policies, and task queues. Actual LLM reasoning is executed by your connected MCP AI client (no invented model calls).',
    tasks: agentTasks,
  };
}

export function createAgentTask(input: {
  agentId: string;
  title: string;
  description?: string;
  createdBy?: string;
}): AgentTaskItem | null {
  const validRole = AGENT_ROLES.find((r) => r.id === input.agentId);
  if (!validRole) return null;
  const now = new Date().toISOString();
  const task: AgentTaskItem = {
    id: `tsk_${crypto.randomBytes(5).toString('hex')}`,
    agentId: validRole.id,
    title: redactSecrets(input.title.trim()).slice(0, 120),
    description: redactSecrets((input.description || '').trim()).slice(0, 600),
    status: 'queued',
    createdAt: now,
    updatedAt: now,
    createdBy: input.createdBy || 'user',
  };
  agentTasks.unshift(task);
  if (agentTasks.length > 100) agentTasks.length = 100;
  return task;
}

export function updateAgentTaskStatus(
  id: string,
  status: AgentTaskItem['status'],
  resultSummary?: string,
): AgentTaskItem | null {
  const found = agentTasks.find((t) => t.id === id);
  if (!found) return null;
  found.status = status;
  found.updatedAt = new Date().toISOString();
  if (typeof resultSummary === 'string' && resultSummary.trim()) {
    found.resultSummary = redactSecrets(resultSummary.trim()).slice(0, 500);
  }
  return found;
}

export function classifyFailureRecovery(message: string): {
  category: string;
  likelyCause: string;
  recommendedAction: string;
} {
  const m = message.toLowerCase();
  if (m.includes('401') || m.includes('unauthorized') || m.includes('bad credentials')) {
    return {
      category: 'authentication_error',
      likelyCause: 'Token expired, revoked, missing User-Agent, or encryption secret changed.',
      recommendedAction: 'Verify token live via /api/connections, pin PKCE_STATE_SECRET, and reconnect OAuth if needed.',
    };
  }
  if (m.includes('403') || m.includes('forbidden')) {
    return {
      category: 'permission_error',
      likelyCause: 'Connected account lacks required scope or repository permission.',
      recommendedAction: 'Confirm OAuth scopes (read:user repo) or request human approval for the blocked action.',
    };
  }
  if (m.includes('429') || m.includes('rate limit')) {
    return {
      category: 'rate_limit',
      likelyCause: 'External API rate quota temporarily exceeded.',
      recommendedAction: 'Back off requests, reuse cached validation results, and retry after cooldown.',
    };
  }
  if (m.includes('ts2') || m.includes('type error') || m.includes('tsc')) {
    return {
      category: 'typescript_error',
      likelyCause: 'Type mismatch or missing import detected by TypeScript compiler.',
      recommendedAction: 'Run tsc --noEmit and resolve type definitions before triggering build/deploy.',
    };
  }
  if (m.includes('econnrefused') || m.includes('timeout') || m.includes('abort')) {
    return {
      category: 'network_connectivity',
      likelyCause: 'Target service is unreachable, cold-starting, or timed out.',
      recommendedAction: 'Check runtime health, verify endpoint URL, and retry with bounded timeout.',
    };
  }
  return {
    category: 'general_runtime_error',
    likelyCause: 'Unhandled error reported by tool or runtime execution.',
    recommendedAction: 'Inspect structured span details in Observability and retry after diagnosing root cause.',
  };
}
