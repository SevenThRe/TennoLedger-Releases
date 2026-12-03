type LoadObserver = (url: string, durationMs: number) => void;

const jsonCache = new Map<string, Promise<unknown>>();
let loadObserver: LoadObserver | null = null;

export function setStaticDataLoadObserver(observer: LoadObserver | null): void {
  loadObserver = observer;
}

export function fetchJsonCached<T>(url: string, errorMessage?: string): Promise<T> {
  const existing = jsonCache.get(url);
  if (existing) return existing as Promise<T>;
  const startedAt = loadObserver !== null && typeof performance !== 'undefined' ? performance.now() : -1;
  const request = fetch(url)
    .then(response => {
      if (!response.ok) {
        throw new Error(errorMessage ?? `Failed to load ${url} (${response.status})`);
      }
      return response.json() as Promise<T>;
    })
    .then(data => {
      if (startedAt >= 0 && loadObserver !== null && typeof performance !== 'undefined') {
        loadObserver(url, performance.now() - startedAt);
      }
      return data;
    })
    .catch(error => {
      if (jsonCache.get(url) === request) jsonCache.delete(url);
      throw error;
    });
  jsonCache.set(url, request);
  return request;
}

export function clearStaticDataCache(url?: string): void {
  if (url === undefined) jsonCache.clear();
  else jsonCache.delete(url);
}
