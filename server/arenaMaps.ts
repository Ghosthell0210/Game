import { ArenaMapData, ArenaMapKey, ArenaObstacle, Vec2 } from '../shared/types.ts';

const ARENA_W = 1600;
const ARENA_H = 1000;

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildBalancedSpawns(): Vec2[][] {
  // 3 escuadrones equidistantes del centro (800, 500) con 5 soldados por escuadrón
  const anchors: { cx: number; cy: number; angle: number }[] = [
    { cx: 245, cy: 215, angle: 0.52 },
    { cx: 1355, cy: 215, angle: Math.PI - 0.52 },
    { cx: 800, cy: 845, angle: -Math.PI / 2 },
  ];

  const offsets = [
    { fwd: 18, side: -32 },
    { fwd: 18, side: 32 },
    { fwd: -28, side: 0 }, // francotirador retrasado
    { fwd: -12, side: -46 }, // médico
    { fwd: 34, side: 0 }, // vanguardia CQB al frente
  ];

  return anchors.map((a) => {
    const fx = Math.cos(a.angle);
    const fy = Math.sin(a.angle);
    const sx = -fy;
    const sy = fx;
    return offsets.map((o) => ({
      x: Math.round(a.cx + fx * o.fwd + sx * o.side),
      y: Math.round(a.cy + fy * o.fwd + sy * o.side),
    }));
  });
}

function processObstacles(raw: Omit<ArenaObstacle, 'id' | 'hp' | 'maxHp' | 'destroyed'>[]): ArenaObstacle[] {
  return raw.map((o, idx) => {
    const maxHp = o.kind === 'pillar' ? 800 : o.kind === 'wall' ? 250 : o.kind === 'crate' ? 90 : o.kind === 'barrel' ? 45 : 130;
    return {
      id: idx + 1,
      x: o.x,
      y: o.y,
      w: o.w,
      h: o.h,
      kind: o.kind,
      hp: maxHp,
      maxHp,
      destroyed: false,
    };
  });
}

function overlapsAnySpawn(ob: { x: number; y: number; w: number; h: number }, spawns: Vec2[][], margin = 68): boolean {
  for (const team of spawns) {
    for (const s of team) {
      const closestX = Math.max(ob.x, Math.min(s.x, ob.x + ob.w));
      const closestY = Math.max(ob.y, Math.min(s.y, ob.y + ob.h));
      if (Math.hypot(s.x - closestX, s.y - closestY) < margin) {
        return true;
      }
    }
  }
  return false;
}

export function generateArenaMap(key: ArenaMapKey, seed = 4201): ArenaMapData {
  const teamSpawns = buildBalancedSpawns();

  let rawObstacles: Omit<ArenaObstacle, 'id' | 'hp' | 'maxHp' | 'destroyed'>[] = [];

  if (key === 'bunker') {
    rawObstacles = [
      { x: 700, y: 390, w: 72, h: 28, kind: 'wall' },
      { x: 828, y: 390, w: 72, h: 28, kind: 'wall' },
      { x: 700, y: 582, w: 72, h: 28, kind: 'wall' },
      { x: 828, y: 582, w: 72, h: 28, kind: 'wall' },
      { x: 764, y: 468, w: 72, h: 64, kind: 'pillar' },
      { x: 430, y: 260, w: 96, h: 28, kind: 'cover' },
      { x: 380, y: 380, w: 28, h: 100, kind: 'cover' },
      { x: 1074, y: 260, w: 96, h: 28, kind: 'cover' },
      { x: 1192, y: 380, w: 28, h: 100, kind: 'cover' },
      { x: 640, y: 700, w: 110, h: 28, kind: 'cover' },
      { x: 850, y: 700, w: 110, h: 28, kind: 'cover' },
      { x: 765, y: 175, w: 70, h: 70, kind: 'pillar' },
      { x: 520, y: 530, w: 68, h: 68, kind: 'pillar' },
      { x: 1012, y: 530, w: 68, h: 68, kind: 'pillar' },
      { x: 245, y: 560, w: 105, h: 30, kind: 'cover' },
      { x: 1250, y: 560, w: 105, h: 30, kind: 'cover' },
      // Barriles explosivos y cajas de suministros estratégicas
      { x: 650, y: 350, w: 26, h: 26, kind: 'barrel' },
      { x: 924, y: 350, w: 26, h: 26, kind: 'barrel' },
      { x: 650, y: 630, w: 26, h: 26, kind: 'barrel' },
      { x: 924, y: 630, w: 26, h: 26, kind: 'barrel' },
      { x: 530, y: 220, w: 32, h: 32, kind: 'crate' },
      { x: 1038, y: 220, w: 32, h: 32, kind: 'crate' },
    ];
  } else if (key === 'ruins') {
    rawObstacles = [
      { x: 470, y: 195, w: 120, h: 26, kind: 'cover' },
      { x: 1010, y: 195, w: 120, h: 26, kind: 'cover' },
      { x: 745, y: 265, w: 110, h: 28, kind: 'cover' },
      { x: 560, y: 390, w: 30, h: 125, kind: 'wall' },
      { x: 1010, y: 390, w: 30, h: 125, kind: 'wall' },
      { x: 735, y: 470, w: 130, h: 32, kind: 'cover' },
      { x: 310, y: 450, w: 75, h: 75, kind: 'pillar' },
      { x: 1215, y: 450, w: 75, h: 75, kind: 'pillar' },
      { x: 465, y: 650, w: 130, h: 28, kind: 'cover' },
      { x: 1005, y: 650, w: 130, h: 28, kind: 'cover' },
      { x: 260, y: 745, w: 110, h: 30, kind: 'wall' },
      { x: 1230, y: 745, w: 110, h: 30, kind: 'wall' },
      { x: 530, y: 340, w: 26, h: 26, kind: 'barrel' },
      { x: 1044, y: 340, w: 26, h: 26, kind: 'barrel' },
      { x: 770, y: 380, w: 32, h: 32, kind: 'crate' },
      { x: 770, y: 600, w: 32, h: 32, kind: 'crate' },
    ];
  } else if (key === 'compound') {
    rawObstacles = [
      { x: 460, y: 160, w: 32, h: 170, kind: 'wall' },
      { x: 1108, y: 160, w: 32, h: 170, kind: 'wall' },
      { x: 640, y: 220, w: 320, h: 30, kind: 'wall' },
      { x: 310, y: 380, w: 165, h: 30, kind: 'wall' },
      { x: 1125, y: 380, w: 165, h: 30, kind: 'wall' },
      { x: 620, y: 420, w: 32, h: 160, kind: 'wall' },
      { x: 948, y: 420, w: 32, h: 160, kind: 'wall' },
      { x: 740, y: 472, w: 120, h: 56, kind: 'cover' },
      { x: 450, y: 610, w: 140, h: 30, kind: 'cover' },
      { x: 1010, y: 610, w: 140, h: 30, kind: 'cover' },
      { x: 300, y: 710, w: 72, h: 72, kind: 'pillar' },
      { x: 1228, y: 710, w: 72, h: 72, kind: 'pillar' },
      { x: 660, y: 680, w: 30, h: 90, kind: 'cover' },
      { x: 910, y: 680, w: 30, h: 90, kind: 'cover' },
      { x: 600, y: 350, w: 26, h: 26, kind: 'barrel' },
      { x: 974, y: 350, w: 26, h: 26, kind: 'barrel' },
      { x: 780, y: 360, w: 32, h: 32, kind: 'crate' },
    ];
  } else {
    // Arena Procedural
    const rng = mulberry32(seed || 7711);
    rawObstacles = [
      { x: 755, y: 455, w: 90, h: 90, kind: rng() > 0.4 ? 'pillar' : 'cover' },
    ];

    for (let i = 0; i < 9; i++) {
      const isCover = rng() > 0.38;
      const horiz = rng() > 0.5;
      const w = isCover ? (horiz ? 105 : 28) : 64 + Math.floor(rng() * 24);
      const h = isCover ? (horiz ? 28 : 105) : 64 + Math.floor(rng() * 24);
      const x = Math.round(240 + rng() * 500);
      const y = Math.round(150 + rng() * 640);

      const leftOb = {
        x,
        y,
        w,
        h,
        kind: (isCover ? (rng() > 0.7 ? 'barrel' : 'cover') : rng() > 0.5 ? 'wall' : 'pillar') as ArenaObstacle['kind'],
      };
      const rightOb = {
        x: ARENA_W - x - w,
        y,
        w,
        h,
        kind: leftOb.kind,
      };

      if (!overlapsAnySpawn(leftOb, teamSpawns) && !overlapsAnySpawn(rightOb, teamSpawns)) {
        rawObstacles.push(leftOb);
        if (Math.abs(leftOb.x - rightOb.x) > 85) {
          rawObstacles.push(rightOb);
        }
      }
    }
  }

  const obstacles = processObstacles(rawObstacles);

  return {
    key,
    name: key === 'arena_proc' ? `Arena Procedural #${seed % 10000}` : key === 'bunker' ? 'Búnker Central' : key === 'ruins' ? 'Ruinas Cruzadas' : 'Complejo Urbano',
    seed,
    width: ARENA_W,
    height: ARENA_H,
    obstacles,
    teamSpawns,
  };
}
