export type WikiProvider = 'english' | 'huiji';
export type WikiLanguage = 'zh' | 'en';

export type WikiParentInput = {
 id?: string;
 name: string;
 zh?: string;
 category?: string;
 officialWiki?: string;
};

export type WikiResolveInput = {
 id?: string;
 name: string;
 zh?: string;
 category?: string;
 officialWiki?: string;
 parent?: WikiParentInput;
 /** Optional runtime-loaded Huiji canonical title map (keyed by item id or normalized English name). */
 huijiMap?: Readonly<Record<string, string>>;
};

export type ResolvedWikiLink = {
 provider: WikiProvider;
 url: string;
 direct: boolean;
 labelZh: string;
 labelEn: string;
 resolvedFromParent?: boolean;
};

export type WikiCatalogItem = {
 id: string;
 name: string;
 zh?: string;
 category?: string;
 detail?: { wiki?: string };
};

const WIKI_HOSTS: Readonly<Record<WikiProvider, string>> = {
 english: 'wiki.warframe.com',
 huiji: 'warframe.huijiwiki.com',
};

const WIKI_SEARCH_BASES: Readonly<Record<WikiProvider, string>> = {
 english: 'https://wiki.warframe.com/w/Special:Search',
 huiji: 'https://warframe.huijiwiki.com/index.php',
};

const WIKI_LABELS: Readonly<Record<WikiProvider, { labelZh: string; labelEn: string }>> = {
 english: { labelZh: '英文 Wiki', labelEn: 'English Wiki' },
 huiji: { labelZh: '灰机 Wiki', labelEn: 'Huiji Wiki' },
};

/**
 * Verified canonical Huiji Wiki article titles (L1).
 * Only entries known with certainty belong here so direct `/wiki/...` links never produce 404 red-links.
 * Keys may be exact catalog item IDs or lowercase normalized English names.
 */
const BUILTIN_HUIJI_OVERRIDES: Readonly<Record<string, string>> = {
 'akimbo slip shot': '双枪滑射',
 '/Lotus/Upgrades/CosmeticEnhancers/Offensive/AmmoEfficiencyOnSliding': '双枪滑射',
};

let runtimeHuijiMap: Readonly<Record<string, string>> = {};

const GENERIC_COMPONENT_NAMES: ReadonlySet<string> = new Set([
 'blueprint', 'chassis', 'neuroptics', 'systems', 'barrel', 'receiver', 'stock',
 'blade', 'handle', 'link', 'string', 'grip', 'upperlimb', 'lowerlimb',
 'upper limb', 'lower limb', 'ornament', 'pouch', 'stars', 'boot', 'gauntlet',
 'head', 'avionics', 'engines', 'fuselage', 'hilt', 'guard', 'carapace',
 'cerebrum', 'harness', 'wings', 'aegis', 'limb', 'casing', 'capsule', 'pod',
 'weapon pod',
]);

const COMPONENT_EN_SUFFIX_RE = /\s+(?:Blueprint|Chassis|Neuroptics|Systems|Barrel|Receiver|Stock|Blade|Handle|Link|String|Grip|Gauntlet|Hilt|Guard|Carapace|Cerebrum|Harness|Wings|Avionics|Engines|Fuselage)$/i;
const BLUEPRINT_ZH_SUFFIX_RE = /\s*(?:蓝图|总图)$/;
const BLUEPRINT_EN_SUFFIX_RE = /\s+Blueprint$/i;
const HUIJI_MIDDLE_DOT_RE = /\s*[·・•]\s*/g;
const HUIJI_CJK_SPACE_RE = /(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g;

function normalizeOverrideKey(name: string): string {
 return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function stripSuffixIfNonEmpty(value: string, pattern: RegExp): string {
 const stripped = value.replace(pattern, '').trim();
 return stripped || value;
}

/**
 * Matches desktop/src-tauri/src/main.rs `open_wiki` validator strictly:
 * https only, whitelisted host, no credentials, no explicit non-default port.
 */
export function validateWikiUrl(url: string | null | undefined, provider?: WikiProvider): string | null {
 if (typeof url !== 'string') return null;
 const trimmed = url.trim();
 if (!trimmed) return null;
 let parsed: URL;
 try {
  parsed = new URL(trimmed);
 } catch {
  return null;
 }
 if (parsed.protocol !== 'https:') return null;
 if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null;
 const host = parsed.hostname.toLowerCase();
 if (provider) {
  if (host !== WIKI_HOSTS[provider]) return null;
 } else if (host !== WIKI_HOSTS.english && host !== WIKI_HOSTS.huiji) {
  return null;
 }
 return parsed.toString();
}

export function isSupportedWikiUrl(url: string | null | undefined): boolean {
 return validateWikiUrl(url) !== null;
}

export function wikiProviderOrder(lang: WikiLanguage): readonly [WikiProvider, WikiProvider] {
 return lang === 'en' ? ['english', 'huiji'] : ['huiji', 'english'];
}

export function setHuijiCanonicalMap(map: Readonly<Record<string, string>> | null): void {
 if (!map) {
  runtimeHuijiMap = {};
  return;
 }
 const normalized: Record<string, string> = {};
 for (const [key, value] of Object.entries(map)) {
  if (typeof value !== 'string' || !value.trim()) continue;
  const trimmedKey = key.trim();
  if (!trimmedKey) continue;
  normalized[trimmedKey] = value.trim();
  if (!trimmedKey.startsWith('/')) {
   normalized[normalizeOverrideKey(trimmedKey)] = value.trim();
  }
 }
 runtimeHuijiMap = normalized;
}

export function getHuijiCanonicalMap(): Readonly<Record<string, string>> {
 return runtimeHuijiMap;
}

export function isComponentOrBlueprint(input: { name: string; zh?: string; category?: string }): boolean {
 if (input.category) {
  return input.category === 'component';
 }
 const enName = input.name.trim();
 const zhName = (input.zh ?? '').trim();
 if (enName) {
  const lower = normalizeOverrideKey(enName);
  if (GENERIC_COMPONENT_NAMES.has(lower)) return true;
  if (COMPONENT_EN_SUFFIX_RE.test(enName)) return true;
 }
 if (zhName && BLUEPRINT_ZH_SUFFIX_RE.test(zhName)) return true;
 return false;
}

/**
 * L2 Huiji search query normalization:
 * - Prefer Chinese name when valid (non-empty and free of replacement chars).
 * - Strip in-game middle-dot separators (`·`, `・`, `•`) that break Huiji title/search matching.
 * - Strip trailing blueprint suffix (`蓝图` / `总图` or `Blueprint`) when a non-empty stem remains.
 * - Preserve special characters (e.g. `A & B/#?`) safely.
 */
export function normalizeHuijiQuery(name: string, zh = ''): string {
 const rawZh = zh.trim();
 if (rawZh && !rawZh.includes('\uFFFD')) {
  const withoutBlueprint = stripSuffixIfNonEmpty(rawZh, BLUEPRINT_ZH_SUFFIX_RE);
  const noDots = withoutBlueprint.replace(HUIJI_MIDDLE_DOT_RE, '').trim();
  const compact = (noDots || withoutBlueprint).replace(HUIJI_CJK_SPACE_RE, '').trim();
  return compact || withoutBlueprint;
 }
 const rawEn = name.trim();
 return stripSuffixIfNonEmpty(rawEn, BLUEPRINT_EN_SUFFIX_RE);
}

function buildHuijiDirectUrl(titleOrUrl: string): string | null {
 const trimmed = titleOrUrl.trim();
 if (!trimmed) return null;
 if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) {
  return validateWikiUrl(trimmed, 'huiji');
 }
 const cleaned = trimmed.replace(/^\/+/, '');
 if (!cleaned) return null;
 const encodedPath = cleaned
  .split('/')
  .map(segment => encodeURIComponent(segment.replace(/ /g, '_')))
  .join('/');
 return validateWikiUrl(`https://${WIKI_HOSTS.huiji}/wiki/${encodedPath}`, 'huiji');
}

function lookupHuijiOverride(
 target: { id?: string; name: string },
 extraMap?: Readonly<Record<string, string>>,
): string | null {
 const id = target.id?.trim();
 const normName = normalizeOverrideKey(target.name);
 const sources: Readonly<Record<string, string>>[] = [];
 if (extraMap) sources.push(extraMap);
 sources.push(runtimeHuijiMap, BUILTIN_HUIJI_OVERRIDES);

 for (const map of sources) {
  if (id && Object.hasOwn(map, id)) {
   const url = buildHuijiDirectUrl(map[id]);
   if (url) return url;
  }
  if (normName) {
   const exactKey = target.name.trim();
   if (exactKey && Object.hasOwn(map, exactKey)) {
    const url = buildHuijiDirectUrl(map[exactKey]);
    if (url) return url;
   }
   if (Object.hasOwn(map, normName)) {
    const url = buildHuijiDirectUrl(map[normName]);
    if (url) return url;
   }
  }
 }
 return null;
}

function buildSearchUrl(provider: WikiProvider, query: string): string {
 if (provider === 'huiji') {
  return `${WIKI_SEARCH_BASES.huiji}?title=%E7%89%B9%E6%AE%8A:%E6%90%9C%E7%B4%A2&profile=default&search=${encodeURIComponent(query)}&fulltext=1`;
 }
 return `${WIKI_SEARCH_BASES.english}?search=${encodeURIComponent(query)}`;
}

function makeResolved(
 provider: WikiProvider,
 url: string,
 direct: boolean,
 resolvedFromParent?: boolean,
): ResolvedWikiLink {
 const labels = WIKI_LABELS[provider];
 return resolvedFromParent
  ? { provider, url, direct, ...labels, resolvedFromParent: true }
  : { provider, url, direct, ...labels };
}

export function resolveWikiLink(provider: WikiProvider, input: WikiResolveInput): ResolvedWikiLink {
 const component = isComponentOrBlueprint(input);

 if (provider === 'english') {
  const direct = validateWikiUrl(input.officialWiki, 'english');
  if (direct) return makeResolved('english', direct, true);

  if (component && input.parent) {
   const parentDirect = validateWikiUrl(input.parent.officialWiki, 'english');
   if (parentDirect) return makeResolved('english', parentDirect, true, true);
   const parentQuery = input.parent.name.trim();
   if (parentQuery) return makeResolved('english', buildSearchUrl('english', parentQuery), false, true);
  }

  const rawEn = input.name.trim();
  const query = component ? stripSuffixIfNonEmpty(rawEn, BLUEPRINT_EN_SUFFIX_RE) : rawEn;
  return makeResolved('english', buildSearchUrl('english', query), false);
 }

 // Huiji 3-layer deterministic resolution:
 // L1: Verified canonical override map (item-level)
 const directHuiji = lookupHuijiOverride(input, input.huijiMap);
 if (directHuiji) return makeResolved('huiji', directHuiji, true);

 // Component -> parent fallback (check parent L1 override, then parent L2 normalized search)
 if (component && input.parent) {
  const parentDirectHuiji = lookupHuijiOverride(input.parent, input.huijiMap);
  if (parentDirectHuiji) return makeResolved('huiji', parentDirectHuiji, true, true);
  const parentQuery = normalizeHuijiQuery(input.parent.name, input.parent.zh ?? '');
  if (parentQuery) return makeResolved('huiji', buildSearchUrl('huiji', parentQuery), false, true);
 }

 // L2: Normalized Huiji Special:Search
 const query = normalizeHuijiQuery(input.name, input.zh ?? '');
 return makeResolved('huiji', buildSearchUrl('huiji', query), false);
}

export function resolveWikiLinks(input: WikiResolveInput, lang: WikiLanguage = 'zh'): ResolvedWikiLink[] {
 return wikiProviderOrder(lang).map(provider => resolveWikiLink(provider, input));
}

export function resolveWikiTarget(input: WikiResolveInput, lang: WikiLanguage): ResolvedWikiLink {
 const [primary] = wikiProviderOrder(lang);
 return resolveWikiLink(primary, input);
}

export const resolvePreferredWiki = resolveWikiTarget;

/**
 * Resolves an unambiguous upstream crafted parent for a component/blueprint item
 * (following single-parent links up to `maxHops`, e.g. Systems Blueprint -> Systems -> Warframe).
 */
export function resolveWikiParent(
 itemId: string,
 items: ReadonlyMap<string, WikiCatalogItem>,
 parentIndex: ReadonlyMap<string, readonly { itemId: string }[]>,
 getOfficialWiki?: (id: string) => string | undefined,
 maxHops = 2,
): WikiParentInput | undefined {
 const current = items.get(itemId);
 if (!current || !isComponentOrBlueprint(current)) return undefined;
 if (validateWikiUrl(getOfficialWiki?.(itemId) ?? current.detail?.wiki, 'english')) return undefined;

 const visited = new Set<string>([itemId]);
 let cursorId = itemId;
 let best: WikiParentInput | undefined;

 for (let hop = 0; hop < maxHops; hop++) {
  const edges = parentIndex.get(cursorId);
  if (!edges || edges.length !== 1) break;
  const nextId = edges[0].itemId;
  if (visited.has(nextId)) break;
  visited.add(nextId);

  const candidate = items.get(nextId);
  if (!candidate) break;
  const candidateWiki = validateWikiUrl(getOfficialWiki?.(nextId) ?? candidate.detail?.wiki, 'english') ?? undefined;
  best = {
   id: candidate.id,
   name: candidate.name,
   zh: candidate.zh,
   category: candidate.category,
   officialWiki: candidateWiki,
  };
  if (candidateWiki || !isComponentOrBlueprint(candidate)) {
   return best;
  }
  cursorId = nextId;
 }

 return best;
}

export function wikiUrl(
 provider: WikiProvider,
 name: string,
 zh = '',
 options?: Omit<WikiResolveInput, 'name' | 'zh'>,
): string {
 return resolveWikiLink(provider, { ...options, name, zh }).url;
}
