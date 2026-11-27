import {
  CheckpointGate,
  TrackData,
  TrackKey,
  TrackSegment,
  Vec2,
  WallSegment,
} from '../shared/types.ts';

const WORLD_W = 1600;
const WORLD_H = 1000;

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function catmullRomClosed(points: Vec2[], samplesPerSegment: number): Vec2[] {
  const n = points.length;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];

    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;

      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);

      out.push({ x, y });
    }
  }
  return out;
}

function getControlPoints(key: TrackKey, seed: number): { name: string; pts: Vec2[]; wallHalfW: number } {
  if (key === 'oval') {
    return {
      name: 'Óvalo Técnico',
      wallHalfW: 82,
      pts: [
        { x: 360, y: 205 },
        { x: 800, y: 180 },
        { x: 1245, y: 220 },
        { x: 1395, y: 465 },
        { x: 1300, y: 735 },
        { x: 1020, y: 795 },
        { x: 800, y: 715 }, // curva técnica suave
        { x: 560, y: 800 },
        { x: 265, y: 735 },
        { x: 195, y: 470 },
      ],
    };
  }

  if (key === 's_curves') {
    return {
      name: 'Curvas en S',
      wallHalfW: 68,
      pts: [
        { x: 280, y: 235 },
        { x: 640, y: 175 },
        { x: 930, y: 295 },
        { x: 1255, y: 205 },
        { x: 1395, y: 395 },
        { x: 1325, y: 600 },
        { x: 1245, y: 795 },
        { x: 970, y: 825 },
        { x: 750, y: 650 },
        { x: 480, y: 805 },
        { x: 245, y: 705 },
        { x: 280, y: 470 },
      ],
    };
  }

  if (key === 'urban') {
    return {
      name: 'Circuito Urbano',
      wallHalfW: 68,
      pts: [
        { x: 265, y: 205 },
        { x: 720, y: 195 },
        { x: 880, y: 300 },
        { x: 1275, y: 235 },
        { x: 1380, y: 445 },
        { x: 1245, y: 590 },
        { x: 1215, y: 780 },
        { x: 920, y: 815 },
        { x: 780, y: 710 },
        { x: 465, y: 810 },
        { x: 240, y: 725 },
        { x: 235, y: 440 },
      ],
    };
  }

  // Pista Procedural (radial cerrada validada sin auto-intersecciones)
  const rng = mulberry32(seed || 1337);
  const count = 14;
  const cx = WORLD_W / 2;
  const cy = WORLD_H / 2;
  const pts: Vec2[] = [];
  const phase1 = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;
  const phase3 = rng() * Math.PI * 2;

  for (let i = 0; i < count; i++) {
    const theta = (i / count) * Math.PI * 2;
    const mod =
      1 +
      0.13 * Math.sin(theta * 2 + phase1) +
      0.06 * Math.cos(theta * 3 + phase2) +
      0.03 * Math.sin(theta * 5 + phase3);
    const rx = 560 * mod;
    const ry = 330 * mod;
    pts.push({
      x: Math.max(185, Math.min(WORLD_W - 185, cx + Math.cos(theta) * rx)),
      y: Math.max(175, Math.min(WORLD_H - 175, cy + Math.sin(theta) * ry)),
    });
  }

  return {
    name: `Pista Procedural #${seed % 10000}`,
    wallHalfW: 74,
    pts,
  };
}

function smoothClosedLoop(pts: Vec2[], passes: number): Vec2[] {
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    const n = cur.length;
    const next: Vec2[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = cur[(i - 1 + n) % n];
      const curr = cur[i];
      const nxt = cur[(i + 1) % n];
      next[i] = {
        x: prev.x * 0.22 + curr.x * 0.56 + nxt.x * 0.22,
        y: prev.y * 0.22 + curr.y * 0.56 + nxt.y * 0.22,
      };
    }
    cur = next;
  }
  return cur;
}

export function generateTrack(key: TrackKey, seed = 4201): TrackData {
  const { name, pts, wallHalfW } = getControlPoints(key, seed);
  const passes = key === 'oval' ? 2 : key === 'procedural' ? 18 : 36;
  const rawCenterline = smoothClosedLoop(catmullRomClosed(pts, 12), passes);
  const n = rawCenterline.length;

  const asphaltHalfWidth = Math.round(wallHalfW * 0.62);
  const kerbHalfWidth = Math.round(wallHalfW * 0.76);

  const segments: TrackSegment[] = [];
  const innerWall: Vec2[] = [];
  const outerWall: Vec2[] = [];
  const wallSegments: WallSegment[] = [];

  let totalLength = 0;

  for (let i = 0; i < n; i++) {
    const a = rawCenterline[i];
    const b = rawCenterline[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const tx = dx / length;
    const ty = dy / length;
    const nx = -ty;
    const ny = tx;

    segments.push({
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      tx,
      ty,
      nx,
      ny,
      length,
      cumDist: totalLength,
    });
    totalLength += length;

    // Normal suave en vértice i
    const prev = rawCenterline[(i - 1 + n) % n];
    const vx = b.x - prev.x;
    const vy = b.y - prev.y;
    const vLen = Math.hypot(vx, vy) || 1;
    const vnx = -vy / vLen;
    const vny = vx / vLen;

    innerWall.push({ x: a.x + vnx * wallHalfW, y: a.y + vny * wallHalfW });
    outerWall.push({ x: a.x - vnx * wallHalfW, y: a.y - vny * wallHalfW });
  }

  const pushWallLoop = (loop: Vec2[]) => {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      wallSegments.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        minX: Math.min(a.x, b.x),
        maxX: Math.max(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxY: Math.max(a.y, b.y),
      });
    }
  };
  pushWallLoop(innerWall);
  pushWallLoop(outerWall);

  // 25 checkpoints secuenciales espaciados uniformemente por distancia acumulada
  const checkpoints: CheckpointGate[] = [];
  const cpCount = 25;
  for (let c = 0; c < cpCount; c++) {
    const targetDist = ((c + 1) / (cpCount + 1)) * totalLength;
    let segIdx = 0;
    for (let s = 0; s < segments.length; s++) {
      if (segments[s].cumDist + segments[s].length >= targetDist) {
        segIdx = s;
        break;
      }
    }
    const seg = segments[segIdx];
    const localT = Math.max(0, Math.min(1, (targetDist - seg.cumDist) / seg.length));
    checkpoints.push({
      index: c,
      x: seg.ax + seg.tx * seg.length * localT,
      y: seg.ay + seg.ty * seg.length * localT,
      nx: seg.tx,
      ny: seg.ty,
      px: seg.nx,
      py: seg.ny,
      halfWidth: wallHalfW + 12,
    });
  }

  const startSeg = segments[0];
  const startPos = { x: startSeg.ax, y: startSeg.ay };
  const startAngle = Math.atan2(startSeg.ty, startSeg.tx);

  return {
    key,
    name,
    seed,
    width: WORLD_W,
    height: WORLD_H,
    asphaltHalfWidth,
    kerbHalfWidth,
    wallHalfWidth: wallHalfW,
    totalLength,
    centerline: rawCenterline,
    innerWall,
    outerWall,
    segments,
    wallSegments,
    checkpoints,
    startPos,
    startAngle,
  };
}
