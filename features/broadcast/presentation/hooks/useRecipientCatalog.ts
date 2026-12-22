'use client';

import { useEffect, useState } from 'react';
import { searchContacts, type Contact } from '@/features/contacts';

/** Máximo que entrega el backend por página (`PageSizeSupport.MAX_SIZE`). */
const PAGE_SIZE = 200;
const PARALLEL_REQUESTS = 4;

/**
 * Todo el catálogo de clientes en memoria, para filtrar al instante y poder seleccionar de una vez
 * todo lo que coincide. Se va mostrando a medida que llegan las páginas.
 */
export function useRecipientCatalog() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    // Por id: si alguien escribe durante la carga, el orden cambia y un contacto puede repetirse.
    const byId = new Map<string, Contact>();
    const add = (batch: Contact[]) => {
      batch.forEach((contact) => byId.set(contact.id, contact));
      if (active) setContacts([...byId.values()]);
    };

    async function load() {
      const first = await searchContacts({}, 0, PAGE_SIZE);
      if (!active) return;
      setTotal(first.totalElements);
      add(first.content);
      for (let page = 1; active && page < first.totalPages; page += PARALLEL_REQUESTS) {
        const count = Math.min(PARALLEL_REQUESTS, first.totalPages - page);
        const results = await Promise.all(
          Array.from({ length: count }, (_, i) => searchContacts({}, page + i, PAGE_SIZE))
        );
        add(results.flatMap((result) => result.content));
      }
    }

    load()
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'No se pudieron cargar los clientes');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  function retry() {
    setError(null);
    setLoading(true);
    setAttempt((value) => value + 1);
  }

  return { contacts, total, loading, error, retry };
}
