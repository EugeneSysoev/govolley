import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { api } from '@/lib/api';

export function usePackageData<T>(path: string, schema: z.ZodType<T>, token: string) {
  const [result, setResult] = useState<{ token: string; path: string; data?: T; error?: string }>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current: AbortController | undefined;
    function refresh() {
      current?.abort();
      const request = new AbortController();
      current = request;
      void api(path, schema, { signal: request.signal }, token).then((data) => {
        if (!request.signal.aborted) setResult({ token, path, data });
      }).catch((err: unknown) => {
        if (!request.signal.aborted) setResult({ token, path, error: err instanceof Error ? err.message : 'Ошибка загрузки' });
      });
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => { current?.abort(); window.removeEventListener('focus', refresh); };
  }, [path, schema, token, revision]);
  const active = result?.token === token && result.path === path ? result : undefined;
  return { data: active?.data, error: active?.error, reload: () => setRevision((r) => r + 1) };
}
