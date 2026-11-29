import { useEffect, useState } from 'react';
import { callDatabase } from './database.js';

export function useDatabaseCatalog() {
  const [catalog, setCatalog] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    callDatabase('list_variables').then(
      data => { if (current) setCatalog({ status: 'ready', data }); },
      error => { if (current) setCatalog({ status: 'error', error }); },
    );
    return () => { current = false; };
  }, [attempt]);
  return { ...catalog, retry: () => { setCatalog({ status: 'loading' }); setAttempt(value => value + 1); } };
}
