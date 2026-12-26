import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Folder, Plus, Trash2 } from 'lucide-react';

import { api, type List } from '../api/client';

interface ListManagerProps {
  lists: List[];
  selectedListId: string | null;
  onSelectList: (listId: string | null) => void;
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}

export function ListManager({
  lists,
  selectedListId,
  onSelectList,
  onChanged,
  onError,
}: ListManagerProps) {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const { error } = await api.POST('/api/v1/lists', {
      body: { name: newName.trim() },
    });
    if (error) {
      onError(error.message ?? 'Could not create list.');
      return;
    }
    setNewName('');
    await onChanged();
  };

  const handleDelete = async (id: string) => {
    const { error } = await api.DELETE('/api/v1/lists/{id}', {
      params: { path: { id } },
    });
    if (error) {
      onError('Could not delete list.');
      return;
    }
    if (selectedListId === id) {
      onSelectList(null);
    }
    await onChanged();
  };

  return (
    <div className="mt-2 flex items-center gap-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={() => onSelectList(null)}
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
            selectedListId === null
              ? 'bg-[#18181B] text-white'
              : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
          }`}
        >
          All lists
        </button>
        {lists.map((list) => (
          <button
            key={list.id}
            type="button"
            onClick={() => onSelectList(selectedListId === list.id ? null : list.id)}
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
              selectedListId === list.id
                ? 'bg-[#1F5E3B] text-white'
                : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
            }`}
          >
            {list.name}{' '}
            <span className="opacity-70 tabular-nums">{list.spot_count}</span>
          </button>
        ))}
      </div>

      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label="Manage lists"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#E5E5E0] bg-white text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={6}
            className="z-30 w-64 rounded-xl bg-white p-3"
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
              <Folder className="h-3.5 w-3.5 text-[#1F5E3B]" /> Lists
            </p>
            <form onSubmit={handleCreate} className="mb-2.5 flex gap-1.5">
              <label htmlFor="new-list-name" className="sr-only">
                New list name
              </label>
              <input
                id="new-list-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Pyrenees, Autumn…"
                className="min-w-0 flex-1 rounded-lg border border-[#E5E5E0] px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#1F5E3B] px-2.5 py-1.5 text-xs font-medium text-white"
              >
                Add
              </button>
            </form>
            {lists.length > 0 && (
              <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-[#E5E5E0] pt-2">
                {lists.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-[#18181B]">{l.name}</span>
                    <button
                      type="button"
                      onClick={() => void handleDelete(l.id)}
                      aria-label={`Delete list ${l.name}`}
                      className="rounded p-1 text-[#52525B] hover:bg-red-50 hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
