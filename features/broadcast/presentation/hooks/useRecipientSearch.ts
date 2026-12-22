'use client';

import { useEffect, useState } from 'react';
import { searchContacts, type Contact, type ContactLifecycleStage } from '@/features/contacts';

const SEARCH_DEBOUNCE_MS = 300;

/** Una página del catálogo de clientes para escoger destinatarios, filtrada en el backend. */
export function useRecipientSearch() {
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState<ContactLifecycleStage | ''>('');
  const [page, setPage] = useState(0);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      searchContacts({ q: query, stage: stage || undefined }, page)
        .then((result) => {
          if (!active) return;
          setContacts(result.content);
          setTotalPages(result.totalPages);
          setError(null);
        })
        .catch((err: unknown) => {
          if (active) setError(err instanceof Error ? err.message : 'No se pudieron cargar los clientes');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, stage, page]);

  return {
    query,
    stage,
    page,
    contacts,
    totalPages,
    loading,
    error,
    goToPage: setPage,
    changeQuery: (value: string) => {
      setQuery(value);
      setPage(0);
    },
    changeStage: (value: ContactLifecycleStage | '') => {
      setStage(value);
      setPage(0);
    },
  };
}
