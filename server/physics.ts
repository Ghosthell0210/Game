import { CarSnapshot, TrackData, WeatherMode } from '../shared/types.ts';
import { NeuralBrain, NN_INPUTS } from './neural.ts';

/**
 * EvoRace Bet — Motor Físico 2D Headless (60 Hz)
 * - Modelo de vehículo con deriva (drift): separación entre ángulo de chasis y vector velocidad.
 * - Transferencia de peso: reducción del ángulo de giro máximo efectivo a mayor velocidad.
 * - Superficies: Asfalto (100% agarre), Pianos (82%), Grava/Césped (48% + resistencia) y Muros (eliminación).
 * - Colisiones coche-a-coche con círculos compuestos duales (impulso + desvío angular).
 * - 25 Checkpoints secuenciales + descalificación tras 3.0 s sin nuevo checkpoint.
 */

const DT = 1 / 60;
const CAR_HALF_LEN = 15;
const CAR_HALF_W = 8;
const COLLIDER_OFFSET = 8; // dos círculos por chasis (delantero y trasero)
const COLLIDER_RADIUS = 8.5;
const MAX_SENSOR_RANGE = 250;
const RIVAL_SENSOR_RANGE = 180;
const STALL_TIMEOUT_SEC = 3.0;
const RAY_ANGLES = [-1.22173, -0.523599, 0, 0.523599, 1.22173]; // -70°, -30°, 0°, +30°, +70°

export interface PhysicsCar {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVel: number;
  speed: number;
  driftIntensity: number;
  nextCp: number; // 0..24 checkpoints, 25 = listo para meta
  cpTimeElapsed: number;
  totalTime: number;
  progressToNext: number;
  fitness: number;
  alive: boolean;
  dnq: boolean;
  finished: boolean;
  brain: NeuralBrain;
  rays: [number, number, number, number, number];
  inputsBuffer: Float64Array;
}

export interface SimulationTickResult {
  winnerId: number | null;
  winnerTimeMs: number;
  aliveCount: number;
}

function normalizeAngle(a: number): number {
  let res = a;
  while (res > Math.PI) res -= Math.PI * 2;
  while (res < -Math.PI) res += Math.PI * 2;
  return res;
}

/**
 * Intersección rápida rayo-segmento con rechazo AABB para 50 raycasts por tick.
 */
function castWallRay(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  track: TrackData
): number {
  let closest = MAX_SENSOR_RANGE;
  const endX = ox + dx * MAX_SENSOR_RANGE;
  const endY = oy + dy * MAX_SENSOR_RANGE;
  const rMinX = Math.min(ox, endX);
  const rMaxX = Math.max(ox, endX);
  const rMinY = Math.min(oy, endY);
  const rMaxY = Math.max(oy, endY);

  const walls = track.wallSegments;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (w.maxX < rMinX || w.minX > rMaxX || w.maxY < rMinY || w.minY > rMaxY) {
      continue;
    }

    const sx = w.bx - w.ax;
    const sy = w.by - w.ay;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-7) continue;

    const qpx = w.ax - ox;
    const qpy = w.ay - oy;
    const t = (qpx * sy - qpy * sx) / denom;
    if (t < 0 || t > closest) continue;

    const u = (qpx * dy - qpy * dx) / denom;
    if (u >= 0 && u <= 1) {
      closest = t;
    }
  }

  return closest / MAX_SENSOR_RANGE;
}

/**
 * Distancia mínima del centro del coche a la línea central del circuito + índice de segmento.
 */
function sampleTrackSurface(
  x: number,
  y: number,
  track: TrackData
): { dist: number; segIdx: number } {
  const segs = track.segments;
  let bestDistSq = Infinity;
  let bestIdx = 0;

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const px = x - s.ax;
    const py = y - s.ay;
    const proj = Math.max(0, Math.min(s.length, px * s.tx + py * s.ty));
    const cx = s.ax + s.tx * proj;
    const cy = s.ay + s.ty * proj;
    const dSq = (x - cx) * (x - cx) + (y - cy) * (y - cy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }

  return { dist: Math.sqrt(bestDistSq), segIdx: bestIdx };
}

export class RacePhysicsEngine {
  public readonly cars: PhysicsCar[] = [];
  public track: TrackData;
  public weather: WeatherMode;
  public elapsedTime = 0;

  constructor(track: TrackData, weather: WeatherMode, brains?: NeuralBrain[]) {
    this.track = track;
    this.weather = weather;
    this.reset(track, weather, brains);
  }

  public reset(track: TrackData, weather: WeatherMode, brains?: NeuralBrain[]): void {
    this.track = track;
    this.weather = weather;
    this.elapsedTime = 0;
    this.cars.length = 0;

    const dirX = Math.cos(track.startAngle);
    const dirY = Math.sin(track.startAngle);
    const perpX = -dirY;
    const perpY = dirX;

    for (let i = 0; i < 10; i++) {
      // Parrilla escalonada 2x5 detrás de la línea de meta
      const row = Math.floor(i / 2);
      const col = i % 2 === 0 ? -1 : 1;
      const backDist = -24 - row * 34;
      const sideDist = col * 18;

      const x = track.startPos.x + dirX * backDist + perpX * sideDist;
      const y = track.startPos.y + dirY * backDist + perpY * sideDist;

      this.cars.push({
        id: i,
        x,
        y,
        vx: 0,
        vy: 0,
        angle: track.startAngle,
        angularVel: 0,
        speed: 0,
        driftIntensity: 0,
        nextCp: 0,
        cpTimeElapsed: 0,
        totalTime: 0,
        progressToNext: 0,
        fitness: 0,
        alive: true,
        dnq: false,
        finished: false,
        brain: brains && brains[i] ? brains[i].clone() : new NeuralBrain(),
        rays: [1, 1, 1, 1, 1],
        inputsBuffer: new Float64Array(NN_INPUTS),
      });
    }
  }

  public step(): SimulationTickResult {
    this.elapsedTime += DT;
    const weatherGrip = this.weather === 'wet' ? 0.62 : 1.0;
    const weatherAccel = this.weather === 'wet' ? 0.86 : 1.0;
    const maxSpeedBase = 365;
    const accelPower = 440 * weatherAccel;
    const brakePower = 380 * weatherAccel;

    let winnerId: number | null = null;
    let aliveCount = 0;

    // 1. Sensores, Red Neuronal y Físicas de Deriva por coche
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      if (!car.alive) continue;

      car.totalTime += DT;
      car.cpTimeElapsed += DT;

      // 5 raycasts de muros
      for (let r = 0; r < 5; r++) {
        const rayA = car.angle + RAY_ANGLES[r];
        car.rays[r] = castWallRay(car.x, car.y, Math.cos(rayA), Math.sin(rayA), this.track);
      }

      // Rival más cercano al frente (cono +-45° dentro de 180px)
      let nearestRivalNorm = 1.0;
      const fx = Math.cos(car.angle);
      const fy = Math.sin(car.angle);
      for (let j = 0; j < this.cars.length; j++) {
        if (i === j || !this.cars[j].alive) continue;
        const other = this.cars[j];
        const dx = other.x - car.x;
        const dy = other.y - car.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.1 && dist < RIVAL_SENSOR_RANGE) {
          const dot = (dx / dist) * fx + (dy / dist) * fy;
          if (dot > 0.68) {
            const norm = dist / RIVAL_SENSOR_RANGE;
            if (norm < nearestRivalNorm) nearestRivalNorm = norm;
          }
        }
      }

      // Ángulo relativo hacia siguiente checkpoint (o meta si cp == 25)
      const targetGate =
        car.nextCp < this.track.checkpoints.length
          ? this.track.checkpoints[car.nextCp]
          : { x: this.track.startPos.x, y: this.track.startPos.y };
      const toTargetAngle = Math.atan2(targetGate.y - car.y, targetGate.x - car.x);
      const relTargetAngle = normalizeAngle(toTargetAngle - car.angle) / Math.PI;

      // Cargar las 9 entradas normalizadas
      const inp = car.inputsBuffer;
      inp[0] = car.rays[0];
      inp[1] = car.rays[1];
      inp[2] = car.rays[2];
      inp[3] = car.rays[3];
      inp[4] = car.rays[4];
      inp[5] = Math.min(1.2, car.speed / maxSpeedBase);
      inp[6] = Math.max(-1, Math.min(1, car.angularVel * 0.25));
      inp[7] = relTargetAngle;
      inp[8] = nearestRivalNorm;

      const out = car.brain.forward(inp);
      const steerCmd = out[0]; // -1..+1
      const throttleCmd = out[1]; // -1..+1

      // Superficie actual en pista
      const surf = sampleTrackSurface(car.x, car.y, this.track);
      let surfaceGrip = 1.0;
      let surfaceMaxMult = 1.0;
      let surfaceDrag = 0.22;

      if (surf.dist >= this.track.wallHalfWidth - CAR_HALF_W * 0.6) {
        // Choque duro contra muro interior o exterior -> eliminado
        car.alive = false;
        car.vx *= 0.2;
        car.vy *= 0.2;
        continue;
      } else if (surf.dist > this.track.kerbHalfWidth) {
        // Grava / Césped
        surfaceGrip = 0.48;
        surfaceMaxMult = 0.62;
        surfaceDrag = 1.45;
      } else if (surf.dist > this.track.asphaltHalfWidth) {
        // Pianos / Bordes
        surfaceGrip = 0.82;
        surfaceMaxMult = 0.90;
        surfaceDrag = 0.36;
      }

      const effectiveGrip = surfaceGrip * weatherGrip;
      const effectiveMaxSpeed = maxSpeedBase * surfaceMaxMult;

      // Descomposición velocidad en ejes locales del chasis (longitudinal y lateral)
      const lx = -fy;
      const ly = fx;
      let vForward = car.vx * fx + car.vy * fy;
      let vLateral = car.vx * lx + car.vy * ly;

      // Aceleración o frenado
      if (throttleCmd >= 0) {
        vForward += throttleCmd * accelPower * DT;
      } else {
        vForward += throttleCmd * brakePower * DT;
      }

      // Resistencia aerodinámica + superficie
      vForward -= vForward * surfaceDrag * DT;
      vForward = Math.max(-95, Math.min(effectiveMaxSpeed, vForward));

      // Transferencia de peso: a mayor velocidad, menor ángulo máximo de giro efectivo
      const speedRatio = Math.abs(vForward) / maxSpeedBase;
      const maxTurnRate = (3.45 / (1 + speedRatio * 1.15)) * (0.65 + 0.35 * effectiveGrip);
      const steerAuth = Math.min(1, Math.abs(vForward) / 48);
      const targetAngVel = steerCmd * maxTurnRate * steerAuth * (vForward >= -5 ? 1 : -1);

      // Inercia angular suave + amortiguación
      car.angularVel = car.angularVel * 0.68 + targetAngVel * 0.32;
      car.angle = normalizeAngle(car.angle + car.angularVel * DT);

      // Nueva dirección del chasis tras rotación; el vector velocidad conserva parte de su rumbo previo (DRIFT)
      const nfx = Math.cos(car.angle);
      const nfy = Math.sin(car.angle);
      const nlx = -nfy;
      const nly = nfx;

      // Re-proyectar vector de velocidad previo al nuevo chasis para generar deriva real
      const worldVx = fx * vForward + lx * vLateral;
      const worldVy = fy * vForward + ly * vLateral;

      let newForward = worldVx * nfx + worldVy * nfy;
      let newLateral = worldVx * nlx + worldVy * nly;

      // Agarre lateral diferenciado: si derrapa fuerte, pierde algo de agarre lateral (sobreviraje)
      const slipRatio = Math.min(1, Math.abs(newLateral) / 140);
      const lateralKillRate = (7.4 - slipRatio * 2.6) * effectiveGrip;
      newLateral *= Math.max(0.05, 1 - Math.min(0.92, lateralKillRate * DT));

      car.vx = nfx * newForward + nlx * newLateral;
      car.vy = nfy * newForward + nly * newLateral;
      car.x += car.vx * DT;
      car.y += car.vy * DT;
      car.speed = Math.hypot(car.vx, car.vy);
      car.driftIntensity = Math.min(1, Math.abs(newLateral) / 95);

      // Comprobar checkpoints secuenciales y meta
      if (car.nextCp < this.track.checkpoints.length) {
        const cp = this.track.checkpoints[car.nextCp];
        const dx = car.x - cp.x;
        const dy = car.y - cp.y;
        const distToGate = Math.hypot(dx, dy);
        const along = dx * cp.nx + dy * cp.ny;
        const across = Math.abs(dx * cp.px + dy * cp.py);

        if (along >= -16 && along <= 36 && across <= cp.halfWidth) {
          car.nextCp += 1;
          car.cpTimeElapsed = 0;
        }
        const maxGap = 450;
        car.progressToNext = Math.max(0, Math.min(1, 1 - distToGate / maxGap));
      } else {
        // Ya completó los 25 checkpoints -> verificar cruce de línea de meta
        const dx = car.x - this.track.startPos.x;
        const dy = car.y - this.track.startPos.y;
        const dirX = Math.cos(this.track.startAngle);
        const dirY = Math.sin(this.track.startAngle);
        const along = dx * dirX + dy * dirY;
        const across = Math.abs(dx * -dirY + dy * dirX);

        const distFinish = Math.hypot(dx, dy);
        car.progressToNext = Math.max(0, Math.min(1, 1 - distFinish / 350));

        if (along >= -10 && along <= 40 && across <= this.track.wallHalfWidth + 10) {
          car.finished = true;
          car.nextCp = 26;
          if (winnerId === null) {
            winnerId = car.id;
          }
        }
      }

      // Descalificación por bucle / atasco > 3 segundos sin nuevo checkpoint
      if (car.cpTimeElapsed > STALL_TIMEOUT_SEC && !car.finished) {
        car.alive = false;
        car.dnq = true;
      }

      // Fitness evolutivo: checkpoints * 1000 + avance_al_siguiente - penalizacion_tiempo
      car.fitness =
        car.nextCp * 1000 +
        car.progressToNext * 850 -
        car.totalTime * 14 +
        (car.finished ? 25000 - car.totalTime * 120 : 0);

      if (car.alive) aliveCount++;
    }

    // 2. Colisiones Coche-a-Coche (círculos compuestos orientados + impulso y desvío angular)
    for (let i = 0; i < this.cars.length; i++) {
      const a = this.cars[i];
      if (!a.alive) continue;
      const afx = Math.cos(a.angle);
      const afy = Math.sin(a.angle);

      for (let j = i + 1; j < this.cars.length; j++) {
        const b = this.cars[j];
        if (!b.alive) continue;

        // Filtro rápido de distancia centro a centro
        const cdx = b.x - a.x;
        const cdy = b.y - a.y;
        if (cdx * cdx + cdy * cdy > (CAR_HALF_LEN * 2 + 6) ** 2) continue;

        const bfx = Math.cos(b.angle);
        const bfy = Math.sin(b.angle);

        // Evaluar los 4 pares de círculos compuestos (frente/trasera de A vs frente/trasera de B)
        for (let sa = -1; sa <= 1; sa += 2) {
          const ax = a.x + afx * (sa * COLLIDER_OFFSET);
          const ay = a.y + afy * (sa * COLLIDER_OFFSET);

          for (let sb = -1; sb <= 1; sb += 2) {
            const bx = b.x + bfx * (sb * COLLIDER_OFFSET);
            const by = b.y + bfy * (sb * COLLIDER_OFFSET);

            const dx = bx - ax;
            const dy = by - ay;
            const distSq = dx * dx + dy * dy;
            const minDist = COLLIDER_RADIUS * 2;

            if (distSq < minDist * minDist && distSq > 1e-6) {
              const dist = Math.sqrt(distSq);
              const nx = dx / dist;
              const ny = dy / dist;
              const overlap = minDist - dist;

              // Separación posicional equitativa
              a.x -= nx * overlap * 0.52;
              a.y -= ny * overlap * 0.52;
              b.x += nx * overlap * 0.52;
              b.y += ny * overlap * 0.52;

              // Impulso elástico/inelástico + transferencia de momento
              const rvx = b.vx - a.vx;
              const rvy = b.vy - a.vy;
              const velAlongNormal = rvx * nx + rvy * ny;

              if (velAlongNormal < 0) {
                const restitution = 0.45;
                const jImpulse = (-(1 + restitution) * velAlongNormal) * 0.5;
                const ix = jImpulse * nx;
                const iy = jImpulse * ny;

                a.vx -= ix;
                a.vy -= iy;
                b.vx += ix;
                b.vy += iy;

                // Desvío angular según punto de impacto (delantero o trasero)
                const torqueA = (ax - a.x) * -iy - (ay - a.y) * -ix;
                const torqueB = (bx - b.x) * iy - (by - b.y) * ix;
                a.angularVel += torqueA * 0.0028;
                b.angularVel += torqueB * 0.0028;
              }
            }
          }
        }
      }
    }

    return {
      winnerId,
      winnerTimeMs: Math.round(this.elapsedTime * 1000),
      aliveCount,
    };
  }

  public getSnapshots(): CarSnapshot[] {
    return this.cars.map((c) => ({
      id: c.id,
      x: Math.round(c.x * 10) / 10,
      y: Math.round(c.y * 10) / 10,
      angle: Math.round(c.angle * 1000) / 1000,
      velAngle:
        c.speed > 5
          ? Math.round(Math.atan2(c.vy, c.vx) * 1000) / 1000
          : Math.round(c.angle * 1000) / 1000,
      speed: Math.round(c.speed),
      drift: Math.round(c.driftIntensity * 100) / 100,
      cp: c.nextCp,
      alive: c.alive,
      dnq: c.dnq,
      finished: c.finished,
      fitness: Math.round(c.fitness),
      rays: [
        Math.round(c.rays[0] * 100) / 100,
        Math.round(c.rays[1] * 100) / 100,
        Math.round(c.rays[2] * 100) / 100,
        Math.round(c.rays[3] * 100) / 100,
        Math.round(c.rays[4] * 100) / 100,
      ],
    }));
  }
}
