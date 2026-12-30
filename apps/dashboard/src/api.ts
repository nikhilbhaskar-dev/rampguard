import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface ErrorBody {
  error?: { code: string; message: string; fields?: { path: string; message: string }[] };
}

export async function callApi<Body>(method: string, path: string, body?: unknown): Promise<Body> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Rampguard cannot be reached. Check that the API is running.');
  }
  if (response.status === 204) return undefined as Body;
  const reply: unknown = await response.json().catch(() => ({}));
  if (response.ok) return reply as Body;

  const { error } = reply as ErrorBody;
  if (!error) {
    throw new ApiError(response.status, 'OFFLINE', 'Rampguard cannot be reached. Check that the API is running.');
  }
  const details = error.fields?.map((field) => `${field.path || 'Form'}: ${field.message}`).join('. ');
  throw new ApiError(response.status, error.code, details ?? error.message);
}

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong.';

export interface Resource<Data> {
  data: Data | undefined;
  error: ApiError | undefined;
  reload: () => void;
}

/**
 * Loads a path and, with `pollMs`, keeps it fresh. A hidden tab does not poll, so a forgotten one
 * does not keep the database awake. After a failure the last good data stays on screen.
 */
export function useResource<Data>(path: string, pollMs?: number): Resource<Data> {
  const [result, setResult] = useState<{ path: string; data?: Data; error?: ApiError }>({ path });
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    let timer: number | undefined;
    const load = async (): Promise<void> => {
      if (!document.hidden) {
        try {
          const data = await callApi<Data>('GET', path);
          if (isCurrent) setResult({ path, data });
        } catch (error) {
          if (isCurrent && error instanceof ApiError) {
            setResult((old) => ({ ...(old.path === path ? old : { path }), error }));
          }
        }
      }
      if (isCurrent && pollMs !== undefined) timer = window.setTimeout(() => void load(), pollMs);
    };
    void load();
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [path, pollMs, turn]);

  const reload = useCallback(() => {
    setTurn((old) => old + 1);
  }, []);
  // While a new path loads, never show the previous path's data under the new heading.
  const isMatching = result.path === path;
  return {
    data: isMatching ? result.data : undefined,
    error: isMatching ? result.error : undefined,
    reload,
  };
}

/** Runs a change and tracks "busy" and "failed" for the button that started it. */
export function useAction(): {
  isBusy: boolean;
  error: string | undefined;
  run: (work: () => Promise<void>) => Promise<void>;
} {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = useCallback(async (work: () => Promise<void>) => {
    setIsBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setIsBusy(false);
    }
  }, []);
  return { isBusy, error, run };
}
