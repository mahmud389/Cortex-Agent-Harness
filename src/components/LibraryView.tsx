import { useState } from 'react';
import { Bookmark, Brain, Plus, Trash2 } from 'lucide-react';
import type { MemoryEntry, SavedPrompt } from '../types/cortex';

interface LibraryViewProps {
  memories: MemoryEntry[];
  prompts: SavedPrompt[];
  onAddMemory: (entry: Omit<MemoryEntry, 'id' | 'createdAt'>) => void;
  onDeleteMemory: (id: string) => void;
  onAddPrompt: (prompt: Omit<SavedPrompt, 'id'>) => void;
  onDeletePrompt: (id: string) => void;
  onLaunchPrompt: (text: string) => void;
}

export function LibraryView({
  memories,
  prompts,
  onAddMemory,
  onDeleteMemory,
  onAddPrompt,
  onDeletePrompt,
  onLaunchPrompt,
}: LibraryViewProps) {
  const [memKey, setMemKey] = useState('');
  const [memScope, setMemScope] = useState<'global' | 'session'>('global');
  const [memValue, setMemValue] = useState('');
  const [promptTitle, setPromptTitle] = useState('');
  const [promptText, setPromptText] = useState('');

  const submitMemory = () => {
    if (!memKey.trim() || !memValue.trim()) return;
    onAddMemory({ key: memKey.trim(), scope: memScope, value: memValue.trim() });
    setMemKey('');
    setMemValue('');
  };

  const submitPrompt = () => {
    if (!promptTitle.trim() || !promptText.trim()) return;
    onAddPrompt({ title: promptTitle.trim(), text: promptText.trim() });
    setPromptTitle('');
    setPromptText('');
  };

  const globalCount = memories.filter((m) => m.scope === 'global').length;
  const sessionCount = memories.filter((m) => m.scope === 'session').length;

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-[#ededed]">
            Memory & Prompt Library
          </h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            Global memories persist across chats and are injected into your AI workspace context.
          </p>
        </div>

        {/* AI Context Memory */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 text-sm font-medium text-black dark:text-[#ededed]">
              <Brain size={15} className="text-neutral-500 dark:text-neutral-400" />
              AI Context Memory
            </div>
            <span className="text-[11px] font-mono text-neutral-500 tabular-nums">
              {globalCount} global · {sessionCount} session
            </span>
          </div>

          <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-2.5">
              <input
                type="text"
                value={memKey}
                onChange={(e) => setMemKey(e.target.value)}
                placeholder="Memory key (e.g. code.style)"
                className="h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-[#ededed] placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:outline-none focus:border-black dark:focus:border-white transition-colors"
              />
              <select
                value={memScope}
                onChange={(e) => setMemScope(e.target.value as 'global' | 'session')}
                className="h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-[#ededed] focus:outline-none focus:border-black dark:focus:border-white transition-colors"
              >
                <option value="global">Global (all chats)</option>
                <option value="session">Session only</option>
              </select>
            </div>
            <textarea
              value={memValue}
              onChange={(e) => setMemValue(e.target.value)}
              rows={2}
              placeholder="Fact, preference, or project constraint to inject into AI context..."
              className="w-full rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3 text-xs text-black dark:text-[#ededed] placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:outline-none focus:border-black dark:focus:border-white transition-colors"
            />
            <button
              type="button"
              onClick={submitMemory}
              className="w-full h-9 rounded-lg bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus size={14} />
              Save Memory Entry
            </button>
          </div>

          {memories.length === 0 ? (
            <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 text-xs text-neutral-500">
              No memories stored yet. Add one above to inject persistent context into Cortex.
            </div>
          ) : (
            <div className="space-y-2">
              {memories.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-3.5 flex items-start justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-mono text-black dark:text-white">
                      {m.key}{' '}
                      <span className="text-neutral-500">· {m.scope}</span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1">{m.value}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteMemory(m.id)}
                    className="text-neutral-500 hover:text-black dark:hover:text-white p-1 cursor-pointer transition-colors"
                    aria-label={`Delete memory ${m.key}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Saved Prompts */}
        <section className="space-y-3 pb-8">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 text-sm font-medium text-black dark:text-[#ededed]">
              <Bookmark size={15} className="text-neutral-500 dark:text-neutral-400" />
              Saved Prompts
            </div>
            <span className="text-[11px] font-mono text-neutral-500 tabular-nums">
              {prompts.length} saved
            </span>
          </div>

          <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
            <input
              type="text"
              value={promptTitle}
              onChange={(e) => setPromptTitle(e.target.value)}
              placeholder="Prompt title"
              className="w-full h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-[#ededed] placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:outline-none focus:border-black dark:focus:border-white transition-colors"
            />
            <textarea
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              rows={2}
              placeholder="Reusable prompt text..."
              className="w-full rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3 text-xs text-black dark:text-[#ededed] placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:outline-none focus:border-black dark:focus:border-white transition-colors"
            />
            <button
              type="button"
              onClick={submitPrompt}
              className="w-full h-9 rounded-lg bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus size={14} />
              Add Prompt
            </button>
          </div>

          {prompts.length === 0 ? (
            <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 text-xs text-neutral-500">
              No saved prompts yet. Save prompts you reuse frequently to launch them in one click.
            </div>
          ) : (
            <div className="space-y-2">
              {prompts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-3.5 flex items-start justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-medium text-black dark:text-[#ededed]">
                      {p.title}
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">{p.text}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLaunchPrompt(p.text)}
                      className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black hover:border-black dark:hover:border-white text-black dark:text-white text-[11px] font-medium cursor-pointer transition-colors"
                    >
                      Launch
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePrompt(p.id)}
                      className="text-neutral-500 hover:text-black dark:hover:text-white p-1 cursor-pointer transition-colors"
                      aria-label={`Delete prompt ${p.title}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
