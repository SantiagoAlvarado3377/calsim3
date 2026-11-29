import { useEffect, useState } from 'react';
import { callDatabase } from './database.js';

export function useDatabaseValues(variable) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    let current = true;
    callDatabase('read_variable_values', { variableId: variable.id }).then(
      data => { if (current) setLoaded({ variable, attempt, data, status: 'ready' }); },
      error => { if (current) setLoaded({ variable, attempt, error, status: 'error' }); },
    );
    return () => { current = false; };
  }, [variable, attempt]);
  const result = loaded?.variable === variable && loaded.attempt === attempt ? loaded : { status: 'loading' };
  return { ...result, retry: () => setAttempt(value => value + 1) };
}
