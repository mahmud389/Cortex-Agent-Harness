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
    note: 'Free tier or Gemini Pro quota active — full access to all 16 MCP servers.',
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
    <div className="min-h-screen bg-[#f8fafc] dark:bg-[#0b0c12] text-slate-900 dark:text-slate-100">
      {/* Top Bar (Strict 3-Zone Contract + Mobile Menu) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-[#1c2032] bg-[#f8fafc]/90 dark:bg-[#0b0c12]/90 backdrop-blur-md">
        <div className="max-w-5xl mx-auto h-16 px-5 flex items-center justify-between gap-4 sm:gap-8">
          <a href="#top" className="whitespace-nowrap shrink-0">
            <CortexLogo size="sm" />
          </a>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-500 dark:text-slate-400">
            <a href="#why-cortex" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Why Cortex
            </a>
            <a href="#pkce-flow" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              PKCE Auth Flow
            </a>
            <a href="#mcp-hub" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Connected MCP Hub
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#24283d] flex items-center justify-center text-slate-500 hover:text-slate-100 cursor-pointer"
              aria-label="Toggle theme"
            >
              {isDark ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <button
              type="button"
              onClick={() => void onSignInWithGoogle('hub')}
              disabled={signingIn}
              className="hidden sm:inline-flex items-center justify-center h-8 px-4 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {signingIn ? 'Signing in...' : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden w-8 h-8 rounded-lg border border-slate-200 dark:border-[#24283d] flex items-center justify-center text-slate-500 dark:text-slate-300 cursor-pointer"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
          </div>
        </div>

        {/* Mobile Minimizable Menu */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-[#1c2032] bg-[#f8fafc] dark:bg-[#0e1018] px-5 py-3 space-y-2">
            <a
              href="#why-cortex"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm text-slate-600 dark:text-slate-300"
            >
              Why Cortex
            </a>
            <a
              href="#pkce-flow"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm text-slate-600 dark:text-slate-300"
            >
              PKCE Auth Flow
            </a>
            <a
              href="#mcp-hub"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm text-slate-600 dark:text-slate-300"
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
              className="w-full mt-2 h-10 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] text-white text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          </div>
        )}
      </header>

      <main id="top" className="max-w-5xl mx-auto px-5 py-12 sm:py-20 space-y-20">
        {/* Hero */}
        <section className="space-y-8">
          <div className="max-w-3xl space-y-5">
            <p className="font-mono text-xs text-[#8b7cf6] dark:text-[#a79bfa]">
              Cortex | The Development Model Context Protocol Panel of AI Agents
            </p>
            <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.12] text-slate-900 dark:text-white text-balance">
              Free MCP infrastructure for every AI agent. Zero AI brain paywall.
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
              Connect any AI agent to 16 production development MCP servers—GitHub, Vercel, browser inspection, terminal execution, databases, and full app builders—with Firebase Auth &amp; OAuth 2.1 + PKCE S256 verification.
            </p>

            {authError && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2 text-xs text-rose-300 max-w-lg">
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => void onSignInWithGoogle('hub')}
                disabled={signingIn}
                className="h-11 px-5 rounded-xl bg-[#8b7cf6] hover:bg-[#9c8ffa] disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                {signingIn ? 'Signing in with Google...' : 'Sign in with Google to Launch Panel'}
                <ArrowRight size={15} />
              </button>
              <a
                href="#mcp-hub"
                className="h-11 px-5 rounded-xl bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#252a40] text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center hover:border-[#8b7cf6]/50 transition-colors"
              >
                Browse 16 Connected Apps
              </a>
            </div>
          </div>

          {/* 3-Column Metrics */}
          <div className="grid grid-cols-3 gap-6 max-w-xl pt-2">
            <div>
              <div className="text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">$0</div>
              <div className="text-xs text-slate-500 mt-0.5">Free for everyone</div>
            </div>
            <div>
              <div className="text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">16</div>
              <div className="text-xs text-slate-500 mt-0.5">Built-in MCP servers</div>
            </div>
            <div>
              <div className="text-2xl font-semibold text-slate-900 dark:text-white font-mono">PKCE</div>
              <div className="text-xs text-slate-500 mt-0.5">OAuth 2.1 AI handoff</div>
            </div>
          </div>

          {/* Interactive Quota-Switch Preview */}
          <div className="rounded-2xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#22263b] p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Interactive Quota-Switch Preview
                </div>
                <div className="text-[11px] text-slate-500">
                  Select an AI client to see how Cortex rebinds over PKCE
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-400">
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
                    className={`h-10 px-3 rounded-lg border text-xs font-medium text-left flex items-center gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#8b7cf6]/15 border-[#8b7cf6] text-white'
                        : 'bg-slate-50 dark:bg-[#151827] border-slate-200 dark:border-[#24283e] text-slate-500 hover:text-slate-200'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-[#8b7cf6] shrink-0" />
                    <span className="truncate">{c.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-[#0c0e16] border border-slate-200 dark:border-[#202438] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {clientObj.name}
                  </div>
                  <div className="text-[11px] text-slate-500">{clientObj.sub}</div>
                </div>
                <span className="text-[11px] font-mono text-[#a79bfa]">S256 PKCE</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{clientObj.note}</p>
              <div className="rounded-lg bg-white dark:bg-[#121521] border border-slate-200 dark:border-[#24283d] px-3 py-2">
                <div className="text-[10px] font-mono text-slate-500 mb-0.5">MCP ENDPOINT</div>
                <code className="text-xs font-mono text-slate-800 dark:text-slate-200 break-all">
                  {endpointUrl}
                </code>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 mb-2">
                <span>Connected MCP Hub Apps</span>
                <span className="font-mono tabular-nums">{mcps.length} active servers</span>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                {mcps.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void onSignInWithGoogle('hub')}
                    title={m.name}
                    className="h-11 rounded-lg bg-slate-50 dark:bg-[#151827] border border-slate-200 dark:border-[#22263a] hover:border-[#8b7cf6]/60 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <McpIcon id={m.id} size={16} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Why Cortex */}
        <section id="why-cortex" className="space-y-6">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-[#8b7cf6] mb-1.5">Why developers choose Cortex</p>
            <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
              Keep your tools and projects even when an AI provider throttles your quota.
            </h2>
          </div>

          <div className="space-y-3">
            {[
              {
                num: '01. Zero AI Brain Paywall',
                title: 'You bring the AI you have quota for—Cortex supplies the tools',
                desc: 'Connect Gemini, ChatGPT, Claude, Cursor, or any custom PKCE client to the exact same 16 MCP integrations without renting a bundled model wrapper.',
                icon: RefreshCw,
              },
              {
                num: '02. PKCE Authentication',
                title: 'OAuth 2.1 + S256 Explicit Consent',
                desc: 'Every external AI host authenticates with RFC 7636 S256 PKCE verification and explicit user scope approval before tokens or sessions are issued.',
                icon: KeyRound,
              },
              {
                num: '03. Ship Real Apps',
                title: 'GitHub PKCE push & Vercel Client ID verification',
                desc: 'Verify GitHub PKCE sessions and Vercel Client ID configuration before allowing authenticated repository pushes or deployments.',
                icon: Code2,
              },
              {
                num: '04. Sandboxed Dev Toolkit',
                title: 'Terminal, filesystem, browser QA, and shared memory graph',
                desc: 'Give every connected AI structured access to workspace files, diagnostics, and persistent cross-session memory.',
                icon: Terminal,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.num}
                  className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-5 flex items-start justify-between gap-4"
                >
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="text-[11px] font-mono text-[#a79bfa]">{item.num}</div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                  <Icon size={18} className="text-[#8b7cf6] shrink-0 mt-1" />
                </div>
              );
            })}
          </div>
        </section>

        {/* 3-Step Flow */}
        <section id="pkce-flow" className="space-y-6">
          <div>
            <p className="text-xs font-medium text-[#8b7cf6] mb-1.5">Seamless AI Continuity</p>
            <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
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
                  className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-5 space-y-2"
                >
                  <div className="flex items-center justify-between text-[#a79bfa] text-xs font-mono">
                    <span>{s.step}</span>
                    <Icon size={14} />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{s.title}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{s.desc}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* 16 MCP Catalog */}
        <section id="mcp-hub" className="space-y-5">
          <div>
            <p className="text-xs font-medium text-[#8b7cf6] mb-1.5">Connected MCP Hub Catalog</p>
            <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
              16 MCP apps ready the moment you launch
            </h2>
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#131622] border border-slate-200 dark:border-[#22263b]">
            {CATALOG_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCatalogFilter(tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  catalogFilter === tab
                    ? 'bg-white dark:bg-[#1d2133] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-200'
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
                className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-5 space-y-3"
              >
                <div className="flex items-center gap-3">
                  <McpIcon id={m.id} size={18} />
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {m.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {m.category}
                      {m.isPrimary ? ' · Primary' : ''}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {m.description}
                </p>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500">
                  {m.sampleTools.map((t) => (
                    <span key={t}>{t}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="rounded-2xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#22263b] p-8 space-y-4">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Open your free Cortex MCP development panel
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-xl">
            Manage all 16 external MCP integrations, approve OAuth 2.1 + PKCE consent requests, verify GitHub and Vercel connections, and test /api/mcp tool calls.
          </p>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-emerald-400">
            <span className="inline-flex items-center gap-1"><Check size={12} /> Free for everyone</span>
            <span className="inline-flex items-center gap-1"><Check size={12} /> 16 MCP servers included</span>
            <span className="inline-flex items-center gap-1"><Check size={12} /> Instant PKCE verification</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void onSignInWithGoogle('oauth')}
              disabled={signingIn}
              className="h-10 px-4 rounded-lg bg-slate-100 dark:bg-[#171b2b] border border-slate-200 dark:border-[#262b42] text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <KeyRound size={13} />
              OAuth 2.0 Center
            </button>
            <button
              type="button"
              onClick={() => void onSignInWithGoogle('hub')}
              disabled={signingIn}
              className="h-10 px-5 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
              <ArrowRight size={13} />
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
