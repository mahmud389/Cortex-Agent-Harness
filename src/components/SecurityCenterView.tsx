import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';

interface SecurityReport {
  scanned_at: string;
  secret_exposure_scan: {
    files_scanned: number;
    findings_count: number;
    findings: Array<{ file: string; line: number; pattern: string; severity: string }>;
    redaction_guarantee: string;
  };
  environment_audit: {
    total_vars: number;
    configured_vars: number;
    missing_required: string[];
    variables: Array<{ key: string; configured: boolean; required: boolean; category: string; note: string }>;
  };
  configuration_checks: Array<{ check: string; ok: boolean }>;
  approval_policies: Array<{ boundary: string; label: string; requiresApproval: boolean; riskLevel: string; description: string }>;
}

export function SecurityCenterView() {
  const [report, setReport] = useState<SecurityReport | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch('/api/v4/security');
      if (resp.ok) setReport((await resp.json()) as SecurityReport);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 pb-10">
        <header className="flex items-start justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-white flex items-center gap-2">
              <ShieldCheck size={20} /> Security Center
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              Secret-free source scanning, environment availability audit, and approval boundaries. Secret values are never displayed or returned.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] text-xs text-black dark:text-white cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Rescan
          </button>
        </header>

        {report && (
          <>
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4">
                <div className="text-[11px] text-neutral-500">Secret Scan Findings</div>
                <div className="text-2xl font-semibold text-black dark:text-white mt-1 tabular-nums">
                  {report.secret_exposure_scan.findings_count}
                </div>
                <div className="text-[11px] font-mono text-neutral-500 mt-1">
                  {report.secret_exposure_scan.files_scanned} source files scanned
                </div>
              </div>
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4">
                <div className="text-[11px] text-neutral-500">Environment Readiness</div>
                <div className="text-2xl font-semibold text-black dark:text-white mt-1 tabular-nums">
                  {report.environment_audit.configured_vars}/{report.environment_audit.total_vars}
                </div>
                <div className="text-[11px] font-mono text-neutral-500 mt-1">
                  {report.environment_audit.missing_required.length} required unset
                </div>
              </div>
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4">
                <div className="text-[11px] text-neutral-500">Approval Boundaries</div>
                <div className="text-2xl font-semibold text-black dark:text-white mt-1 tabular-nums">
                  {report.approval_policies.filter((p) => p.requiresApproval).length}/{report.approval_policies.length}
                </div>
                <div className="text-[11px] font-mono text-neutral-500 mt-1">require human sign-off</div>
              </div>
            </section>

            {/* Config Checks */}
            <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
              <div className="text-xs font-semibold text-black dark:text-white">Verified Safeguards</div>
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {report.configuration_checks.map((c) => (
                  <div key={c.check} className="py-2 flex items-center justify-between text-xs">
                    <span className="text-neutral-700 dark:text-neutral-300">{c.check}</span>
                    {c.ok ? (
                      <CheckCircle2 size={14} className="text-black dark:text-white" />
                    ) : (
                      <ShieldAlert size={14} className="text-neutral-500" />
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Approval Policies */}
            <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
              <div className="text-xs font-semibold text-black dark:text-white">Approval Boundary Policies</div>
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {report.approval_policies.map((p) => (
                  <div key={p.boundary} className="py-2.5 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-black dark:text-white">{p.label}</div>
                      <div className="text-[11px] text-neutral-500 mt-0.5">{p.description}</div>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-neutral-600 dark:text-neutral-300 shrink-0">
                      {p.requiresApproval ? `approval · ${p.riskLevel}` : p.riskLevel}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Env Variables (keys & booleans only) */}
            <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
              <div className="text-xs font-semibold text-black dark:text-white">Environment Keys (Values Never Exposed)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {report.environment_audit.variables.map((v) => (
                  <div key={v.key} className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-black dark:text-white truncate">{v.key}</span>
                    <span className="text-[10.5px] font-mono text-neutral-500 shrink-0">
                      {v.configured ? 'set' : v.required ? 'missing' : 'optional'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
