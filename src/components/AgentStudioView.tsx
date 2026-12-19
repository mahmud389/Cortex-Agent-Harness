import { useCallback, useEffect, useState } from 'react';
import { Bot, Check, Plus, ShieldAlert, X } from 'lucide-react';

interface AgentRole {
  id: string;
  name: string;
  role: string;
  description: string;
  domains: string[];
  approvalRequiredFor: string[];
}

interface AgentTask {
  id: string;
  agentId: string;
  title: string;
  description: string;
  status: string;
  createdAt: string;
  createdBy: string;
}

interface ApprovalRequestItem {
  id: string;
  tool: string;
  boundary: string;
  riskLevel: string;
  summary: string;
  requestedBy: string;
  status: 'pending' | 'approved' | 'denied';
  createdAt: string;
}

interface AgentStudioViewProps {
  getFreshIdToken: () => Promise<string | null>;
}

export function AgentStudioView({ getFreshIdToken }: AgentStudioViewProps) {
  const [roles, setRoles] = useState<AgentRole[]>([]);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestItem[]>([]);
  const [note, setNote] = useState('');
  const [selectedAgent, setSelectedAgent] = useState('architect');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [aResp, apResp] = await Promise.all([
      fetch('/api/v4/agents'),
      fetch('/api/v4/approvals'),
    ]);
    if (aResp.ok) {
      const aJson = (await aResp.json()) as { roles: AgentRole[]; tasks: AgentTask[]; delegation_note: string };
      setRoles(aJson.roles || []);
      setTasks(aJson.tasks || []);
      setNote(aJson.delegation_note || '');
    }
    if (apResp.ok) {
      const apJson = (await apResp.json()) as { requests: ApprovalRequestItem[] };
      setApprovals(apJson.requests || []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const delegateTask = async () => {
    if (!taskTitle.trim()) return;
    const token = await getFreshIdToken();
    const resp = await fetch('/api/v4/agents/tasks', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ agentId: selectedAgent, title: taskTitle.trim(), description: taskDesc.trim() }),
    });
    const json = (await resp.json()) as { error?: string };
    if (!resp.ok) {
      setFeedback(json.error || `HTTP ${resp.status}`);
      return;
    }
    setTaskTitle('');
    setTaskDesc('');
    setFeedback('Task queued for agent role.');
    void load();
  };

  const resolveApproval = async (id: string, decision: 'approved' | 'denied') => {
    const token = await getFreshIdToken();
    const resp = await fetch(`/api/v4/approvals/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ decision }),
    });
    if (resp.ok) {
      setFeedback(`Approval request ${decision}.`);
      void load();
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6 pb-10">
        <header className="border-b border-neutral-200 dark:border-neutral-800 pb-5">
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-white flex items-center gap-2">
            <Bot size={20} /> Agent Studio
          </h1>
          <p className="text-xs text-neutral-500 mt-1 max-w-3xl">
            {note || 'Role-scoped engineering agent orchestration with explicit human approval checkpoints.'}
          </p>
        </header>

        {feedback && (
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] px-3.5 py-2 text-xs font-mono text-black dark:text-white">
            {feedback}
          </div>
        )}

        {/* 7 Roles */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {roles.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-black dark:text-white">{r.name}</span>
                <span className="text-[10px] font-mono text-neutral-500">{r.id}</span>
              </div>
              <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">{r.role}</div>
              <p className="text-[11.5px] text-neutral-500 leading-relaxed">{r.description}</p>
              <div className="pt-1 text-[10.5px] font-mono text-neutral-500">
                Approval: {r.approvalRequiredFor.join(', ')}
              </div>
            </div>
          ))}
        </section>

        {/* Delegate Task + Approvals */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3">
            <div className="text-xs font-semibold text-black dark:text-white">Delegate Engineering Task</div>
            <div className="grid grid-cols-[160px_1fr] gap-2">
              <select
                value={selectedAgent}
                onChange={(e) => setSelectedAgent(e.target.value)}
                className="h-8 px-2 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
              <input
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Task title"
                className="h-8 px-2.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
              />
            </div>
            <textarea
              rows={2}
              value={taskDesc}
              onChange={(e) => setTaskDesc(e.target.value)}
              placeholder="Scope, files, or acceptance criteria..."
              className="w-full p-2.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
            />
            <button
              type="button"
              onClick={() => void delegateTask()}
              className="w-full h-8 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus size={13} /> Queue Task
            </button>
            <div className="space-y-2 pt-2">
              {tasks.length === 0 ? (
                <div className="text-[11px] text-neutral-500">No tasks queued yet.</div>
              ) : (
                tasks.map((t) => (
                  <div key={t.id} className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-black dark:text-white truncate">{t.title}</div>
                      <div className="text-[10.5px] font-mono text-neutral-500">{t.agentId} · {t.status}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3">
            <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-1.5">
              <ShieldAlert size={14} /> Human Approval Checkpoints
            </div>
            {approvals.length === 0 ? (
              <div className="text-xs text-neutral-500 py-4">
                No pending approval requests. Consequential operations (production deploy, DB migrations, env mutations, destructive deletes) queue here for sign-off.
              </div>
            ) : (
              <div className="space-y-2">
                {approvals.map((a) => (
                  <div key={a.id} className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono text-black dark:text-white">{a.tool}</span>
                      <span className="text-[10px] font-mono text-neutral-500">{a.riskLevel} · {a.status}</span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400">{a.summary}</p>
                    {a.status === 'pending' && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void resolveApproval(a.id, 'approved')}
                          className="px-2.5 py-1 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check size={11} /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void resolveApproval(a.id, 'denied')}
                          className="px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X size={11} /> Deny
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
