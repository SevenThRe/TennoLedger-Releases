const jsonCache = new Map<string, Promise<unknown>>();

export function fetchJsonCached<T>(url: string, errorMessage?: string): Promise<T> {
  const existing = jsonCache.get(url);
  if (existing) return existing as Promise<T>;
  const request = fetch(url)
    .then(response => {
      if (!response.ok) {
        throw new Error(errorMessage ?? `Failed to load ${url} (${response.status})`);
      }
      return response.json() as Promise<T>;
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
