import { useCallback, useEffect, useState } from 'react';
import { Camera, Eye, Globe, KeyRound, Monitor, Play, Server, Smartphone, Tablet } from 'lucide-react';
import { callMcpTool } from '../lib/mcpClient';
import { useFirebaseAuth } from '../context/FirebaseContext';
import { saveUserSecret } from '../lib/firestoreSync';

export function BrowserLabView() {
  const { user, getFreshIdToken } = useFirebaseAuth();
  const [url, setUrl] = useState('https://example.com');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [busy, setBusy] = useState<string | null>(null);
  const [visualPreview, setVisualPreview] = useState(true);
  const [vmConfigured, setVmConfigured] = useState(false);
  const [vmName, setVmName] = useState<string | null>(null);
  const [showVmKeyForm, setShowVmKeyForm] = useState(false);
  const [vmKeyInput, setVmKeyInput] = useState('');
  const [vmKeySaving, setVmKeySaving] = useState(false);
  const [vmError, setVmError] = useState<string | null>(null);
  const [result, setResult] = useState<{ tool: string; ok: boolean; data: unknown } | null>(null);

  const dims =
    viewport === 'desktop'
      ? { width: 1280, height: 800 }
      : viewport === 'tablet'
        ? { width: 768, height: 1024 }
        : { width: 390, height: 844 };

  const checkVmStatus = useCallback(async () => {
    try {
      const token = await getFreshIdToken();
      const resp = await fetch('/api/instabox/status', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = (await resp.json()) as {
        configured?: boolean;
        machines?: Array<{ id: string; name?: string; state?: string }>;
      };
      setVmConfigured(Boolean(data.configured));
      const running = data.machines?.find((m) => m.state === 'running') || data.machines?.[0];
      setVmName(running?.name || running?.id || null);
    } catch {
      // ignore
    }
  }, [getFreshIdToken]);

  useEffect(() => {
    void checkVmStatus();
  }, [checkVmStatus]);

  const handleSaveVmKey = async () => {
    const clean = vmKeyInput.trim();
    if (!clean) return;
    setVmKeySaving(true);
    setVmError(null);
    try {
      const token = await getFreshIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const resp = await fetch('/api/connections/providers/instabox', {
        method: 'POST',
        headers,
        body: JSON.stringify({ token: clean }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setVmError(data.error || 'Could not validate InstaBox API key.');
        return;
      }
      if (user) {
        void saveUserSecret(user.uid, 'instabox', clean);
      }
      setVmKeyInput('');
      setShowVmKeyForm(false);
      await checkVmStatus();
    } finally {
      setVmKeySaving(false);
    }
  };

  const runTool = async (tool: string, args: Record<string, unknown>) => {
    setBusy(tool);
    try {
      const res = await callMcpTool(tool, args);
      setResult({ tool, ok: !res.isError, data: res.data });
    } catch (err) {
      setResult({ tool, ok: false, data: { error: err instanceof Error ? err.message : 'Request failed' } });
    } finally {
      setBusy(null);
    }
  };

  const resultRecord =
    result?.data && typeof result.data === 'object' ? (result.data as Record<string, unknown>) : null;
  const previewSrc =
    (typeof resultRecord?.['screenshot_data_url'] === 'string' && resultRecord['screenshot_data_url']) ||
    (typeof resultRecord?.['data_url'] === 'string' &&
      String(resultRecord['data_url']).startsWith('data:image/') &&
      resultRecord['data_url']) ||
    (Array.isArray(resultRecord?.['screenshots']) &&
    typeof (resultRecord['screenshots'][0] as { data_url?: string } | undefined)?.data_url === 'string'
      ? (resultRecord['screenshots'][0] as { data_url: string }).data_url
      : null);

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-5 pb-10">
        <header className="border-b border-neutral-200 dark:border-neutral-800 pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-white flex items-center gap-2">
              <Globe size={20} /> Browser Lab (RFAU 2.0)
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              Runs live Chromium CDP &amp; Playwright inspection inside your connected InstaBox VM through /api/mcp with SSRF protection.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-black dark:text-neutral-200">
              <Server size={11} />
              {vmConfigured ? `VM Chromium (${vmName || 'Connected'})` : 'Container Fallback'}
            </span>
            {!vmConfigured && (
              <button
                type="button"
                onClick={() => setShowVmKeyForm((v) => !v)}
                className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-black dark:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <KeyRound size={11} /> Connect VM Key
              </button>
            )}
            <button
              type="button"
              onClick={() => setVisualPreview((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                visualPreview
                  ? 'bg-black dark:bg-white text-white dark:text-black'
                  : 'border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              <Eye size={11} /> Visual Preview
            </button>
          </div>
        </header>

        {showVmKeyForm && !vmConfigured && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveVmKey();
            }}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-3 flex flex-col sm:flex-row gap-2"
          >
            <input
              type="password"
              value={vmKeyInput}
              onChange={(e) => setVmKeyInput(e.target.value)}
              placeholder="Paste personal ibk_... InstaBox API key to run Chromium directly inside your VM..."
              autoComplete="off"
              className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={vmKeySaving || !vmKeyInput.trim()}
              className="h-9 px-4 rounded-lg bg-black dark:bg-white text-white dark:text-black text-xs font-medium disabled:opacity-50 cursor-pointer shrink-0"
            >
              {vmKeySaving ? 'Verifying...' : 'Connect VM'}
            </button>
            {vmError && <div className="text-xs text-red-600 dark:text-red-400 self-center">{vmError}</div>}
          </form>
        )}

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-white"
            />
            <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black p-0.5 shrink-0">
              {[
                { id: 'desktop' as const, label: 'Desktop', icon: Monitor },
                { id: 'tablet' as const, label: 'Tablet', icon: Tablet },
                { id: 'mobile' as const, label: 'Mobile', icon: Smartphone },
              ].map((v) => {
                const Icon = v.icon;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setViewport(v.id)}
                    className={`px-2.5 py-1 rounded-md text-xs inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      viewport === v.id
                        ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                        : 'text-neutral-500'
                    }`}
                  >
                    <Icon size={12} /> {v.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void runTool('playwright_navigate_and_inspect', {
                  url,
                  ...dims,
                  capture_screenshot: visualPreview,
                })
              }
              className="px-3 py-1.5 rounded-lg bg-black dark:bg-white text-white dark:text-black text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Play size={12} /> {busy === 'playwright_navigate_and_inspect' ? 'Inspecting...' : 'Navigate & Inspect'}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runTool('playwright_capture_screenshot', { url, ...dims })}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-black dark:text-white text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Camera size={12} /> {busy === 'playwright_capture_screenshot' ? 'Capturing...' : 'Capture Screenshot'}
            </button>
            {[
              { label: 'DOM', tool: 'inspect_rendered_dom' },
              { label: 'Accessibility', tool: 'inspect_page_accessibility' },
              { label: 'Console', tool: 'capture_console_events' },
              { label: 'Failed Network', tool: 'inspect_failed_requests' },
              { label: 'Responsive Audit', tool: 'test_responsive_layout' },
              { label: 'Performance', tool: 'inspect_page_performance' },
            ].map((action) => (
              <button
                key={action.tool}
                type="button"
                disabled={busy !== null}
                onClick={() => void runTool(action.tool, { url, ...dims })}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black hover:border-black dark:hover:border-white text-xs text-neutral-700 dark:text-neutral-200 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {busy === action.tool ? 'Running...' : action.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 min-h-[260px] space-y-4">
          <div className="flex items-center justify-between text-[11px] font-mono text-neutral-500">
            <span>{result ? `Tool: ${result.tool}` : 'Inspection output'}</span>
            <span>{result ? (result.ok ? 'OK' : 'ERROR') : `${dims.width}×${dims.height}`}</span>
          </div>
          {visualPreview && previewSrc && (
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-black overflow-hidden">
              <img
                src={previewSrc}
                alt={`Rendered preview of ${url}`}
                className="w-full max-h-[420px] object-contain block"
              />
            </div>
          )}
          {!result ? (
            <div className="text-xs text-neutral-500 py-12 text-center">
              Enter a public URL and run a live VM Chromium inspection action above.
            </div>
          ) : (
            <pre className="text-[11px] font-mono text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap break-words max-h-[420px] overflow-y-auto bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              {JSON.stringify(
                resultRecord
                  ? {
                      ...resultRecord,
                      ...(resultRecord['data_url'] ? { data_url: '[omitted image payload — rendered above]' } : {}),
                      ...(resultRecord['screenshot_data_url']
                        ? { screenshot_data_url: '[omitted image payload — rendered above]' }
                        : {}),
                    }
                  : result.data,
                null,
                2,
              )}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
