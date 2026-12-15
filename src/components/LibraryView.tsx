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
    <div className="flex-1 overflow-y-auto bg-[#f8fafc] dark:bg-[#0b0c12] px-5 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Memory & Prompt Library
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Global memories persist across chats and are injected into your AI workspace context.
          </p>
        </div>

        {/* AI Context Memory */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Brain size={15} className="text-[#8b7cf6]" />
              AI Context Memory
            </div>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {globalCount} global · {sessionCount} session
            </span>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-2.5">
              <input
                type="text"
                value={memKey}
                onChange={(e) => setMemKey(e.target.value)}
                placeholder="Memory key (e.g. code.style)"
                className="h-9 px-3 rounded-lg bg-slate-50 dark:bg-[#0c0e16] border border-slate-200 dark:border-[#23273a] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#8b7cf6]"
              />
              <select
                value={memScope}
                onChange={(e) => setMemScope(e.target.value as 'global' | 'session')}
                className="h-9 px-3 rounded-lg bg-slate-50 dark:bg-[#0c0e16] border border-slate-200 dark:border-[#23273a] text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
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
              className="w-full rounded-lg bg-slate-50 dark:bg-[#0c0e16] border border-slate-200 dark:border-[#23273a] p-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#8b7cf6]"
            />
            <button
              type="button"
              onClick={submitMemory}
              className="w-full h-9 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus size={14} />
              Save Memory Entry
            </button>
          </div>

          {memories.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-4 text-xs text-slate-500">
              No memories stored yet. Add one above to inject persistent context into Cortex.
            </div>
          ) : (
            <div className="space-y-2">
              {memories.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-3.5 flex items-start justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-mono text-[#a79bfa]">
                      {m.key}{' '}
                      <span className="text-slate-500">· {m.scope}</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 mt-1">{m.value}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteMemory(m.id)}
                    className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer"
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
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Bookmark size={15} className="text-[#8b7cf6]" />
              Saved Prompts
            </div>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {prompts.length} saved
            </span>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-4 space-y-3">
            <input
              type="text"
              value={promptTitle}
              onChange={(e) => setPromptTitle(e.target.value)}
              placeholder="Prompt title"
              className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-[#0c0e16] border border-slate-200 dark:border-[#23273a] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#8b7cf6]"
            />
            <textarea
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              rows={2}
              placeholder="Reusable prompt text..."
              className="w-full rounded-lg bg-slate-50 dark:bg-[#0c0e16] border border-slate-200 dark:border-[#23273a] p-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#8b7cf6]"
            />
            <button
              type="button"
              onClick={submitPrompt}
              className="w-full h-9 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus size={14} />
              Add Prompt
            </button>
          </div>

          {prompts.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-4 text-xs text-slate-500">
              No saved prompts yet. Save prompts you reuse frequently to launch them in one click.
            </div>
          ) : (
            <div className="space-y-2">
              {prompts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-3.5 flex items-start justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {p.title}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{p.text}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLaunchPrompt(p.text)}
                      className="px-2.5 py-1 rounded-md bg-[#8b7cf6]/15 text-[#a79bfa] text-[11px] font-medium cursor-pointer"
                    >
                      Launch
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePrompt(p.id)}
                      className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer"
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
