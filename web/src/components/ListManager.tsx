import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  Dialog,
  DialogTitle,
} from '@radix-ui/react-dialog';
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenu,
  DropdownMenuTrigger,
} from '@radix-ui/react-dropdown-menu';
import { PopoverContent, PopoverPortal, Popover, PopoverTrigger } from '@radix-ui/react-popover';
import { Folder, MoreHorizontal, Pencil, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { api } from '../api/client';
import type { List } from '../api/client';

interface ListManagerProps {
  lists: Array<List>;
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
  const [creating, setCreating] = useState(false);

  const [renameDialogList, setRenameDialogList] = useState<List | null>(null);
  const [renameDialogName, setRenameDialogName] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<List | null>(null);
  const [deletingListId, setDeletingListId] = useState<string | null>(null);
  const [hasLeftOverflow, setHasLeftOverflow] = useState(false);
  const [hasRightOverflow, setHasRightOverflow] = useState(false);
  const stripRef = useRef<HTMLDivElement | null>(null);

  const updateOverflow = useCallback(() => {
    const el = stripRef.current;
    if (!el) {
      return;
    }
    setHasLeftOverflow(el.scrollLeft > 4);
    setHasRightOverflow(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    updateOverflow();
    const el = stripRef.current;
    const observer =
      typeof ResizeObserver !== 'undefined' && el
        ? new ResizeObserver(() => updateOverflow())
        : null;
    if (observer && el) {
      observer.observe(el);
    }
    window.addEventListener('resize', updateOverflow);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateOverflow);
    };
  }, [lists, updateOverflow]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || creating) {
      return;
    }
    setCreating(true);
    try {
      const { error } = await api.POST('/api/v1/lists', {
        body: { name: newName.trim() },
      });
      if (error) {
        onError(error.message ?? 'Could not create list.');
        return;
      }
      setNewName('');
      await onChanged();
    } catch {
      onError('Network error while creating list.');
    } finally {
      setCreating(false);
    }
  };

  const openRenameDialog = (list: List) => {
    setOpen(false);
    setRenameDialogList(list);
    setRenameDialogName(list.name);
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameDialogList) {
      return;
    }
    const clean = renameDialogName.trim();
    if (!clean || savingRename) {
      return;
    }
    setSavingRename(true);
    try {
      const { error } = await api.PATCH('/api/v1/lists/{id}', {
        params: { path: { id: renameDialogList.id } },
        body: { name: clean },
      });
      if (error) {
        onError(error.message ?? 'Could not rename list.');
        return;
      }
      setRenameDialogList(null);
      setRenameDialogName('');
      await onChanged();
    } catch {
      onError('Network error while renaming list.');
    } finally {
      setSavingRename(false);
    }
  };

  const performDelete = async (list: List) => {
    if (deletingListId) {
      return;
    }
    setDeletingListId(list.id);
    try {
      const { error } = await api.DELETE('/api/v1/lists/{id}', {
        params: { path: { id: list.id } },
      });
      if (error) {
        onError('Could not delete list.');
        return;
      }
      if (selectedListId === list.id) {
        onSelectList(null);
      }
      setConfirmDelete(null);
      await onChanged();

      if (list.spot_count === 0) {
        toast(`Deleted "${list.name}"`, {
          action: {
            label: 'Undo',
            onClick: () => {
              void (async () => {
                try {
                  const { error: undoErr } = await api.POST('/api/v1/lists', {
                    body: { name: list.name },
                  });
                  if (undoErr) {
                    onError('Could not restore list.');
                    return;
                  }
                  await onChanged();
                } catch {
                  onError('Network error while restoring list.');
                }
              })();
            },
          },
        });
      } else {
        toast(`Deleted "${list.name}"`);
      }
    } catch {
      onError('Network error while deleting list.');
    } finally {
      setDeletingListId(null);
    }
  };

  const requestDelete = (list: List) => {
    setOpen(false);
    if (list.spot_count > 0) {
      setConfirmDelete(list);
    } else {
      void performDelete(list);
    }
  };

  const activeList = lists.find((l) => l.id === selectedListId) ?? null;

  const maskClass =
    hasLeftOverflow && hasRightOverflow
      ? 'mask-fade-x'
      : hasLeftOverflow
        ? 'mask-fade-l'
        : hasRightOverflow
          ? 'mask-fade-r pr-4'
          : '';

  return (
    <div className="mt-2 flex items-center gap-1.5">
      <div
        ref={stripRef}
        onScroll={updateOverflow}
        className={`scrollbar-none flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5 ${maskClass}`}
      >
        <button
          type="button"
          onClick={() => onSelectList(null)}
          className={`shrink-0 rounded-full px-2.5 py-1.5 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
            selectedListId === null
              ? 'bg-[#18181B] text-white'
              : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
          }`}
        >
          All lists
        </button>

        {lists.map((list) => {
          const isSelected = selectedListId === list.id;
          return (
            <button
              key={list.id}
              type="button"
              onClick={() => onSelectList(isSelected ? null : list.id)}
              className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                isSelected
                  ? 'bg-[#1F5E3B] text-white'
                  : 'bg-[#F7F7F5] text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              <span className="max-w-[140px] truncate">{list.name}</span>
              <span className="opacity-75 tabular-nums">{list.spot_count}</span>
            </button>
          );
        })}
      </div>

      {activeList && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Actions for list ${activeList.name}`}
              title={`Manage "${activeList.name}"`}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5E5E0] bg-white text-[#52525B] transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-[#F7F7F5] hover:text-[#18181B] active:scale-[0.96]"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent
              align="end"
              sideOffset={6}
              className="dropdown-animated z-40 min-w-[148px] rounded-xl bg-white p-1"
              style={{ boxShadow: 'var(--shadow-panel)' }}
            >
              <DropdownMenuItem
                onSelect={() => openRenameDialog(activeList)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#18181B] outline-none hover:bg-[#F7F7F5] focus:bg-[#F7F7F5]"
              >
                <Pencil className="h-3.5 w-3.5 text-[#52525B]" /> Rename list
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => requestDelete(activeList)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#B91C1C] outline-none hover:bg-red-50 focus:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete list
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenu>
      )}

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Manage lists"
            title="Create, rename, or delete lists"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5E5E0] bg-white text-[#52525B] transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-[#F7F7F5] hover:text-[#18181B] active:scale-[0.96]"
          >
            {lists.length === 0 ? (
              <Plus className="h-3.5 w-3.5" />
            ) : (
              <SlidersHorizontal className="h-3.5 w-3.5" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            align="end"
            sideOffset={6}
            className="popover-animated z-30 w-72 rounded-xl bg-white p-3"
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
              <Folder className="h-3.5 w-3.5 text-[#1F5E3B]" /> Manage lists
            </p>
            <form onSubmit={(event) => void handleCreate(event)} className="mb-2.5 flex gap-1.5">
              <label htmlFor="new-list-name" className="sr-only">
                New list name
              </label>
              <input
                id="new-list-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New list (Pyrenees, Autumn…)"
                className="min-w-0 flex-1 rounded-lg border border-[#E5E5E0] px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-[#1F5E3B] px-2.5 py-1.5 text-xs font-medium text-white transition-[transform,opacity] duration-150 active:scale-[0.97] disabled:opacity-60"
              >
                Add
              </button>
            </form>

            {lists.length === 0 ? (
              <p className="border-t border-[#E5E5E0] pt-2 text-xs text-[#71717A]">
                Create lists to group hikes by region, season, or weekend plans.
              </p>
            ) : (
              <ul className="max-h-52 space-y-1 overflow-y-auto overscroll-contain border-t border-[#E5E5E0] pt-2">
                {lists.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectList(selectedListId === l.id ? null : l.id);
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1 truncate rounded px-1 py-1 text-left text-[#18181B] hover:bg-[#F7F7F5]"
                    >
                      {l.name} <span className="text-[#71717A] tabular-nums">({l.spot_count})</span>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => openRenameDialog(l)}
                        aria-label={`Rename list ${l.name}`}
                        className="rounded p-1.5 text-[#52525B] transition-colors hover:bg-[#F7F7F5] hover:text-[#18181B]"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => requestDelete(l)}
                        aria-label={`Delete list ${l.name}`}
                        className="rounded p-1.5 text-[#52525B] transition-colors hover:bg-red-50 hover:text-[#B91C1C]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </PopoverContent>
        </PopoverPortal>
      </Popover>

      <Dialog
        open={renameDialogList !== null}
        onOpenChange={(next) => {
          if (!next) {
            setRenameDialogList(null);
            setRenameDialogName('');
          }
        }}
      >
        <DialogPortal>
          <DialogOverlay className="dialog-overlay-animated fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
          <DialogContent
            className="dialog-content-animated fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5"
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            <DialogTitle className="text-sm font-semibold text-[#18181B]">Rename list</DialogTitle>
            <form onSubmit={(e) => void handleConfirmRename(e)} className="mt-3 space-y-3">
              <label htmlFor="rename-list-dialog-input" className="sr-only">
                List name
              </label>
              <input
                id="rename-list-dialog-input"
                autoFocus
                required
                value={renameDialogName}
                onChange={(e) => setRenameDialogName(e.target.value)}
                className="w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <DialogClose asChild>
                  <button
                    type="button"
                    className="rounded-lg bg-[#F7F7F5] px-3 py-1.5 text-xs font-medium text-[#18181B] transition-transform active:scale-[0.97]"
                  >
                    Cancel
                  </button>
                </DialogClose>
                <button
                  type="submit"
                  disabled={savingRename}
                  className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
                >
                  {savingRename ? 'Saving…' : 'Save name'}
                </button>
              </div>
            </form>
          </DialogContent>
        </DialogPortal>
      </Dialog>

      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(next) => {
          if (!next) {
            setConfirmDelete(null);
          }
        }}
      >
        <DialogPortal>
          <DialogOverlay className="dialog-overlay-animated fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
          <DialogContent
            className="dialog-content-animated fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5"
            style={{ boxShadow: 'var(--shadow-panel)' }}
          >
            <DialogTitle className="text-sm font-semibold text-[#18181B]">
              Delete list “{confirmDelete?.name}”?
            </DialogTitle>
            <DialogDescription className="mt-1.5 text-xs leading-relaxed text-[#52525B]">
              This removes the list grouping ({confirmDelete?.spot_count}{' '}
              {confirmDelete?.spot_count === 1 ? 'spot' : 'spots'}). Your saved spots themselves
              will stay on your map.
            </DialogDescription>
            <div className="mt-4 flex justify-end gap-2">
              <DialogClose asChild>
                <button
                  type="button"
                  className="rounded-lg bg-[#F7F7F5] px-3 py-1.5 text-xs font-medium text-[#18181B] transition-transform active:scale-[0.97]"
                >
                  Cancel
                </button>
              </DialogClose>
              <button
                type="button"
                disabled={deletingListId !== null}
                onClick={() => {
                  if (confirmDelete) {
                    void performDelete(confirmDelete);
                  }
                }}
                className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
              >
                {deletingListId ? 'Deleting…' : 'Delete list'}
              </button>
            </div>
          </DialogContent>
        </DialogPortal>
      </Dialog>
    </div>
  );
}
