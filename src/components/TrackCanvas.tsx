import React, { useEffect, useRef } from 'react';
import { CarMeta, CarSnapshot, TrackData, WeatherMode } from '../../shared/types.ts';

interface TrackCanvasProps {
  track: TrackData;
  weather: WeatherMode;
  carsRef: React.MutableRefObject<CarSnapshot[]>;
  carsMeta: CarMeta[];
  focusedCarId: number;
  onSelectCar: (id: number) => void;
  showSensors: boolean;
  showSkids: boolean;
  generation: number;
  phase: string;
}

interface SkidSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  alpha: number;
}

interface DriftParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

const RAY_ANGLES = [-1.22173, -0.523599, 0, 0.523599, 1.22173];
const MAX_SENSOR_RANGE = 250;

function seededRand(seed: number) {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function buildStaticTrackCanvas(track: TrackData, weather: WeatherMode): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = track.width;
  off.height = track.height;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  const rand = seededRand(track.seed + (weather === 'wet' ? 4099 : 331));

  ctx.fillStyle = '#06080D';
  ctx.fillRect(0, 0, track.width, track.height);

  // Rejilla de telemetría sutil
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.34)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= track.width; gx += 100) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, track.height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= track.height; gy += 100) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(track.width, gy);
    ctx.stroke();
  }

  const traceCenterline = () => {
    ctx.beginPath();
    track.centerline.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
  };

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Escapatoria de grava / césped con grano
  traceCenterline();
  ctx.strokeStyle = weather === 'wet' ? '#101F1B' : '#1B221C';
  ctx.lineWidth = track.wallHalfWidth * 2;
  ctx.stroke();

  // Pianos rojo / blanco
  traceCenterline();
  ctx.strokeStyle = '#991B1B';
  ctx.lineWidth = track.kerbHalfWidth * 2;
  ctx.stroke();

  traceCenterline();
  ctx.setLineDash([18, 18]);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = track.kerbHalfWidth * 2;
  ctx.stroke();
  ctx.setLineDash([]);

  // Borde exterior de asfalto (hombro oscuro)
  traceCenterline();
  ctx.strokeStyle = '#0F1521';
  ctx.lineWidth = track.asphaltHalfWidth * 2 + 4;
  ctx.stroke();

  // Asfalto principal
  traceCenterline();
  ctx.strokeStyle = weather === 'wet' ? '#151E2D' : '#1E2534';
  ctx.lineWidth = track.asphaltHalfWidth * 2;
  ctx.stroke();

  // Carril de goma engomado en la trazada central
  traceCenterline();
  ctx.strokeStyle =
    weather === 'wet' ? 'rgba(56, 189, 248, 0.08)' : 'rgba(9, 13, 22, 0.28)';
  ctx.lineWidth = track.asphaltHalfWidth * 1.15;
  ctx.stroke();

  // Grano sutil de superficie sobre el mapa
  for (let i = 0; i < 420; i++) {
    const gx = rand() * track.width;
    const gy = rand() * track.height;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.12)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Línea central discontinua
  traceCenterline();
  ctx.setLineDash([14, 22]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);

  // 25 Checkpoints
  ctx.lineWidth = 1.5;
  for (let i = 0; i < track.checkpoints.length; i++) {
    const cp = track.checkpoints[i];
    const hw = track.asphaltHalfWidth;
    ctx.strokeStyle = i % 5 === 4 ? 'rgba(34, 211, 238, 0.4)' : 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.moveTo(cp.x - cp.px * hw, cp.y - cp.py * hw);
    ctx.lineTo(cp.x + cp.px * hw, cp.y + cp.py * hw);
    ctx.stroke();
  }

  // Línea de meta a cuadros + pórtico lateral
  const sx = track.startPos.x;
  const sy = track.startPos.y;
  const dirX = Math.cos(track.startAngle);
  const dirY = Math.sin(track.startAngle);
  const perpX = -dirY;
  const perpY = dirX;
  const checkerSquares = 10;
  const squareSize = (track.asphaltHalfWidth * 2) / checkerSquares;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < checkerSquares; c++) {
      const alongOff = (r - 0.5) * squareSize;
      const sideOff = -track.asphaltHalfWidth + (c + 0.5) * squareSize;
      const cx = sx + dirX * alongOff + perpX * sideOff;
      const cy = sy + dirY * alongOff + perpY * sideOff;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(track.startAngle);
      ctx.fillStyle = (r + c) % 2 === 0 ? '#F8FAFC' : '#0F172A';
      ctx.fillRect(-squareSize * 0.5, -squareSize * 0.5, squareSize, squareSize);
      ctx.restore();
    }
  }

  // Muros interiores y exteriores con halo sutil
  const drawWallLoop = (loop: { x: number; y: number }[]) => {
    ctx.beginPath();
    loop.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2.6;
    ctx.stroke();
  };
  drawWallLoop(track.innerWall);
  drawWallLoop(track.outerWall);

  return off;
}

function drawDetailedGTCar(
  ctx: CanvasRenderingContext2D,
  car: CarSnapshot,
  meta: CarMeta,
  isFocused: boolean,
  isBraking: boolean,
  weather: WeatherMode
) {
  ctx.save();
  ctx.translate(car.x, car.y);

  // Halo de enfoque exterior
  if (isFocused && car.alive) {
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.rotate(car.angle);

  if (!car.alive) {
    ctx.globalAlpha = 0.42;
  }

  // Haces de faros delanteros en pista
  if (car.alive) {
    const beamGrad = ctx.createLinearGradient(18, 0, 86, 0);
    beamGrad.addColorStop(
      0,
      weather === 'wet' ? 'rgba(224, 242, 254, 0.36)' : 'rgba(254, 249, 195, 0.24)'
    );
    beamGrad.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(19, -7);
    ctx.lineTo(86, -23);
    ctx.lineTo(86, 23);
    ctx.lineTo(19, 7);
    ctx.closePath();
    ctx.fill();
  }

  // Sombra proyectada bajo el chasis
  ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
  ctx.beginPath();
  ctx.roundRect(-20, -10.5, 43, 23, 6);
  ctx.fill();

  let slip = car.velAngle - car.angle;
  while (slip > Math.PI) slip -= Math.PI * 2;
  while (slip < -Math.PI) slip += Math.PI * 2;
  const frontSteerVis = Math.max(-0.35, Math.min(0.35, -slip * 0.65));

  // 4 Neumáticos de competición + brillo de disco de freno al frenar
  const drawWheel = (
    wx: number,
    wy: number,
    wLen: number,
    wWid: number,
    steer: number,
    brakeGlow: boolean
  ) => {
    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(steer);
    if (brakeGlow) {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.85)';
      ctx.fillRect(-2.5, -wWid * 0.65, 5, wWid * 1.3);
    }
    ctx.fillStyle = '#090B10';
    ctx.beginPath();
    ctx.roundRect(-wLen * 0.5, -wWid * 0.5, wLen, wWid, 1.5);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  };

  drawWheel(-12, -10.5, 9.5, 4.4, 0, isBraking && car.alive);
  drawWheel(-12, 10.5, 9.5, 4.4, 0, isBraking && car.alive);
  drawWheel(11.5, -10, 8.8, 3.8, frontSteerVis, isBraking && car.alive);
  drawWheel(11.5, 10, 8.8, 3.8, frontSteerVis, isBraking && car.alive);

  // Splitter frontal de fibra de carbono + difusor trasero
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.moveTo(15, -9.5);
  ctx.lineTo(22.5, -6.5);
  ctx.lineTo(23.5, 0);
  ctx.lineTo(22.5, 6.5);
  ctx.lineTo(15, 9.5);
  ctx.closePath();
  ctx.fill();

  // Carrocería GT esculpida
  const bodyColor = car.alive ? meta.color : '#475569';
  const accentColor = car.alive ? meta.accent : '#94A3B8';

  const bodyGrad = ctx.createLinearGradient(0, -10, 0, 10);
  bodyGrad.addColorStop(0, bodyColor);
  bodyGrad.addColorStop(0.5, accentColor);
  bodyGrad.addColorStop(1, bodyColor);

  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.moveTo(-19.5, -8.8);
  ctx.lineTo(-4, -10.4);
  ctx.lineTo(12, -9.2);
  ctx.lineTo(20.5, -5.5);
  ctx.lineTo(21.8, 0);
  ctx.lineTo(20.5, 5.5);
  ctx.lineTo(12, 9.2);
  ctx.lineTo(-4, 10.4);
  ctx.lineTo(-19.5, 8.8);
  ctx.closePath();
  ctx.fill();

  // Tomas de aire laterales en pontones
  ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
  ctx.fillRect(-5, -9.8, 7, 2);
  ctx.fillRect(-5, 7.8, 7, 2);

  // Brillo metálico superior en carrocería
  ctx.globalAlpha = car.alive ? 0.28 : 0.12;
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.roundRect(-16, -6.5, 33, 13, 4);
  ctx.fill();
  ctx.globalAlpha = car.alive ? 1 : 0.42;

  // Franjas dobles de escudería
  ctx.fillStyle = accentColor;
  ctx.fillRect(-15, -2.6, 33, 1.8);
  ctx.fillRect(-15, 0.8, 33, 1.8);

  // Cabina acristalada + reflejo diagonal + casco del piloto
  ctx.fillStyle = '#070B14';
  ctx.beginPath();
  ctx.moveTo(-9, -5.5);
  ctx.lineTo(5, -5.2);
  ctx.lineTo(10.5, -3.4);
  ctx.lineTo(10.5, 3.4);
  ctx.lineTo(5, 5.2);
  ctx.lineTo(-9, 5.5);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Reflejo en parabrisas
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(4, -3.8);
  ctx.lineTo(8.5, -1.2);
  ctx.stroke();

  // Casco del piloto en cabina
  ctx.fillStyle = car.alive ? '#F8FAFC' : '#94A3B8';
  ctx.beginPath();
  ctx.arc(-1, 0, 2.7, 0, Math.PI * 2);
  ctx.fill();

  // Alerón trasero GT con endplates
  ctx.fillStyle = '#090D16';
  ctx.fillRect(-21.8, -10.2, 4.6, 20.4);
  ctx.fillStyle = accentColor;
  ctx.fillRect(-22.1, -10.7, 5.4, 1.8);
  ctx.fillRect(-22.1, 8.9, 5.4, 1.8);

  // Faros delanteros LED
  if (car.alive) {
    ctx.fillStyle = '#FEF9C3';
    ctx.beginPath();
    ctx.roundRect(17, -7, 3.6, 2.5, 1);
    ctx.roundRect(17, 4.5, 3.6, 2.5, 1);
    ctx.fill();
  }

  // Luces traseras / freno rojas
  ctx.fillStyle = isBraking ? '#FF2A4B' : '#991B1B';
  ctx.fillRect(-19.5, -7.2, 1.9, 3.6);
  ctx.fillRect(-19.5, 3.6, 1.9, 3.6);

  // Llamarada de escape a alta velocidad
  if (car.alive && car.speed > 260 && Math.random() < 0.35) {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.78)';
    ctx.beginPath();
    ctx.moveTo(-21, -2.5);
    ctx.lineTo(-27.5 - Math.random() * 5, -1.5);
    ctx.lineTo(-21, -0.5);
    ctx.fill();
  }

  ctx.restore();

  // Distintivo numérico nítido fuera de rotación
  ctx.save();
  ctx.font = '700 10.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = car.alive ? `#${car.id + 1}` : car.dnq ? 'DNQ' : 'OUT';
  const tagY = car.y - 21;
  const tagW = label.length * 7 + 8;

  ctx.fillStyle = 'rgba(7, 9, 14, 0.86)';
  ctx.beginPath();
  ctx.roundRect(car.x - tagW * 0.5, tagY - 7.5, tagW, 15, 4);
  ctx.fill();

  ctx.strokeStyle = isFocused
    ? '#22D3EE'
    : car.alive
    ? 'rgba(148,163,184,0.35)'
    : 'rgba(239,68,68,0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = car.alive ? '#F8FAFC' : car.dnq ? '#FBBF24' : '#F87171';
  ctx.fillText(label, car.x, tagY + 0.5);
  ctx.restore();
}

export const TrackCanvas: React.FC<TrackCanvasProps> = ({
  track,
  weather,
  carsRef,
  carsMeta,
  focusedCarId,
  onSelectCar,
  showSensors,
  showSkids,
  generation,
  phase,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const skidsRef = useRef<SkidSegment[]>([]);
  const particlesRef = useRef<DriftParticle[]>([]);
  const prevPosRef = useRef<Map<number, { x: number; y: number; speed: number; alive: boolean }>>(
    new Map()
  );
  const interpCarsRef = useRef<CarSnapshot[]>([]);
  const trackCacheRef = useRef<{
    key: string;
    canvas: HTMLCanvasElement;
  } | null>(null);

  useEffect(() => {
    skidsRef.current = [];
    particlesRef.current = [];
    prevPosRef.current.clear();
    interpCarsRef.current = [];
  }, [track.key, track.seed, generation]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const render = () => {
      const parent = canvas.parentElement;
      if (parent) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = parent.clientWidth;
        const h = parent.clientHeight;
        if (w > 0 && h > 0 && (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr))) {
          canvas.width = Math.floor(w * dpr);
          canvas.height = Math.floor(h * dpr);
        }
      }

      const cw = canvas.width;
      const ch = canvas.height;
      if (cw < 40 || ch < 40) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const cacheKey = `${track.key}:${track.seed}:${weather}:${track.width}x${track.height}`;
      if (!trackCacheRef.current || trackCacheRef.current.key !== cacheKey) {
        trackCacheRef.current = {
          key: cacheKey,
          canvas: buildStaticTrackCanvas(track, weather),
        };
      }

      ctx.save();
      ctx.fillStyle = '#06080D';
      ctx.fillRect(0, 0, cw, ch);

      const pad = 12;
      const scale = Math.min((cw - pad * 2) / track.width, (ch - pad * 2) / track.height);
      const offsetX = (cw - track.width * scale) * 0.5;
      const offsetY = (ch - track.height * scale) * 0.5;

      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);

      // Pista pre-renderizada
      ctx.drawImage(trackCacheRef.current.canvas, 0, 0);

      // Interpolación 30Hz -> 60fps
      const targetCars = carsRef.current;
      if (interpCarsRef.current.length !== targetCars.length) {
        interpCarsRef.current = targetCars.map((c) => ({
          ...c,
          rays: [...c.rays] as [number, number, number, number, number],
        }));
      } else {
        for (let i = 0; i < targetCars.length; i++) {
          const t = targetCars[i];
          const cur = interpCarsRef.current[i];
          const dist = Math.hypot(t.x - cur.x, t.y - cur.y);
          if (dist > 120 || phase === 'LOBBY') {
            interpCarsRef.current[i] = {
              ...t,
              rays: [...t.rays] as [number, number, number, number, number],
            };
          } else {
            cur.x += (t.x - cur.x) * 0.45;
            cur.y += (t.y - cur.y) * 0.45;
            let diff = t.angle - cur.angle;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            cur.angle += diff * 0.45;
            cur.velAngle = t.velAngle;
            cur.speed = t.speed;
            cur.drift = t.drift;
            cur.cp = t.cp;
            cur.alive = t.alive;
            cur.dnq = t.dnq;
            cur.finished = t.finished;
            cur.fitness = t.fitness;
            cur.rays = t.rays;
          }
        }
      }

      const cars = interpCarsRef.current;

      // Huellas de derrape y partículas de humo / chispas
      if (showSkids) {
        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          const prev = prevPosRef.current.get(c.id);
          if (c.alive && c.drift > 0.32 && c.speed > 65 && prev) {
            const perpAx = -Math.sin(c.angle);
            const perpAy = Math.cos(c.angle);
            const backX = -Math.cos(c.angle) * 13;
            const backY = -Math.sin(c.angle) * 13;
            for (const side of [-8.5, 8.5]) {
              skidsRef.current.push({
                x1: prev.x + backX + perpAx * side,
                y1: prev.y + backY + perpAy * side,
                x2: c.x + backX + perpAx * side,
                y2: c.y + backY + perpAy * side,
                alpha: Math.min(0.6, c.drift * 0.7),
              });
            }
            if (c.drift > 0.5 && Math.random() < 0.55) {
              particlesRef.current.push({
                x: c.x + backX + (Math.random() - 0.5) * 10,
                y: c.y + backY + (Math.random() - 0.5) * 10,
                vx: (Math.random() - 0.5) * 18,
                vy: (Math.random() - 0.5) * 18,
                life: 0,
                maxLife: 24,
                size: 3 + c.drift * 5,
                color: weather === 'wet' ? '148, 197, 255' : '203, 213, 225',
              });
            }
          }
          if (prev && prev.alive && !c.alive && !c.dnq) {
            for (let p = 0; p < 12; p++) {
              const ang = Math.random() * Math.PI * 2;
              const spd = 45 + Math.random() * 90;
              particlesRef.current.push({
                x: c.x,
                y: c.y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                life: 0,
                maxLife: 22,
                size: 2.6,
                color: '251, 191, 36',
              });
            }
          }
        }

        if (skidsRef.current.length > 950) {
          skidsRef.current.splice(0, skidsRef.current.length - 950);
        }

        ctx.lineWidth = 3.2;
        for (let i = 0; i < skidsRef.current.length; i++) {
          const s = skidsRef.current[i];
          s.alpha *= 0.996;
          ctx.strokeStyle = `rgba(9, 11, 16, ${s.alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(s.x1, s.y1);
          ctx.lineTo(s.x2, s.y2);
          ctx.stroke();
        }
      }

      // Actualizar y renderizar partículas
      for (let i = particlesRef.current.length - 1; i >= 0; i--) {
        const pt = particlesRef.current[i];
        pt.life += 1;
        if (pt.life >= pt.maxLife) {
          particlesRef.current.splice(i, 1);
          continue;
        }
        pt.x += pt.vx * 0.016;
        pt.y += pt.vy * 0.016;
        const a = (1 - pt.life / pt.maxLife) * 0.45;
        ctx.fillStyle = `rgba(${pt.color}, ${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (1 + pt.life / pt.maxLife), 0, Math.PI * 2);
        ctx.fill();
      }

      // Rayos de sensores del coche enfocado
      let rayCar = cars.find((c) => c.id === focusedCarId && c.alive);
      if (!rayCar) {
        rayCar = [...cars].filter((c) => c.alive).sort((a, b) => b.fitness - a.fitness)[0];
      }

      if (showSensors && rayCar && rayCar.alive) {
        for (let r = 0; r < 5; r++) {
          const distNorm = rayCar.rays[r];
          const distPx = distNorm * MAX_SENSOR_RANGE;
          const a = rayCar.angle + RAY_ANGLES[r];
          const ex = rayCar.x + Math.cos(a) * distPx;
          const ey = rayCar.y + Math.sin(a) * distPx;

          const rayColor =
            distNorm < 0.28
              ? 'rgba(244, 63, 94, 0.88)'
              : distNorm < 0.55
              ? 'rgba(251, 191, 36, 0.78)'
              : 'rgba(34, 211, 238, 0.65)';

          ctx.strokeStyle = rayColor;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(rayCar.x, rayCar.y);
          ctx.lineTo(ex, ey);
          ctx.stroke();

          ctx.fillStyle = rayColor;
          ctx.beginPath();
          ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Dibujar los 10 autos modelados en 2D
      const ordered = [...cars].sort((a, b) => Number(a.alive) - Number(b.alive));
      for (let i = 0; i < ordered.length; i++) {
        const c = ordered[i];
        const meta = carsMeta[c.id] || {
          index: c.id,
          name: `C${c.id + 1}`,
          color: '#06B6D4',
          accent: '#67E8F9',
        };
        const prev = prevPosRef.current.get(c.id);
        const isBraking = Boolean(prev && prev.speed - c.speed > 4);
        drawDetailedGTCar(ctx, c, meta, c.id === focusedCarId, isBraking, weather);
        prevPosRef.current.set(c.id, {
          x: c.x,
          y: c.y,
          speed: c.speed,
          alive: c.alive,
        });
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [track, weather, carsRef, carsMeta, focusedCarId, showSensors, showSkids, phase]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = canvas.width / rect.width;
    const px = (e.clientX - rect.left) * dpr;
    const py = (e.clientY - rect.top) * dpr;

    const pad = 12;
    const scale = Math.min((canvas.width - pad * 2) / track.width, (canvas.height - pad * 2) / track.height);
    const offsetX = (canvas.width - track.width * scale) * 0.5;
    const offsetY = (canvas.height - track.height * scale) * 0.5;
    const wx = (px - offsetX) / scale;
    const wy = (py - offsetY) / scale;

    let closestId = -1;
    let closestDist = 42;
    for (const c of carsRef.current) {
      const d = Math.hypot(c.x - wx, c.y - wy);
      if (d < closestDist) {
        closestDist = d;
        closestId = c.id;
      }
    }
    if (closestId >= 0) {
      onSelectCar(closestId);
    }
  };

  return (
    <div className="relative flex-1 w-full min-h-[360px] bg-[#06080D] rounded-xl border border-[#243044] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        aria-label="Mapa de pista en vivo con los 10 coches autónomos. Haz clic sobre un coche para enfocar sus sensores y audio."
        className="absolute inset-0 w-full h-full block cursor-crosshair"
      />
    </div>
  );
};
