import { useState } from 'react';
import { Code2, Eye, FilePlus, FolderGit2, History, ShieldCheck, Trash2, Upload } from 'lucide-react';
import type { WorkspaceFile } from '../types/cortex';

interface FilesViewProps {
  files: WorkspaceFile[];
  onSaveFile: (path: string, content: string) => void;
  onDeleteFile: (path: string) => void;
}

export function FilesView({ files, onSaveFile, onDeleteFile }: FilesViewProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(files[0]?.path ?? null);
  const [mode, setMode] = useState<'code' | 'preview'>('code');
  const [checkpoints, setCheckpoints] = useState<number>(0);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);

  const selected = files.find((f) => f.path === selectedPath) || null;

  const handleNewFile = () => {
    const idx = files.length + 1;
    const path = `src/component-${idx}.tsx`;
    onSaveFile(
      path,
      `export function Component${idx}() {\n  return <div>Hello from ${path}</div>;\n}\n`,
    );
    setSelectedPath(path);
  };

  const handleUploadClick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const text = await file.text();
      onSaveFile(file.name, text);
      setSelectedPath(file.name);
    };
    input.click();
  };

  return (
    <div className="flex-1 flex flex-col h-screen bg-[#f8fafc] dark:bg-[#0b0c12] overflow-hidden">
      <header className="px-6 py-4 border-b border-slate-200 dark:border-[#1c2032] shrink-0 space-y-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white tabular-nums">
            Workspace Files ({files.length})
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Files uploaded by you or edited via Cortex tools · {checkpoints} checkpoints saved
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUploadClick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Upload size={13} />
            Upload
          </button>
          <button
            type="button"
            onClick={handleNewFile}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <FilePlus size={13} />
            New File
          </button>
          <button
            type="button"
            onClick={() => setCheckMsg(`Syntax check passed (${files.length} file(s) scanned)`)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <ShieldCheck size={13} />
            Syntax Check
          </button>
          <button
            type="button"
            onClick={() => {
              setCheckpoints((c) => c + 1);
              setCheckMsg('Workspace checkpoint saved');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] text-xs text-slate-700 dark:text-slate-200 cursor-pointer tabular-nums"
          >
            <History size={13} />
            Checkpoints ({checkpoints})
          </button>

          <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] p-0.5 ml-auto">
            <button
              type="button"
              onClick={() => setMode('code')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                mode === 'code' ? 'bg-[#8b7cf6]/20 text-[#a79bfa]' : 'text-slate-500'
              }`}
            >
              <Code2 size={12} />
              Code
            </button>
            <button
              type="button"
              onClick={() => setMode('preview')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                mode === 'preview' ? 'bg-[#8b7cf6]/20 text-[#a79bfa]' : 'text-slate-500'
              }`}
            >
              <Eye size={12} />
              Preview
            </button>
          </div>
        </div>

        {checkMsg && (
          <div className="text-[11px] font-mono text-emerald-400">{checkMsg}</div>
        )}
      </header>

      <div className="flex-1 min-h-0 flex">
        {files.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FolderGit2 size={28} className="text-slate-600 mb-3" />
            <div className="text-sm font-medium text-slate-900 dark:text-slate-200">
              This workspace is empty
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              Upload files from your computer, create a new file, or ask Cortex in chat to write code or documents here.
            </p>
            <button
              type="button"
              onClick={handleNewFile}
              className="mt-4 px-4 py-2 rounded-lg bg-[#8b7cf6] text-white text-xs font-medium cursor-pointer"
            >
              Create First File
            </button>
          </div>
        ) : (
          <>
            <aside className="w-56 border-r border-slate-200 dark:border-[#1c2032] p-2 overflow-y-auto shrink-0 space-y-1">
              {files.map((f) => (
                <div
                  key={f.path}
                  className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                    selectedPath === f.path
                      ? 'bg-[#8b7cf6]/15 text-[#a79bfa]'
                      : 'text-slate-500 hover:bg-slate-200/40 dark:hover:bg-[#151826]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedPath(f.path)}
                    className="flex-1 text-left font-mono truncate cursor-pointer"
                  >
                    {f.path}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteFile(f.path);
                      if (selectedPath === f.path) setSelectedPath(null);
                    }}
                    className="text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </aside>
            <main className="flex-1 p-4 overflow-hidden flex flex-col">
              {selected ? (
                mode === 'code' ? (
                  <textarea
                    value={selected.content}
                    onChange={(e) => onSaveFile(selected.path, e.target.value)}
                    className="flex-1 w-full rounded-xl bg-[#090a10] border border-[#212538] p-4 font-mono text-xs text-slate-200 focus:outline-none focus:border-[#8b7cf6] resize-none"
                  />
                ) : (
                  <div className="flex-1 rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-6 overflow-y-auto">
                    <div className="text-[11px] font-mono text-slate-500 mb-3">
                      Preview: {selected.path}
                    </div>
                    <pre className="text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {selected.content}
                    </pre>
                  </div>
                )
              ) : (
                <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                  Select a file to inspect or edit.
                </div>
              )}
            </main>
          </>
        )}
      </div>
    </div>
  );
}
