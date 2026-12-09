import type { ResolvedBuildLoadout } from '../assistant/loadoutModel.ts';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function exportLoadoutAsPng(resolved: ResolvedBuildLoadout, en: boolean): boolean {
  if (typeof document === 'undefined') return false;
  const width = 1080;
  const height = 660;
  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.scale(dpr, dpr);

  // Dark Orokin obsidian background
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0c1018');
  bg.addColorStop(1, '#141a26');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Gold border
  ctx.strokeStyle = 'rgba(214, 178, 102, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(12, 12, width - 24, height - 24);

  const equipName = en
    ? resolved.equipment.name
    : resolved.equipment.zh || resolved.equipment.name;

  // Header
  ctx.fillStyle = '#e7c981';
  ctx.font = '700 26px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(resolved.draft.title || equipName, 36, 58);

  ctx.fillStyle = '#9aa8bf';
  ctx.font = '500 15px "Segoe UI", "Microsoft YaHei", sans-serif';
  const subParts = [
    equipName,
    `${resolved.capacityUsed}/${resolved.capacityTotal} ${en ? 'Cap' : '容量'}`,
    `~${resolved.estimatedFormaCount} Forma`,
  ];
  if (resolved.draft.valenceBonus) {
    subParts.push(
      `${resolved.draft.valenceBonus.pct}% ${resolved.draft.valenceBonus.element.toUpperCase()}`,
    );
  }
  ctx.fillText(subParts.join('  ·  '), 36, 86);

  // Hero metrics on top right
  const summary = resolved.statSummary;
  const heroPairs: [string, string][] = [];
  if (summary?.kind === 'weapon') {
    heroPairs.push([en ? 'BURST DPS' : '爆发 DPS', Math.round(summary.burstDpsIndex).toLocaleString('en-US')]);
    heroPairs.push([en ? 'SUSTAINED' : '持续 DPS', Math.round(summary.sustainedDpsIndex).toLocaleString('en-US')]);
    if (summary.dotDpsIndex && summary.dotDpsIndex > 0) {
      heroPairs.push(['DoT DPS', Math.round(summary.dotDpsIndex).toLocaleString('en-US')]);
    }
  } else if (summary?.kind === 'warframe') {
    if (summary.estimatedEhp) {
      heroPairs.push(['EHP', Math.round(summary.estimatedEhp.totalEhp).toLocaleString('en-US')]);
    }
    heroPairs.push([
      en ? 'STR / DUR / RNG / EFF' : '强/持/范/效',
      `${summary.strengthPct}/${summary.durationPct}/${summary.rangePct}/${summary.efficiencyPct}%`,
    ]);
  }

  let hx = width - 36;
  for (let i = heroPairs.length - 1; i >= 0; i--) {
    const [lbl, val] = heroPairs[i];
    const boxW = 170;
    hx -= boxW;
    drawRoundedRect(ctx, hx, 28, boxW, 64, 8);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(214, 178, 102, 0.25)';
    ctx.stroke();

    ctx.fillStyle = '#8b9ab5';
    ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText(lbl, hx + 12, 48);

    ctx.fillStyle = i === 0 ? '#f0cf7b' : '#6ee7b7';
    ctx.font = '700 20px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText(val, hx + 12, 78);
    hx -= 12;
  }

  // Slots grid
  const topSlots = resolved.slots.filter(
    s => s.slotKind === 'aura' || s.slotKind === 'stance' || s.slotKind === 'posture' || s.slotKind === 'exilus',
  );
  const mainSlots = resolved.slots.filter(s => s.slotKind === 'main');
  const arcaneSlots = resolved.slots.filter(s => s.slotKind === 'arcane');

  const drawSlotCard = (
    slot: (typeof resolved.slots)[number],
    x: number,
    y: number,
    w: number,
    h: number,
    badge?: string,
  ) => {
    drawRoundedRect(ctx, x, y, w, h, 8);
    const hasItem = Boolean(slot.itemId || slot.riven);
    ctx.fillStyle = hasItem ? 'rgba(26, 35, 52, 0.94)' : 'rgba(18, 24, 36, 0.65)';
    ctx.fill();
    ctx.strokeStyle = hasItem ? 'rgba(214, 178, 102, 0.42)' : 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (badge) {
      ctx.fillStyle = 'rgba(214, 178, 102, 0.85)';
      ctx.font = '700 11px "Segoe UI", sans-serif';
      ctx.fillText(badge, x + 10, y + 18);
    }

    if (hasItem) {
      const drainStr =
        slot.slotKind === 'arcane'
          ? `R${slot.targetRank}`
          : `${slot.effectiveDrain} · R${slot.targetRank}`;
      ctx.fillStyle = slot.polarityMatch === 'match' ? '#6ee7b7' : '#cbd5e1';
      ctx.font = '600 12px "Segoe UI", sans-serif';
      const dw = ctx.measureText(drainStr).width;
      ctx.fillText(drainStr, x + w - dw - 10, y + 18);

      const label = en ? slot.name : slot.zh || slot.name;
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 14px "Segoe UI", "Microsoft YaHei", sans-serif';
      const clipped = label.length > 20 ? `${label.slice(0, 19)}…` : label;
      ctx.fillText(clipped, x + 10, y + 48);

      if (slot.effectPreview) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '400 11px "Segoe UI", "Microsoft YaHei", sans-serif';
        const eff = slot.effectPreview.length > 30 ? `${slot.effectPreview.slice(0, 29)}…` : slot.effectPreview;
        ctx.fillText(eff, x + 10, y + 72);
      }
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = '500 13px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillText(en ? 'Empty' : '空槽位', x + 10, y + h / 2 + 4);
    }
  };

  let curY = 114;
  if (topSlots.length > 0) {
    const cardW = 240;
    const gap = 14;
    const totalW = topSlots.length * cardW + (topSlots.length - 1) * gap;
    let sx = (width - totalW) / 2;
    for (const s of topSlots) {
      drawSlotCard(s, sx, curY, cardW, 92, s.slotKind.toUpperCase());
      sx += cardW + gap;
    }
    curY += 108;
  }

  const cols = resolved.templateId === 'companion' ? 5 : 4;
  const gap = 14;
  const cardW = (width - 72 - (cols - 1) * gap) / cols;
  const cardH = 116;
  mainSlots.forEach((slot, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = 36 + c * (cardW + gap);
    const y = curY + r * (cardH + gap);
    drawSlotCard(slot, x, y, cardW, cardH, `#${idx + 1}`);
  });
  curY += Math.ceil(mainSlots.length / cols) * (cardH + gap) + 8;

  if (arcaneSlots.length > 0) {
    const arcW = 280;
    const totalW = arcaneSlots.length * arcW + (arcaneSlots.length - 1) * gap;
    let sx = (width - totalW) / 2;
    for (const s of arcaneSlots) {
      drawSlotCard(s, sx, curY, arcW, 88, 'ARCANE');
      sx += arcW + gap;
    }
  }

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '500 12px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText('TennoLedger · Loadout Snapshot', 36, height - 24);
  if (summary?.kind === 'weapon' && summary.activeElements.length > 0) {
    const elText = summary.activeElements.join(' · ');
    const ew = ctx.measureText(elText).width;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(elText, width - 36 - ew, height - 24);
  }

  const safeName = (resolved.draft.title || equipName)
    .replace(/[\\/:*?"<>|]/g, '_')
    .slice(0, 60);
  const link = document.createElement('a');
  link.download = `${safeName}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
  return true;
}
