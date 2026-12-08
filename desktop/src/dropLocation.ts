export type LocationData = {
  nodes: Record<
    string,
    {
      name: string;
      zh: string;
      planet: string;
      planetZh: string;
      missionType?: string;
      faction?: string;
      minLevel?: number;
      maxLevel?: number;
      tileset?: string;
      nextNodes?: string[];
    }
  >;
  planets?: Record<string, string>;
};

const BOUNTY_PHRASES: readonly [RegExp, string][] = [
  [/\bPROFIT-TAKER\s*-\s*PHASE\s*(\d+)/i, '利润收割者 · 阶段 $1'],
  [/\bPROFIT-TAKER\b/i, '利润收割者'],
  [/\bArcana Isolation Vault\b/i, '奥秘隔离库'],
  [/\bIsolation Vault\b/i, '隔离库'],
  [/\bCetus Bounty\b/i, '希图斯赏金'],
  [/\bOrb Vallis Bounty\b/i, '奥布山谷赏金'],
  [/\bCambion Drift Bounty\b/i, '魔胎之境赏金'],
  [/\bZariman Bounty\b/i, '扎里曼赏金'],
  [/\bCavia Bounty\b/i, '科维兽赏金'],
  [/\bPlague Star\b/i, '瘟疫之星'],
  [/\bGhoul Purge\b/i, '尸鬼净化'],
  [/\bNarmer\b/i, '合一众'],
  [/\bSteel Path\b/i, '钢铁之路'],
];

const STANDALONE_ZH: Record<string, string> = {
  'Sanctuary Onslaught': '圣殿突袭',
  'Elite Sanctuary Onslaught': '精英圣殿突袭',
  'Deep Archimedea': '深层科研',
  'Temporal Archimedea': '时光科研',
};

function translateMissionTag(raw: string, missionZh: Record<string, string>): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  if (missionZh[trimmed]) return missionZh[trimmed];

  // Level X - Y <bounty or activity>
  const levelMatch = trimmed.match(/^Level\s+(\d+)\s*-\s*(\d+)(?:\s+(.+))?$/i);
  if (levelMatch) {
    const [, low, high, rest] = levelMatch;
    const range = low === high ? `等级 ${low}` : `等级 ${low}-${high}`;
    if (!rest) return range;
    let body = rest.trim();
    if (missionZh[body]) return `${range} ${missionZh[body]}`;
    for (const [pattern, replacement] of BOUNTY_PHRASES) {
      body = body.replace(pattern, replacement);
    }
    return `${range} ${body}`;
  }

  let out = trimmed;
  for (const [pattern, replacement] of BOUNTY_PHRASES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Match complete planet/node pairs, never translate a same-named node on another planet. */
export function dropLocationTranslator(data: LocationData, en = false, missionZh: Record<string, string> = {}) {
  const nodes = new Map<string, Set<string>>();
  const planets = data.planets ?? {};

  const addNode = (planet: string, name: string, zh: string) => {
    const key = `${planet}/${name}`;
    const values = nodes.get(key) ?? new Set<string>();
    values.add(zh);
    nodes.set(key, values);
  };

  for (const n of Object.values(data.nodes)) {
    if (!n.zh || n.zh.includes('\uFFFD')) continue;
    addNode(n.planet, n.name, n.zh);
    if (n.planet.endsWith(' Proxima')) {
      addNode(n.planet.slice(0, -' Proxima'.length), n.name, n.zh);
    }
  }

  return (source: string) => {
    if (en) return source;
    let value = source;
    if (STANDALONE_ZH[value.trim()]) {
      return STANDALONE_ZH[value.trim()];
    }
    for (const [eng, zh] of Object.entries(STANDALONE_ZH)) {
      if (value.startsWith(eng)) {
        value = zh + value.slice(eng.length);
        break;
      }
    }
    value = value.replace(/^Planet:\s*(.+)$/i, (_, p: string) => planets[p.trim()] ?? p.trim());
    value = value.replace(/^([^/()]+)\/([^(),]+)(.*)$/, (_, planet: string, node: string, tail: string) => {
      const names = nodes.get(`${planet}/${node.trim()}`);
      const zh = names?.size === 1 ? [...names][0] : node.trim();
      return `${planets[planet] ?? planet}/${zh}${node.endsWith(' ') ? ' ' : ''}${tail}`;
    });
    value = value.replace(/\(([^()]*)\)/g, (_, mission: string) => `(${translateMissionTag(mission, missionZh)})`);
    return value.replace(/, Rotation ([A-Z0-9]+)\b/gi, ', 轮次 $1');
  };
}
