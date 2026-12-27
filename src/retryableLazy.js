import { lazy, useCallback, useMemo, useState } from 'react';

// React.lazy caches a rejected import for the lifetime of that lazy type.
// Recreating the type is what lets Try again refetch Progress/Template after
// a gym offline miss or a stale deploy hash, without a full page reload.
export function useRetryableLazy(importer) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  const LazyComponent = useMemo(() => lazy(importer), [importer, attempt]);
  return { LazyComponent, retry, attempt };
}
