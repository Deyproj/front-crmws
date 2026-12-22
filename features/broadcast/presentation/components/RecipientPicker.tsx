'use client';

import { useRef, useState, type MouseEvent, type UIEvent } from 'react';
import {
  CONTACT_LIFECYCLE_STAGES,
  LIFECYCLE_STAGE_LABELS,
  type Contact,
  type ContactLifecycleStage,
} from '@/features/contacts';
import { MAX_SELECTED_RECIPIENTS } from '@/features/broadcast';
import { useRecipientCatalog } from '../hooks/useRecipientCatalog';

/** Filas que se pintan de entrada y que se agregan al llegar al final de la lista. */
const RENDER_STEP = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

const ACTIVITY_FILTERS = [
  { value: '', label: 'Cualquier actividad' },
  { value: 'last7', label: 'Escribieron en los últimos 7 días' },
  { value: 'last30', label: 'Escribieron en los últimos 30 días' },
  { value: 'last90', label: 'Escribieron en los últimos 90 días' },
  { value: 'older90', label: 'Sin actividad hace más de 90 días' },
] as const;
type ActivityFilter = (typeof ACTIVITY_FILTERS)[number]['value'];

interface RecipientPickerProps {
  /** Ids escogidos; se conservan al cambiar los filtros. */
  selected: ReadonlySet<string>;
  onChange: (selected: Set<string>) => void;
}

/** Sin teléfono no hay a dónde escribir; quien pidió la baja no debe recibir envíos masivos. */
function isSelectable(contact: Contact): boolean {
  return Boolean(contact.phone) && !contact.followUpOptedOut;
}

function displayName(contact: Contact): string {
  return contact.name ?? contact.pushName ?? 'Sin nombre';
}

/** Para que "jeronimo" encuentre "Jerónimo". */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function matchesText(contact: Contact, query: string): boolean {
  if (!query) return true;
  const digits = query.replace(/\D/g, '');
  if (digits && /^[\d\s+()-]+$/.test(query)) return (contact.phone ?? '').replace(/\D/g, '').includes(digits);
  return normalize(`${contact.name ?? ''} ${contact.pushName ?? ''}`).includes(normalize(query));
}

function matchesActivity(contact: Contact, filter: ActivityFilter, now: number): boolean {
  if (!filter) return true;
  const days = contact.lastInteractionAt ? (now - Date.parse(contact.lastInteractionAt)) / DAY_MS : Infinity;
  if (filter === 'older90') return days > 90;
  return days <= Number(filter.replace('last', ''));
}

const CONTROL_CLASS =
  'rounded-md border border-border bg-app px-[var(--space-5)] py-[var(--space-4)] text-sm text-ink focus:outline-none';

export function RecipientPicker({ selected, onChange }: RecipientPickerProps) {
  const catalog = useRecipientCatalog();
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState<ContactLifecycleStage | ''>('');
  const [activity, setActivity] = useState<ActivityFilter>('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [visibleCount, setVisibleCount] = useState(RENDER_STEP);
  const [now] = useState(() => Date.now());
  /** Última casilla marcada, para seleccionar un rango con Shift + clic. */
  const anchorId = useRef<string | null>(null);

  const matches = catalog.contacts.filter(
    (contact) =>
      (!onlySelected || selected.has(contact.id)) &&
      (!stage || contact.lifecycleStage === stage) &&
      matchesActivity(contact, activity, now) &&
      matchesText(contact, query.trim())
  );
  const selectableIds = matches.filter(isSelectable).map((contact) => contact.id);
  const selectedMatches = selectableIds.filter((id) => selected.has(id)).length;
  const allMatchesSelected = selectableIds.length > 0 && selectedMatches === selectableIds.length;
  const filtered = Boolean(query.trim() || stage || activity || onlySelected);
  const atLimit = selected.size >= MAX_SELECTED_RECIPIENTS;

  function setMany(ids: string[], checked: boolean) {
    const next = new Set(selected);
    for (const id of ids) {
      if (!checked) next.delete(id);
      else if (next.size < MAX_SELECTED_RECIPIENTS) next.add(id);
    }
    onChange(next);
  }

  function toggle(event: MouseEvent<HTMLInputElement>, id: string) {
    const checked = event.currentTarget.checked;
    const from = event.shiftKey && anchorId.current ? selectableIds.indexOf(anchorId.current) : -1;
    const to = selectableIds.indexOf(id);
    anchorId.current = id;
    setMany(from >= 0 ? selectableIds.slice(Math.min(from, to), Math.max(from, to) + 1) : [id], checked);
  }

  /** Cambiar un filtro vuelve la lista al principio. */
  function applyFilter(update: () => void) {
    update();
    setVisibleCount(RENDER_STEP);
  }

  function clearFilters() {
    applyFilter(() => {
      setQuery('');
      setStage('');
      setActivity('');
      setOnlySelected(false);
    });
  }

  function handleScroll(event: UIEvent<HTMLUListElement>) {
    const list = event.currentTarget;
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 200 && visibleCount < matches.length) {
      setVisibleCount((count) => count + RENDER_STEP);
    }
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-[var(--space-4)]">
      <legend className="mb-[var(--space-3)] text-xs font-semibold text-secondary">Destinatarios</legend>

      <div className="flex flex-wrap gap-[var(--space-4)]">
        <input
          type="search"
          value={query}
          onChange={(e) => applyFilter(() => setQuery(e.target.value))}
          // Enter dentro del formulario abriría la confirmación de envío.
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
          placeholder="Buscar por nombre o teléfono"
          aria-label="Buscar clientes"
          className={`min-w-52 flex-1 placeholder-secondary ${CONTROL_CLASS}`}
        />
        <select
          value={stage}
          onChange={(e) => applyFilter(() => setStage(e.target.value as ContactLifecycleStage | ''))}
          aria-label="Filtrar por etapa"
          className={CONTROL_CLASS}
        >
          <option value="">Todas las etapas</option>
          {CONTACT_LIFECYCLE_STAGES.map((value) => (
            <option key={value} value={value}>
              {LIFECYCLE_STAGE_LABELS[value]}
            </option>
          ))}
        </select>
        <select
          value={activity}
          onChange={(e) => applyFilter(() => setActivity(e.target.value as ActivityFilter))}
          aria-label="Filtrar por última actividad"
          className={CONTROL_CLASS}
        >
          {ACTIVITY_FILTERS.map((filter) => (
            <option key={filter.value} value={filter.value}>
              {filter.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-[var(--space-4)] text-xs">
        <label className="flex items-center gap-[var(--space-3)] font-semibold text-ink">
          <input
            type="checkbox"
            checked={allMatchesSelected}
            ref={(input) => {
              if (input) input.indeterminate = selectedMatches > 0 && !allMatchesSelected;
            }}
            disabled={catalog.loading || selectableIds.length === 0}
            onChange={() => setMany(selectableIds, !allMatchesSelected)}
          />
          {catalog.loading
            ? `Cargando clientes… ${catalog.contacts.length}${catalog.total ? ` de ${catalog.total}` : ''}`
            : `Seleccionar ${filtered ? 'los' : 'todos los'} ${selectableIds.length}${filtered ? ' que coinciden' : ''}`}
        </label>
        <div className="flex items-center gap-[var(--space-4)]" aria-live="polite">
          <button
            type="button"
            aria-pressed={onlySelected}
            disabled={selected.size === 0 && !onlySelected}
            onClick={() => applyFilter(() => setOnlySelected(!onlySelected))}
            className="font-semibold text-brand hover:underline disabled:text-secondary disabled:no-underline"
          >
            {onlySelected ? 'Ver todos los clientes' : `Ver seleccionados (${selected.size})`}
          </button>
          {selected.size > 0 && (
            <button
              type="button"
              onClick={() => {
                onChange(new Set());
                applyFilter(() => setOnlySelected(false));
              }}
              className="font-semibold text-secondary hover:underline"
            >
              Quitar selección
            </button>
          )}
        </div>
      </div>

      {atLimit && (
        <p className="text-xs text-danger">Llegaste al máximo de {MAX_SELECTED_RECIPIENTS} destinatarios por envío.</p>
      )}
      {catalog.error && (
        <p className="text-xs text-danger">
          {catalog.error}.{' '}
          <button type="button" onClick={catalog.retry} className="font-semibold underline">
            Reintentar
          </button>
        </p>
      )}

      <ul onScroll={handleScroll} className="max-h-[28rem] divide-y divide-border overflow-y-auto rounded-md border border-border bg-app">
        {matches.length === 0 ? (
          <li className="px-[var(--space-5)] py-[var(--space-4)] text-xs text-secondary">
            {catalog.loading ? 'Cargando...' : 'No hay clientes que coincidan. '}
            {!catalog.loading && filtered && (
              <button type="button" onClick={clearFilters} className="font-semibold text-brand hover:underline">
                Limpiar filtros
              </button>
            )}
          </li>
        ) : (
          matches.slice(0, visibleCount).map((contact) => (
            <li key={contact.id}>
              <label
                className={`flex select-none items-center gap-[var(--space-4)] px-[var(--space-5)] py-[var(--space-4)] text-sm ${
                  isSelectable(contact) ? 'cursor-pointer hover:bg-surface' : 'opacity-50'
                } ${selected.has(contact.id) ? 'bg-surface' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={selected.has(contact.id)}
                  disabled={!isSelectable(contact)}
                  // onClick y no onChange: es el que informa si venía con Shift.
                  onClick={(e) => toggle(e, contact.id)}
                  onChange={() => {}}
                />
                <span className="min-w-0 flex-1 truncate text-ink">{displayName(contact)}</span>
                <span className="hidden shrink-0 text-xs text-secondary sm:inline">
                  {LIFECYCLE_STAGE_LABELS[contact.lifecycleStage]}
                </span>
                <span className="w-32 shrink-0 text-right text-xs text-secondary">
                  {contact.followUpOptedOut ? 'No recibe mensajes' : contact.phone || 'Sin teléfono'}
                </span>
              </label>
            </li>
          ))
        )}
      </ul>
      <p className="text-xs text-secondary">Tip: marca una casilla y con Shift + clic en otra seleccionas todas las del medio.</p>
    </fieldset>
  );
}
