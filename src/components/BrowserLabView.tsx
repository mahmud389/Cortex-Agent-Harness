import { useState } from 'react';
import { Camera, Globe, Monitor, Play, Smartphone, Tablet } from 'lucide-react';
import { callMcpTool } from '../lib/mcpClient';

export function BrowserLabView() {
  const [url, setUrl] = useState('https://example.com');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ tool: string; ok: boolean; data: unknown } | null>(null);

  const dims =
    viewport === 'desktop'
      ? { width: 1280, height: 800 }
      : viewport === 'tablet'
        ? { width: 768, height: 1024 }
        : { width: 390, height: 844 };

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

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-5 pb-10">
        <header className="border-b border-neutral-200 dark:border-neutral-800 pb-5">
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-white flex items-center gap-2">
            <Globe size={20} /> Browser Lab (RFAU 2.0)
          </h1>
          <p className="text-xs text-neutral-500 mt-1">
            Dispatches live Playwright + Chromium inspection tools through /api/mcp with SSRF protection and isolated browser sessions.
          </p>
        </header>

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
              onClick={() => void runTool('playwright_navigate_and_inspect', { url, ...dims })}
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
                onClick={() => void runTool(action.tool, { url })}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black hover:border-black dark:hover:border-white text-xs text-neutral-700 dark:text-neutral-200 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {busy === action.tool ? 'Running...' : action.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 min-h-[260px]">
          <div className="flex items-center justify-between text-[11px] font-mono text-neutral-500 mb-3">
            <span>{result ? `Tool: ${result.tool}` : 'Inspection output'}</span>
            <span>{result ? (result.ok ? 'OK' : 'ERROR') : `${dims.width}×${dims.height}`}</span>
          </div>
          {!result ? (
            <div className="text-xs text-neutral-500 py-12 text-center">
              Enter a public URL and run a real Chromium inspection action above.
            </div>
          ) : (
            <pre className="text-[11px] font-mono text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap break-words max-h-[480px] overflow-y-auto bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              {JSON.stringify(result.data, null, 2)}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
