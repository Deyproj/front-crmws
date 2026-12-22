'use client';

import {
  CONTACT_LIFECYCLE_STAGES,
  LIFECYCLE_STAGE_LABELS,
  type Contact,
  type ContactLifecycleStage,
} from '@/features/contacts';
import { MAX_SELECTED_RECIPIENTS } from '@/features/broadcast';
import { useRecipientSearch } from '../hooks/useRecipientSearch';

interface RecipientPickerProps {
  /** Ids escogidos; se conservan al cambiar de página o de búsqueda. */
  selected: ReadonlySet<string>;
  onChange: (selected: Set<string>) => void;
}

/** Sin teléfono no hay a dónde escribir; quien pidió la baja no debe recibir envíos masivos. */
function isSelectable(contact: Contact): boolean {
  return Boolean(contact.phone) && !contact.followUpOptedOut;
}

export function RecipientPicker({ selected, onChange }: RecipientPickerProps) {
  const search = useRecipientSearch();
  const selectableIds = search.contacts.filter(isSelectable).map((c) => c.id);
  const allOnPageSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));

  function setMany(ids: string[], checked: boolean) {
    const next = new Set(selected);
    for (const id of ids) {
      if (!checked) next.delete(id);
      else if (next.size < MAX_SELECTED_RECIPIENTS) next.add(id);
    }
    onChange(next);
  }

  return (
    <fieldset className="flex flex-col gap-[var(--space-4)]">
      <legend className="mb-[var(--space-3)] text-xs font-semibold text-secondary">Destinatarios</legend>

      <div className="flex flex-wrap gap-[var(--space-4)]">
        <input
          value={search.query}
          onChange={(e) => search.changeQuery(e.target.value)}
          placeholder="Buscar por nombre o teléfono"
          aria-label="Buscar clientes"
          className="min-w-0 flex-1 rounded-md border border-border bg-app px-[var(--space-5)] py-[var(--space-4)] text-sm text-ink placeholder-secondary focus:outline-none"
        />
        <select
          value={search.stage}
          onChange={(e) => search.changeStage(e.target.value as ContactLifecycleStage | '')}
          aria-label="Filtrar por etapa"
          className="rounded-md border border-border bg-app px-[var(--space-5)] py-[var(--space-4)] text-sm text-ink focus:outline-none"
        >
          <option value="">Todas las etapas</option>
          {CONTACT_LIFECYCLE_STAGES.map((stage) => (
            <option key={stage} value={stage}>
              {LIFECYCLE_STAGE_LABELS[stage]}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-[var(--space-4)] text-xs">
        <label className="flex items-center gap-[var(--space-3)] font-semibold text-secondary">
          <input
            type="checkbox"
            checked={allOnPageSelected}
            disabled={selectableIds.length === 0}
            onChange={(e) => setMany(selectableIds, e.target.checked)}
          />
          Seleccionar los de esta página
        </label>
        <span className="text-secondary" aria-live="polite">
          <strong className="text-brand">{selected.size}</strong> seleccionado(s)
          {selected.size > 0 && (
            <button type="button" onClick={() => onChange(new Set())} className="ml-[var(--space-4)] font-semibold text-brand hover:underline">
              Quitar todos
            </button>
          )}
        </span>
      </div>

      {search.error && <p className="text-xs text-danger">{search.error}</p>}

      <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border bg-app">
        {search.loading ? (
          <li className="px-[var(--space-5)] py-[var(--space-4)] text-xs text-secondary">Cargando...</li>
        ) : search.contacts.length === 0 ? (
          <li className="px-[var(--space-5)] py-[var(--space-4)] text-xs text-secondary">No hay clientes que coincidan.</li>
        ) : (
          search.contacts.map((contact) => (
            <li key={contact.id}>
              <label
                className={`flex items-center gap-[var(--space-4)] px-[var(--space-5)] py-[var(--space-4)] text-sm ${
                  isSelectable(contact) ? 'cursor-pointer hover:bg-surface' : 'opacity-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={selected.has(contact.id)}
                  disabled={!isSelectable(contact)}
                  onChange={(e) => setMany([contact.id], e.target.checked)}
                />
                <span className="min-w-0 flex-1 truncate text-ink">{contact.name ?? contact.pushName ?? 'Sin nombre'}</span>
                <span className="shrink-0 text-xs text-secondary">
                  {contact.followUpOptedOut ? 'No recibe mensajes' : contact.phone || 'Sin teléfono'}
                </span>
              </label>
            </li>
          ))
        )}
      </ul>

      {search.totalPages > 1 && (
        <div className="flex items-center justify-end gap-[var(--space-4)] text-xs">
          <button
            type="button"
            disabled={search.page <= 0}
            onClick={() => search.goToPage(search.page - 1)}
            className="rounded-md border border-border px-[var(--space-5)] py-[var(--space-3)] font-semibold text-ink hover:bg-app disabled:opacity-50"
          >
            Anterior
          </button>
          <span className="text-secondary">
            Página {search.page + 1} de {search.totalPages}
          </span>
          <button
            type="button"
            disabled={search.page + 1 >= search.totalPages}
            onClick={() => search.goToPage(search.page + 1)}
            className="rounded-md border border-border px-[var(--space-5)] py-[var(--space-3)] font-semibold text-ink hover:bg-app disabled:opacity-50"
          >
            Siguiente
          </button>
        </div>
      )}
    </fieldset>
  );
}
