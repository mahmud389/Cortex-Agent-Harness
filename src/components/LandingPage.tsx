import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Code2,
  KeyRound,
  Layers,
  Lock,
  Menu,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { CortexLogo } from './CortexLogo';
import { McpIcon } from './McpIcon';
import type { AppView, McpServerItem } from '../types/cortex';

interface LandingPageProps {
  mcps: McpServerItem[];
  onSignInWithGoogle: (targetView?: AppView) => Promise<void>;
  signingIn?: boolean;
  authError?: string | null;
  isDark: boolean;
  onToggleTheme: () => void;
}

const CLIENTS = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    sub: 'Gemini CLI & Web Connectors',
    note: 'Full access to all 16 MCP servers with auto-refreshing OAuth 2.1 tokens.',
  },
  {
    id: 'chatgpt',
    name: 'OpenAI ChatGPT',
    sub: 'Custom MCP Actions & Desktop',
    note: 'Switch seamlessly from Gemini without losing workspace files or context.',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    sub: 'Claude Desktop & Web MCP',
    note: 'Full OAuth 2.1 + PKCE S256 authorization bound to your Cortex account.',
  },
  {
    id: 'pkce',
    name: 'Any PKCE Client',
    sub: 'Standard MCP HTTP Gateway',
    note: 'Connect Cursor, Windsurf, or custom agents directly to /api/mcp.',
  },
];

const CATALOG_TABS = ['All Apps', 'Apps & Hosting', 'Code & Deploy', 'Workspace Core', 'Data & Edge'];

export function LandingPage({
  mcps,
  onSignInWithGoogle,
  signingIn = false,
  authError = null,
  isDark,
  onToggleTheme,
}: LandingPageProps) {
  const [selectedClient, setSelectedClient] = useState('gemini');
  const [catalogFilter, setCatalogFilter] = useState('All Apps');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const endpointUrl = `${window.location.origin}/api/mcp`;

  const clientObj = CLIENTS.find((c) => c.id === selectedClient) || CLIENTS[0];

  const filteredMcps = useMemo(() => {
    if (catalogFilter === 'All Apps') return mcps;
    return mcps.filter((m) => m.category === catalogFilter);
  }, [mcps, catalogFilter]);

  return (
    <div className="min-h-screen bg-white dark:bg-black text-black dark:text-[#ededed]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-neutral-200 dark:border-neutral-800 bg-white/85 dark:bg-black/85 backdrop-blur-md">
        <div className="max-w-5xl mx-auto h-16 px-5 flex items-center justify-between gap-4 sm:gap-8">
          <a href="#top" className="whitespace-nowrap shrink-0 flex items-center" aria-label="AIRCIMPco — Cortex Agent Harness">
            <CortexLogo
              size="sm"
              variant="lockup"
              productLabel="Cortex Agent Harness"
              productLabelClassName="hidden sm:inline-flex"
            />
          </a>

          <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-neutral-500 dark:text-neutral-400">
            <a href="#why-cortex" className="hover:text-black dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Why Cortex
            </a>
            <a href="#pkce-flow" className="hover:text-black dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              PKCE Auth Flow
            </a>
            <a href="#mcp-hub" className="hover:text-black dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Connected MCP Hub
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              className="w-8 h-8 rounded-md border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer transition-colors"
              aria-label="Toggle theme"
            >
              {isDark ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <button
              type="button"
              onClick={() => void onSignInWithGoogle('hub')}
              disabled={signingIn}
              className="hidden sm:inline-flex items-center justify-center h-8 px-4 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 disabled:opacity-60 text-white dark:text-black text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {signingIn ? 'Signing in...' : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden w-8 h-8 rounded-md border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-300 cursor-pointer"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black px-5 py-3 space-y-2">
            <a
              href="#why-cortex"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm text-neutral-600 dark:text-neutral-300"
            >
              Why Cortex
            </a>
            <a
              href="#pkce-flow"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm text-neutral-600 dark:text-neutral-300"
            >
              PKCE Auth Flow
            </a>
            <a
              href="#mcp-hub"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm text-neutral-600 dark:text-neutral-300"
            >
              Connected MCP Hub
            </a>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                void onSignInWithGoogle('hub');
              }}
              disabled={signingIn}
              className="w-full mt-2 h-10 rounded-md bg-black dark:bg-white text-white dark:text-black text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          </div>
        )}
      </header>

      <main id="top" className="vercel-grid-bg">
        <div className="max-w-5xl mx-auto px-5 py-14 sm:py-24 space-y-24">
          {/* Hero */}
          <section className="space-y-10">
            <div className="max-w-3xl space-y-6">
              <p className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
                Cortex · Model Context Protocol Gateway
              </p>
              <h1 className="text-4xl sm:text-6xl font-semibold tracking-[-0.04em] leading-[1.06] text-black dark:text-white text-balance">
                Free MCP infrastructure for every AI agent. Zero AI brain paywall.
              </h1>
              <p className="text-base text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-2xl">
                Connect any AI agent to 16 production development MCP servers—GitHub, Vercel, Chromium browser inspection, terminal execution, databases, and full app builders—with OAuth 2.1 + PKCE S256 verification and automatic token refresh.
              </p>

              {authError && (
                <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3.5 py-2 text-xs text-black dark:text-white max-w-lg">
                  {authError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void onSignInWithGoogle('hub')}
                  disabled={signingIn}
                  className="h-11 px-5 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 disabled:opacity-60 text-white dark:text-black text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  {signingIn ? 'Signing in with Google...' : 'Launch Control Panel'}
                  <ArrowRight size={15} />
                </button>
                <a
                  href="#mcp-hub"
                  className="h-11 px-5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-sm font-medium text-black dark:text-white inline-flex items-center transition-colors"
                >
                  Browse 16 Connected Apps
                </a>
              </div>
            </div>

            {/* 3-Column Metrics */}
            <div className="grid grid-cols-3 gap-8 max-w-lg pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <div className="pt-5">
                <div className="text-2xl font-semibold tracking-tight text-black dark:text-white tabular-nums">$0</div>
                <div className="text-xs text-neutral-500 mt-0.5">Free for everyone</div>
              </div>
              <div className="pt-5">
                <div className="text-2xl font-semibold tracking-tight text-black dark:text-white tabular-nums">16</div>
                <div className="text-xs text-neutral-500 mt-0.5">Built-in MCP servers</div>
              </div>
              <div className="pt-5">
                <div className="text-2xl font-semibold tracking-tight text-black dark:text-white font-mono">PKCE</div>
                <div className="text-xs text-neutral-500 mt-0.5">Auto-refreshing OAuth</div>
              </div>
            </div>

            {/* Interactive Quota-Switch Preview */}
            <div className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-black dark:text-white">
                    Interactive Quota-Switch Preview
                  </div>
                  <div className="text-xs text-neutral-500">
                    Select an AI client to inspect how Cortex binds over OAuth 2.1 + PKCE
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-neutral-700 dark:text-neutral-300">
                  <ShieldCheck size={13} />
                  Free Tier Ready
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {CLIENTS.map((c) => {
                  const active = selectedClient === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedClient(c.id)}
                      className={`h-10 px-3 rounded-md border text-xs font-medium text-left flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-black dark:bg-white border-black dark:border-white text-white dark:text-black'
                          : 'bg-[#fafafa] dark:bg-black border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-neutral-400 dark:hover:border-neutral-600 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      <span className="truncate">{c.name}</span>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-black dark:text-white">
                      {clientObj.name}
                    </div>
                    <div className="text-[11px] text-neutral-500">{clientObj.sub}</div>
                  </div>
                  <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                    S256 PKCE · Refresh Token
                  </span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400">{clientObj.note}</p>
                <div className="rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 px-3 py-2">
                  <div className="text-[10px] font-mono text-neutral-500 mb-0.5">MCP Endpoint</div>
                  <code className="text-xs font-mono text-black dark:text-[#ededed] break-all">
                    {endpointUrl}
                  </code>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-2.5">
                  <span>Connected MCP Hub Apps</span>
                  <span className="font-mono tabular-nums">{mcps.length} servers</span>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                  {mcps.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => void onSignInWithGoogle('hub')}
                      title={m.name}
                      className="h-12 rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <McpIcon id={m.id} size={16} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Why Cortex */}
          <section id="why-cortex" className="space-y-8">
            <div className="max-w-2xl">
              <p className="text-xs font-mono text-neutral-500 mb-2">Why developers choose Cortex</p>
              <h2 className="text-3xl font-semibold tracking-tight text-black dark:text-white text-balance">
                Keep your tools and projects even when an AI provider throttles your quota.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden divide-y md:divide-y-0 md:grid-flow-row bg-white dark:bg-[#0a0a0a]">
              {[
                {
                  num: '01. Zero AI Brain Paywall',
                  title: 'Bring the AI you have quota for',
                  desc: 'Connect Gemini, ChatGPT, Claude, Cursor, or any custom PKCE client to the exact same 16 MCP integrations without renting a bundled model wrapper.',
                  icon: RefreshCw,
                },
                {
                  num: '02. Persistent OAuth 2.1',
                  title: 'PKCE S256 with automatic refresh',
                  desc: 'Every external AI host authenticates with RFC 7636 S256 PKCE verification and 30-day access + 90-day refresh tokens that silently rotate GitHub credentials.',
                  icon: KeyRound,
                },
                {
                  num: '03. Ship Real Apps',
                  title: 'Live GitHub & Vercel deployments',
                  desc: 'Create repositories, push code, resolve numeric repoIds automatically, and ship preview or production deployments on Vercel without manual glue.',
                  icon: Code2,
                },
                {
                  num: '04. Real Chromium Engine',
                  title: 'Headless browser QA, terminal, and memory',
                  desc: 'Give every connected AI live Playwright + Chromium inspection, PNG screenshots, WebM recordings, workspace files, and shared cross-session memory.',
                  icon: Terminal,
                },
              ].map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.num}
                    className={`p-6 space-y-2.5 ${
                      idx % 2 === 1 ? 'md:border-l border-neutral-200 dark:border-neutral-800' : ''
                    } ${idx >= 2 ? 'md:border-t border-neutral-200 dark:border-neutral-800' : ''}`}
                  >
                    <div className="flex items-center justify-between text-neutral-500">
                      <span className="text-[11px] font-mono">{item.num}</span>
                      <Icon size={16} className="text-black dark:text-white" />
                    </div>
                    <h3 className="text-base font-semibold tracking-tight text-black dark:text-white">
                      {item.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 3-Step Flow */}
          <section id="pkce-flow" className="space-y-6">
            <div>
              <p className="text-xs font-mono text-neutral-500 mb-2">Seamless AI Continuity</p>
              <h2 className="text-3xl font-semibold tracking-tight text-black dark:text-white">
                Out of quota? Switch AIs in 3 steps without losing progress.
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                {
                  step: 'Step 01',
                  title: 'Open your Cortex Panel',
                  desc: 'Access your personal MCP control plane, saved apps, and 16 connected MCP servers.',
                  icon: Lock,
                },
                {
                  step: 'Step 02',
                  title: 'Connect via PKCE',
                  desc: 'Add /api/mcp to Gemini, ChatGPT, or Claude and approve scopes via OAuth 2.1 S256.',
                  icon: KeyRound,
                },
                {
                  step: 'Step 03',
                  title: 'Switch Anytime',
                  desc: 'Authorize another AI host and continue the exact same workspace and verification state.',
                  icon: Layers,
                },
              ].map((s) => {
                const Icon = s.icon;
                return (
                  <div
                    key={s.step}
                    className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-neutral-500 text-xs font-mono">
                      <span>{s.step}</span>
                      <Icon size={14} className="text-black dark:text-white" />
                    </div>
                    <h3 className="text-sm font-semibold text-black dark:text-white">{s.title}</h3>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">{s.desc}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 16 MCP Catalog */}
          <section id="mcp-hub" className="space-y-5">
            <div>
              <p className="text-xs font-mono text-neutral-500 mb-2">Connected MCP Hub Catalog</p>
              <h2 className="text-3xl font-semibold tracking-tight text-black dark:text-white">
                16 MCP apps ready the moment you launch
              </h2>
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-md bg-neutral-100 dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800">
              {CATALOG_TABS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setCatalogFilter(tab)}
                  className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    catalogFilter === tab
                      ? 'bg-white dark:bg-white text-black shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredMcps.map((m) => (
                <div
                  key={m.id}
                  className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <McpIcon id={m.id} size={18} />
                    <div>
                      <div className="text-sm font-semibold text-black dark:text-white">
                        {m.name}
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        {m.category}
                        {m.isPrimary ? ' · Primary' : ''}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    {m.description}
                  </p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-neutral-500">
                    {m.sampleTools.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Bottom CTA */}
          <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-8 sm:p-10 space-y-5">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-black dark:text-white">
              Open your free Cortex MCP development panel
            </h2>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-xl">
              Manage all 16 external MCP integrations, approve OAuth 2.1 + PKCE consent requests, verify GitHub and Vercel connections, and test /api/mcp tool calls.
            </p>
            <div className="flex flex-wrap items-center gap-5 text-xs text-neutral-600 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5"><Check size={13} className="text-black dark:text-white" /> Free for everyone</span>
              <span className="inline-flex items-center gap-1.5"><Check size={13} className="text-black dark:text-white" /> 16 MCP servers included</span>
              <span className="inline-flex items-center gap-1.5"><Check size={13} className="text-black dark:text-white" /> Auto-refreshing OAuth 2.1</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => void onSignInWithGoogle('oauth')}
                disabled={signingIn}
                className="h-10 px-4 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-xs font-medium text-black dark:text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
              >
                <KeyRound size={13} />
                OAuth 2.0 Center
              </button>
              <button
                type="button"
                onClick={() => void onSignInWithGoogle('hub')}
                disabled={signingIn}
                className="h-10 px-5 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
              >
                {signingIn ? 'Signing in...' : 'Sign in with Google'}
                <ArrowRight size={13} />
              </button>
            </div>
          </section>
        </div>
      </main>

      {/* Official AIRCIMPco Corporate Footer */}
      <footer className="border-t border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#050505]">
        <div className="max-w-5xl mx-auto px-5 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <CortexLogo size="md" variant="lockup" productLabel="Cortex Agent Harness" />
            <p className="text-[11px] text-neutral-500">
              © {new Date().getFullYear()} AIRCIMPco. All rights reserved. Cortex Agent Harness is an AIRCIMPco technology product.
            </p>
          </div>
          <nav className="flex flex-wrap items-center gap-5 text-xs text-neutral-500 dark:text-neutral-400">
            <a href="#why-cortex" className="hover:text-black dark:hover:text-white transition-colors">
              Why Cortex
            </a>
            <a href="#pkce-flow" className="hover:text-black dark:hover:text-white transition-colors">
              PKCE Auth Flow
            </a>
            <a href="#mcp-hub" className="hover:text-black dark:hover:text-white transition-colors">
              Connected MCP Hub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
