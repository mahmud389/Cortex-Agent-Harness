import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Clock, Copy, FileCode2, Trash2 } from 'lucide-react';
import { CortexLogo } from './CortexLogo';
import { getDisposableProjectDoc } from '../lib/firestoreSync';
import type { DisposableProject } from '../types/cortex';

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
  const [project, setProject] = useState<DisposableProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [selectedFile, setSelectedFile] = useState(0);
  const [tab, setTab] = useState<'preview' | 'files'>('preview');
  const [copied, setCopied] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setExpired(false);
      setNotFound(false);

      try {
        const resp = await fetch(`/api/projects/${encodeURIComponent(projectId)}`);
        if (resp.status === 410) {
          if (active) {
            setExpired(true);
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
        // Fallback to Firestore
      }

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

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 30000);
    return () => window.clearInterval(id);
  }, []);

  const shareUrl = `${window.location.origin}/p/${projectId}`;
  const isNowExpired = project ? Date.parse(project.expiresAt) <= Date.now() : expired;

  const copyLink = () => {
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  if (loading) {
    return (
      <div className="min-h-screen w-screen bg-[#090a10] text-slate-200 flex items-center justify-center">
        <div className="text-xs font-mono text-slate-400">Loading project {projectId}...</div>
      </div>
    );
  }

  if (isNowExpired || notFound || !project) {
    return (
      <div className="min-h-screen w-screen bg-[#090a10] text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[#11131e] border border-[#24283e] p-6 text-center space-y-4">
          <div className="flex justify-center">
            <CortexLogo size="md" showText={false} />
          </div>
          <h1 className="text-base font-semibold text-white">
            {isNowExpired ? 'Disposable Project Expired' : 'Project Not Found'}
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            {isNowExpired
              ? `This timed project (${projectId}) reached its expiration limit and is no longer available.`
              : `No active disposable project matches "${projectId}". It may have expired or been deleted.`}
          </p>
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] text-white text-xs font-medium cursor-pointer"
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
    <div className="min-h-screen h-screen w-screen bg-[#090a10] text-slate-100 flex flex-col overflow-hidden">
      <header className="h-14 px-4 sm:px-6 border-b border-[#1e2236] bg-[#0e1018] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onGoHome}
            className="p-1.5 rounded-lg bg-[#171a2b] border border-[#262b42] text-slate-300 hover:text-white cursor-pointer shrink-0"
            title="Back to Cortex"
          >
            <ArrowLeft size={14} />
          </button>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">{project.name}</div>
            <div className="text-[10.5px] font-mono text-slate-400 flex items-center gap-2 truncate">
              <span className="inline-flex items-center gap-1 text-amber-400">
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
              className={`px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                tab === 'preview' ? 'bg-[#8b7cf6] text-white' : 'bg-[#171a2b] text-slate-300'
              }`}
            >
              Preview
            </button>
          )}
          {project.files.length > 0 && (
            <button
              type="button"
              onClick={() => setTab('files')}
              className={`px-2.5 py-1.5 rounded-lg text-xs cursor-pointer inline-flex items-center gap-1 ${
                tab === 'files' ? 'bg-[#8b7cf6] text-white' : 'bg-[#171a2b] text-slate-300'
              }`}
            >
              <FileCode2 size={12} />
              Files
            </button>
          )}
          <button
            type="button"
            onClick={copyLink}
            className="px-2.5 py-1.5 rounded-lg bg-[#171a2b] border border-[#282d46] text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy Link'}</span>
          </button>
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
            <aside className="w-56 border-r border-[#1e2236] bg-[#0e1018] p-3 overflow-y-auto space-y-1 shrink-0 hidden sm:block">
              {project.files.map((f, idx) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFile(idx)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs font-mono truncate cursor-pointer ${
                    selectedFile === idx
                      ? 'bg-[#8b7cf6]/20 text-[#c4b5fd]'
                      : 'text-slate-400 hover:bg-[#171a2b] hover:text-slate-200'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </aside>
            <div className="flex-1 overflow-auto p-4 bg-[#090a10]">
              {activeFile ? (
                <div className="space-y-2">
                  <div className="text-xs font-mono text-[#a79bfa]">{activeFile.path}</div>
                  <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap break-words bg-[#11131e] border border-[#22263c] rounded-xl p-4">
                    {activeFile.content}
                  </pre>
                </div>
              ) : (
                <div className="text-xs text-slate-400">No files in this project.</div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md text-center space-y-2">
              <Trash2 size={20} className="mx-auto text-slate-500" />
              <div className="text-sm font-medium text-white">{project.name}</div>
              <p className="text-xs text-slate-400">
                {project.description || 'Disposable project created via Cortex MCP.'}
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
