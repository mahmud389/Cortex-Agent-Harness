import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Clock, Copy, FileCode2, Trash2 } from 'lucide-react';
import { CortexLogo } from './CortexLogo';
import {
  deleteDisposableProjectDoc,
  getDisposableProjectDoc,
  saveDisposableProjectDoc,
} from '../lib/firestoreSync';
import { useFirebaseAuth } from '../context/FirebaseContext';
import type { DisposableProject } from '../types/cortex';

function readSealedTokenFromLocation(): string | null {
  try {
    const hash = window.location.hash.replace(/^#/, '');
    if (hash) {
      const hp = new URLSearchParams(hash);
      const fromHash = hp.get('d');
      if (fromHash && fromHash.startsWith('v1.')) return fromHash;
    }
    const sp = new URLSearchParams(window.location.search);
    const fromQuery = sp.get('d');
    if (fromQuery && fromQuery.startsWith('v1.')) return fromQuery;
  } catch {
    // Ignore malformed URLs
  }
  return null;
}

interface DisposableProjectViewProps {
  projectId: string;
  onGoHome: () => void;
}

function formatRemaining(expiresAt: string): string {
  const ms = Date.parse(expiresAt) - Date.now();
  if (ms <= 0) return 'Expired';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${mins}m left`;
  if (mins > 0) return `${mins}m left`;
  return `${totalSec}s left`;
}

export function DisposableProjectView({ projectId, onGoHome }: DisposableProjectViewProps) {
  const { user, getFreshIdToken } = useFirebaseAuth();
  const [project, setProject] = useState<DisposableProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [selectedFile, setSelectedFile] = useState(0);
  const [tab, setTab] = useState<'preview' | 'files'>('preview');
  const [copied, setCopied] = useState(false);
  const [syncedToHub, setSyncedToHub] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setExpired(false);
      setNotFound(false);

      const sealedToken = readSealedTokenFromLocation();

      // 1. Check server cache / Firestore via REST
      try {
        const resp = await fetch(`/api/projects/${encodeURIComponent(projectId)}`);
        if (resp.status === 410) {
          const payload = (await resp.json().catch(() => ({}))) as { revoked?: boolean };
          if (active) {
            if (payload.revoked) setRevoked(true);
            else setExpired(true);
            setLoading(false);
          }
          return;
        }
        if (resp.ok) {
          const data = (await resp.json()) as { project?: DisposableProject };
          if (active && data.project) {
            setProject(data.project);
            setTab(data.project.html ? 'preview' : 'files');
            setLoading(false);
            return;
          }
        }
      } catch {
        // Proceed to sealed-link or Firestore fallback
      }

      // 2. Resolve self-contained signed link token across serverless cold starts
      if (sealedToken) {
        try {
          const resolveResp = await fetch('/api/projects/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: projectId, token: sealedToken }),
          });
          if (resolveResp.status === 410) {
            const payload = (await resolveResp.json().catch(() => ({}))) as { revoked?: boolean };
            if (active) {
              if (payload.revoked) setRevoked(true);
              else setExpired(true);
              setLoading(false);
            }
            return;
          }
          if (resolveResp.ok) {
            const data = (await resolveResp.json()) as { project?: DisposableProject };
            if (active && data.project) {
              setProject(data.project);
              setTab(data.project.html ? 'preview' : 'files');
              setLoading(false);
              return;
            }
          }
        } catch {
          // Proceed to Firestore fallback
        }
      }

      // 3. Fallback directly to Firestore client SDK (public direct-link read)
      const fromDb = await getDisposableProjectDoc(projectId);
      if (!active) return;
      if (fromDb?.expired) {
        setExpired(true);
      } else if (fromDb?.project) {
        setProject(fromDb.project);
        setTab(fromDb.project.html ? 'preview' : 'files');
      } else {
        setNotFound(true);
      }
      setLoading(false);
    };
    void load();
    return () => {
      active = false;
    };
  }, [projectId]);

  // If the viewer is signed in and opened a sealed stateless link, sync it into their Firestore Hub once
  useEffect(() => {
    if (!user || !project || syncedToHub) return;
    if (Date.parse(project.expiresAt) <= Date.now()) return;
    let cancelled = false;
    const syncToHub = async () => {
      try {
        const existing = await getDisposableProjectDoc(project.id);
        if (existing?.project || cancelled) {
          if (!cancelled) setSyncedToHub(true);
          return;
        }
        await saveDisposableProjectDoc(user.uid, project);
        if (!cancelled) setSyncedToHub(true);
      } catch {
        // Non-fatal: link still renders even if Hub sync fails
      }
    };
    void syncToHub();
    return () => {
      cancelled = true;
    };
  }, [user, project, syncedToHub]);

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 30000);
    return () => window.clearInterval(id);
  }, []);

  const shareUrl = project?.url || window.location.href;
  const isNowExpired = project ? Date.parse(project.expiresAt) <= Date.now() : expired;

  const copyLink = () => {
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleRevoke = async () => {
    const fbToken = await getFreshIdToken();
    const headers: Record<string, string> = {};
    if (fbToken) headers['Authorization'] = `Bearer ${fbToken}`;
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/revoke`, { method: 'POST', headers });
    if (user) {
      try {
        await deleteDisposableProjectDoc(projectId);
      } catch {
        // Already deleted
      }
    }
    setRevoked(true);
    setConfirmRevoke(false);
    setProject(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen w-screen vercel-grid-bg bg-black text-neutral-300 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4">
          <CortexLogo size="lg" animated pulse showText={false} />
          <div className="w-32 h-[2px] rounded-full bg-neutral-800 cortex-splash-progress" />
          <div className="text-[11px] font-mono text-neutral-500">Loading project {projectId}...</div>
        </div>
      </div>
    );
  }

  if (revoked || isNowExpired || notFound || !project) {
    return (
      <div className="min-h-screen w-screen vercel-grid-bg bg-black text-[#ededed] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[#0a0a0a] border border-neutral-800 p-6 text-center space-y-4">
          <div className="flex justify-center pt-1">
            <CortexLogo size="lg" animated pulse showText={false} />
          </div>
          <h1 className="text-base font-semibold tracking-[-0.02em] text-white">
            {revoked
              ? 'Project Link Revoked'
              : isNowExpired
                ? 'Disposable Project Expired'
                : 'Project Not Found'}
          </h1>
          <p className="text-xs text-neutral-400 leading-relaxed">
            {revoked
              ? `This project link (${projectId}) was revoked and deleted.`
              : isNowExpired
                ? `This timed project (${projectId}) reached its expiration limit and is no longer available.`
                : `No active disposable project matches "${projectId}". It may have expired, been revoked, or been deleted.`}
          </p>
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium cursor-pointer transition-colors"
          >
            <ArrowLeft size={13} />
            Back to Cortex
          </button>
        </div>
      </div>
    );
  }

  const activeFile = project.files[selectedFile] || null;

  return (
    <div className="min-h-screen h-screen w-screen bg-black text-[#ededed] flex flex-col overflow-hidden">
      <header className="h-14 px-4 sm:px-6 border-b border-neutral-800 bg-[#050505] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onGoHome}
            className="p-1.5 rounded-lg bg-[#0a0a0a] border border-neutral-800 text-neutral-400 hover:text-white hover:border-neutral-600 cursor-pointer shrink-0 transition-colors"
            title="Back to Cortex"
          >
            <ArrowLeft size={14} />
          </button>
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-[-0.02em] text-white truncate">{project.name}</div>
            <div className="text-[10.5px] font-mono text-neutral-500 flex items-center gap-2 truncate">
              <span className="inline-flex items-center gap-1 text-neutral-300">
                <Clock size={10} />
                {formatRemaining(project.expiresAt)}
              </span>
              <span>· {project.files.length} files</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {project.html && (
            <button
              type="button"
              onClick={() => setTab('preview')}
              className={`px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                tab === 'preview'
                  ? 'bg-white text-black font-medium'
                  : 'bg-[#0a0a0a] border border-neutral-800 text-neutral-300 hover:text-white'
              }`}
            >
              Preview
            </button>
          )}
          {project.files.length > 0 && (
            <button
              type="button"
              onClick={() => setTab('files')}
              className={`px-2.5 py-1.5 rounded-lg text-xs cursor-pointer inline-flex items-center gap-1 transition-colors ${
                tab === 'files'
                  ? 'bg-white text-black font-medium'
                  : 'bg-[#0a0a0a] border border-neutral-800 text-neutral-300 hover:text-white'
              }`}
            >
              <FileCode2 size={12} />
              Files
            </button>
          )}
          <button
            type="button"
            onClick={copyLink}
            className="px-2.5 py-1.5 rounded-lg bg-[#0a0a0a] border border-neutral-800 hover:border-neutral-600 text-xs text-neutral-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            {copied ? <Check size={12} className="text-white" /> : <Copy size={12} />}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy Link'}</span>
          </button>
          {user && (confirmRevoke ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleRevoke()}
                className="px-2.5 py-1.5 rounded-lg bg-white text-black text-xs font-medium cursor-pointer"
              >
                Confirm Revoke
              </button>
              <button
                type="button"
                onClick={() => setConfirmRevoke(false)}
                className="px-2 py-1.5 rounded-lg border border-neutral-800 text-xs text-neutral-400 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmRevoke(true)}
              className="p-1.5 rounded-lg bg-[#0a0a0a] border border-neutral-800 hover:border-neutral-600 text-neutral-400 hover:text-white cursor-pointer"
              title="Revoke & delete project link"
            >
              <Trash2 size={13} />
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 min-h-0 flex">
        {tab === 'preview' && project.html ? (
          <iframe
            title={project.name}
            sandbox="allow-scripts"
            srcDoc={project.html}
            className="w-full h-full bg-white border-0"
          />
        ) : project.files.length > 0 ? (
          <div className="flex-1 flex min-h-0">
            <aside className="w-56 border-r border-neutral-800 bg-[#050505] p-3 overflow-y-auto space-y-1 shrink-0 hidden sm:block">
              {project.files.map((f, idx) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFile(idx)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs font-mono truncate cursor-pointer transition-colors ${
                    selectedFile === idx
                      ? 'bg-neutral-900 text-white font-medium'
                      : 'text-neutral-500 hover:bg-neutral-900/50 hover:text-neutral-200'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </aside>
            <div className="flex-1 overflow-auto p-4 bg-black">
              {activeFile ? (
                <div className="space-y-2">
                  <div className="text-xs font-mono text-white">{activeFile.path}</div>
                  <pre className="text-xs font-mono text-neutral-200 whitespace-pre-wrap break-words bg-[#0a0a0a] border border-neutral-800 rounded-xl p-4">
                    {activeFile.content}
                  </pre>
                </div>
              ) : (
                <div className="text-xs text-neutral-500">No files in this project.</div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md text-center space-y-2">
              <Trash2 size={20} className="mx-auto text-neutral-600" />
              <div className="text-sm font-medium text-white">{project.name}</div>
              <p className="text-xs text-neutral-400">
                {project.description || 'Disposable project created via Cortex MCP.'}
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
