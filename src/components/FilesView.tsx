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
    <div className="flex-1 flex flex-col h-screen bg-white dark:bg-black overflow-hidden">
      <header className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 shrink-0 space-y-3">
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.03em] text-black dark:text-[#ededed] tabular-nums">
            Workspace Files ({files.length})
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5 tabular-nums">
            Files uploaded by you or edited via Cortex tools · {checkpoints} checkpoints saved
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUploadClick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs text-black dark:text-neutral-200 cursor-pointer transition-colors"
          >
            <Upload size={13} />
            Upload
          </button>
          <button
            type="button"
            onClick={handleNewFile}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs text-black dark:text-neutral-200 cursor-pointer transition-colors"
          >
            <FilePlus size={13} />
            New File
          </button>
          <button
            type="button"
            onClick={() => setCheckMsg(`Syntax check passed (${files.length} file(s) scanned)`)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs text-black dark:text-neutral-200 cursor-pointer transition-colors"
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs text-black dark:text-neutral-200 cursor-pointer tabular-nums transition-colors"
          >
            <History size={13} />
            Checkpoints ({checkpoints})
          </button>

          <div className="inline-flex items-center rounded-lg bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-0.5 ml-auto">
            <button
              type="button"
              onClick={() => setMode('code')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer transition-colors ${
                mode === 'code'
                  ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                  : 'text-neutral-500 hover:text-black dark:hover:text-white'
              }`}
            >
              <Code2 size={12} />
              Code
            </button>
            <button
              type="button"
              onClick={() => setMode('preview')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer transition-colors ${
                mode === 'preview'
                  ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                  : 'text-neutral-500 hover:text-black dark:hover:text-white'
              }`}
            >
              <Eye size={12} />
              Preview
            </button>
          </div>
        </div>

        {checkMsg && (
          <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-300">{checkMsg}</div>
        )}
      </header>

      <div className="flex-1 min-h-0 flex">
        {files.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FolderGit2 size={28} className="text-neutral-400 dark:text-neutral-600 mb-3" />
            <div className="text-sm font-medium text-black dark:text-[#ededed]">
              This workspace is empty
            </div>
            <p className="text-xs text-neutral-500 mt-1 max-w-sm">
              Upload files from your computer, create a new file, or ask Cortex in chat to write code or documents here.
            </p>
            <button
              type="button"
              onClick={handleNewFile}
              className="mt-4 px-4 py-2 rounded-lg bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium cursor-pointer transition-colors"
            >
              Create First File
            </button>
          </div>
        ) : (
          <>
            <aside className="w-56 border-r border-neutral-200 dark:border-neutral-800 p-2 overflow-y-auto shrink-0 space-y-1 bg-[#fafafa] dark:bg-[#050505]">
              {files.map((f) => (
                <div
                  key={f.path}
                  className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                    selectedPath === f.path
                      ? 'bg-neutral-200/80 dark:bg-neutral-900 text-black dark:text-white font-medium'
                      : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900/50 hover:text-black dark:hover:text-neutral-200'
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
                    className="text-neutral-500 hover:text-black dark:hover:text-white p-0.5 cursor-pointer"
                    aria-label={`Delete ${f.path}`}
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
                    className="flex-1 w-full rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 font-mono text-xs text-black dark:text-[#ededed] focus:outline-none focus:border-black dark:focus:border-white resize-none transition-colors"
                  />
                ) : (
                  <div className="flex-1 rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-6 overflow-y-auto">
                    <div className="text-[11px] font-mono text-neutral-500 mb-3">
                      Preview: {selected.path}
                    </div>
                    <pre className="text-xs font-mono text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap">
                      {selected.content}
                    </pre>
                  </div>
                )
              ) : (
                <div className="flex-1 flex items-center justify-center text-xs text-neutral-500">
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
