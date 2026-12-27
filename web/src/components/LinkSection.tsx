import { useId, useState } from 'react';
import { ExternalLink, Link2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { api } from '../api/client';
import type { LinkKind, SpotLink } from '../api/client';
import {
  LINK_PRESETS,
  defaultLabelsForUrl,
  formatLinkDisplay,
  formatLinkLabel,
} from '../lib/links';

const LINK_KIND_BADGE: Record<LinkKind, { label: string; style: string }> = {
  wikiloc: { label: 'Wikiloc', style: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  google_maps: { label: 'Google Maps', style: 'bg-sky-50 text-sky-800 border-sky-200' },
  tiktok: { label: 'TikTok', style: 'bg-zinc-100 text-zinc-800 border-zinc-300' },
  instagram: { label: 'Instagram', style: 'bg-rose-50 text-rose-800 border-rose-200' },
  web: { label: 'Web', style: 'bg-stone-100 text-stone-700 border-stone-200' },
};

function toggleLabel(current: Array<string>, tag: string): Array<string> {
  const exists = current.some((l) => l.toLowerCase() === tag.toLowerCase());
  if (exists) {
    return current.filter((l) => l.toLowerCase() !== tag.toLowerCase());
  }
  return [...current, tag];
}

interface LinkFormProps {
  initialUrl?: string;
  initialTitle?: string;
  initialLabels?: Array<string>;
  autoPresetFromUrl?: boolean;
  submitLabel: string;
  submittingLabel: string;
  autoFocus?: boolean;
  onSubmit: (values: {
    url: string;
    title: string | null;
    labels: Array<string>;
  }) => Promise<boolean>;
  onCancel: () => void;
}

function LinkForm({
  initialUrl = '',
  initialTitle = '',
  initialLabels = [],
  autoPresetFromUrl = false,
  submitLabel,
  submittingLabel,
  autoFocus = false,
  onSubmit,
  onCancel,
}: LinkFormProps) {
  const [url, setUrl] = useState(initialUrl);
  const [title, setTitle] = useState(initialTitle);
  const [labels, setLabels] = useState<Array<string>>(initialLabels);
  const [labelsTouched, setLabelsTouched] = useState(!autoPresetFromUrl);
  const [submitting, setSubmitting] = useState(false);

  const urlId = useId();
  const titleId = useId();

  const customLabels = labels.filter(
    (lbl) => !LINK_PRESETS.some((p) => p.id === lbl.toLowerCase()),
  );

  const handleUrlChange = (nextUrl: string) => {
    setUrl(nextUrl);
    if (!labelsTouched) {
      setLabels(defaultLabelsForUrl(nextUrl));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = url.trim();
    if (!cleanUrl || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      const ok = await onSubmit({
        url: cleanUrl,
        title: title.trim() ? title.trim() : null,
        labels,
      });
      if (ok && autoPresetFromUrl) {
        setUrl('');
        setTitle('');
        setLabels([]);
        setLabelsTouched(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-2.5 rounded-xl bg-[#F7F7F5] p-3"
    >
      <label htmlFor={urlId} className="sr-only">
        Link URL
      </label>
      <input
        id={urlId}
        type="url"
        autoFocus={autoFocus}
        required
        value={url}
        onChange={(e) => handleUrlChange(e.target.value)}
        placeholder="Paste URL…"
        className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
      />
      <label htmlFor={titleId} className="sr-only">
        Optional link name
      </label>
      <input
        id={titleId}
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Name (optional)"
        className="w-full rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#1F5E3B] focus:outline-none"
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Link tags">
        {LINK_PRESETS.map((preset) => {
          const selected = labels.some((l) => l.toLowerCase() === preset.id);
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setLabelsTouched(true);
                setLabels((prev) => toggleLabel(prev, preset.id));
              }}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-[transform,background-color,color] duration-150 active:scale-[0.96] ${
                selected
                  ? 'border-[#1F5E3B] bg-[#1F5E3B] text-white'
                  : 'border-[#E5E5E0] bg-white text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
        {customLabels.map((custom) => (
          <button
            key={custom}
            type="button"
            aria-pressed={true}
            title={`Remove tag "${custom}"`}
            onClick={() => {
              setLabelsTouched(true);
              setLabels((prev) => toggleLabel(prev, custom));
            }}
            className="rounded-full border border-[#1F5E3B] bg-[#1F5E3B] px-2.5 py-1 text-[11px] font-medium text-white transition-transform active:scale-[0.96]"
          >
            {custom} ×
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-[#1F5E3B] px-3 py-1.5 text-xs font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60"
        >
          {submitting ? submittingLabel : submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-2.5 py-1.5 text-xs text-[#52525B] hover:bg-white"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

interface LinkSectionProps {
  spotId: string;
  links: Array<SpotLink>;
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}

export function LinkSection({ spotId, links, onChanged, onError }: LinkSectionProps) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const handleAdd = async (values: {
    url: string;
    title: string | null;
    labels: Array<string>;
  }) => {
    try {
      const { error } = await api.POST('/api/v1/spots/{id}/links', {
        params: { path: { id: spotId } },
        body: values,
      });
      if (error) {
        onError(error.message ?? 'Could not attach link (must be a valid http/https URL).');
        return false;
      }
      setAdding(false);
      await onChanged();
      return true;
    } catch {
      onError('Network error while attaching link.');
      return false;
    }
  };

  const handleEdit = async (
    linkId: string,
    values: { url: string; title: string | null; labels: Array<string> },
  ) => {
    try {
      const { error } = await api.PATCH('/api/v1/links/{link_id}', {
        params: { path: { link_id: linkId } },
        body: values,
      });
      if (error) {
        onError(error.message ?? 'Could not update link.');
        return false;
      }
      setEditingId(null);
      await onChanged();
      return true;
    } catch {
      onError('Network error while updating link.');
      return false;
    }
  };

  const handleDelete = async (link: SpotLink) => {
    try {
      const { error } = await api.DELETE('/api/v1/links/{link_id}', {
        params: { path: { link_id: link.id } },
      });
      if (error) {
        onError('Could not remove link.');
        return;
      }
      await onChanged();
      toast('Link removed', {
        action: {
          label: 'Undo',
          onClick: () => {
            void (async () => {
              try {
                const { error: undoErr } = await api.POST('/api/v1/spots/{id}/links', {
                  params: { path: { id: spotId } },
                  body: {
                    url: link.url,
                    title: link.title ?? null,
                    labels: link.labels,
                  },
                });
                if (undoErr) {
                  onError('Could not restore link.');
                  return;
                }
                await onChanged();
              } catch {
                onError('Network error while restoring link.');
              }
            })();
          },
        },
      });
    } catch {
      onError('Network error while removing link.');
    }
  };

  return (
    <section className="mt-5 border-t border-[#E5E5E0] pt-4" aria-label="Links">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
          <Link2 className="h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
          Links ({links.length})
        </span>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#1F5E3B] transition-[transform,background-color] duration-150 hover:bg-[#F7F7F5] active:scale-[0.97]"
        >
          <Plus className="h-3.5 w-3.5" /> Add link
        </button>
      </div>

      {adding && (
        <div className="mb-3">
          <LinkForm
            autoFocus
            autoPresetFromUrl
            submitLabel="Attach link"
            submittingLabel="Attaching…"
            onSubmit={handleAdd}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      {links.length === 0 ? (
        <p className="text-xs text-[#71717A]">
          No links yet. Attach Wikiloc routes, Google Maps pins, Reels, or TikToks.
        </p>
      ) : (
        <ul className="space-y-2">
          {links.map((link) => {
            const badge = LINK_KIND_BADGE[link.kind];
            const display = formatLinkDisplay(link.url, link.title);

            if (editingId === link.id) {
              return (
                <li key={link.id}>
                  <LinkForm
                    initialUrl={link.url}
                    initialTitle={link.title ?? ''}
                    initialLabels={link.labels}
                    submitLabel="Save"
                    submittingLabel="Saving…"
                    onSubmit={(values) => handleEdit(link.id, values)}
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              );
            }

            return (
              <li key={link.id} className="rounded-xl border border-[#E5E5E0] bg-white p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${badge.style}`}
                  >
                    {badge.label}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${badge.label} link`}
                      className="rounded p-1.5 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setEditingId(link.id)}
                      aria-label="Edit link"
                      className="rounded p-1.5 text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(link)}
                      aria-label="Remove link"
                      className="rounded p-1.5 text-[#52525B] hover:bg-red-50 hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={link.url}
                  className="mt-1.5 block truncate text-xs font-medium text-[#18181B] underline decoration-[#E5E5E0] underline-offset-2 hover:decoration-[#1F5E3B]"
                >
                  {display.primary}
                </a>
                {display.host && (
                  <p className="mt-0.5 truncate text-[11px] text-[#71717A]">{display.host}</p>
                )}
                {link.labels.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {link.labels.map((lbl) => (
                      <span
                        key={lbl}
                        className="rounded-full bg-[#F7F7F5] px-2 py-0.5 text-[11px] font-medium text-[#52525B]"
                      >
                        {formatLinkLabel(lbl)}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
