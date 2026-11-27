import {
  ArenaEventKind,
  ArenaEventSnapshot,
  ArenaMapData,
  ArenaObstacle,
  ArenaSubMode,
  ArenaWeaponKind,
  ProjectileSnapshot,
  SoldierRole,
  SoldierSnapshot,
  SQUAD_ROLE_PATTERN,
  WeatherMode,
} from '../shared/types.ts';
import { ARENA_NN_INPUTS, ArenaBrain } from './arenaNeural.ts';

/**
 * EvoArena — Motor Táctico 2D Headless (60 Hz)
 * - 3 Escuadrones x 5 Soldados (2 Asalto, 1 Francotirador, 1 Médico, 1 Vanguardia CQB).
 * - Coberturas físicas, colisiones rayo-AABB para disparos, granadas con mecha y combate cuerpo a cuerpo.
 * - Anillo de cierre progresivo tras 32 s para evitar empates pasivos.
 */

const DT = 1 / 60;
const SOLDIER_RADIUS = 13;
const WALL_RAY_ANGLES = [-1.0472, -0.349066, 0.349066, 1.0472]; // -60°, -20°, +20°, +60°
const MAX_RAY_RANGE = 220;
const RING_START_SEC = 32;
const RING_MIN_RADIUS = 0;

interface RoleStats {
  maxHp: number;
  speed: number;
  fireCd: number;
  damage: number;
  bulletSpeed: number;
  range: number;
  spread: number;
  meleeDmg: number;
  preferredDist: number;
}

const ROLE_CONFIG: Record<SoldierRole, RoleStats> = {
  assault: {
    maxHp: 115,
    speed: 162,
    fireCd: 0.34,
    damage: 16,
    bulletSpeed: 760,
    range: 540,
    spread: 0.07,
    meleeDmg: 22,
    preferredDist: 230,
  },
  sniper: {
    maxHp: 85,
    speed: 142,
    fireCd: 1.12,
    damage: 44,
    bulletSpeed: 1180,
    range: 860,
    spread: 0.015,
    meleeDmg: 16,
    preferredDist: 420,
  },
  medic: {
    maxHp: 105,
    speed: 170,
    fireCd: 0.42,
    damage: 12,
    bulletSpeed: 700,
    range: 430,
    spread: 0.09,
    meleeDmg: 18,
    preferredDist: 250,
  },
  cqb: {
    maxHp: 138,
    speed: 192,
    fireCd: 0.22,
    damage: 11,
    bulletSpeed: 660,
    range: 340,
    spread: 0.13,
    meleeDmg: 32,
    preferredDist: 105,
  },
};

export interface PhysicsSoldier {
  id: number;
  team: number;
  role: SoldierRole;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  fireCd: number;
  meleeCd: number;
  specialCd: number; // granada (cqb) o curación (medic)
  firingTimer: number;
  meleeTimer: number;
  healTimer: number;
  inCover: boolean;
  kills: number;
  damageDealt: number;
  healingDone: number;
  fitness: number;
  brain: ArenaBrain;
  rays: [number, number, number, number];
  inputsBuffer: Float64Array;
}

interface ActiveProjectile {
  id: number;
  ownerId: number;
  team: number;
  kind: 'bullet' | 'sniper' | 'grenade';
  weapon: ArenaWeaponKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  distLeft: number;
  fuse: number;
}

export interface ArenaTickResult {
  winnerTeam: number | null;
  finishTimeMs: number;
  aliveTeams: number;
  mvpName: string;
}

function normalizeAngle(a: number): number {
  let res = a;
  while (res > Math.PI) res -= Math.PI * 2;
  while (res < -Math.PI) res += Math.PI * 2;
  return res;
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  ob: ArenaObstacle
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tmin = 0;
  let tmax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x1 < ob.x || x1 > ob.x + ob.w) return null;
  } else {
    const invD = 1 / dx;
    let t1 = (ob.x - x1) * invD;
    let t2 = (ob.x + ob.w - x1) * invD;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (y1 < ob.y || y1 > ob.y + ob.h) return null;
  } else {
    const invD = 1 / dy;
    let t1 = (ob.y - y1) * invD;
    let t2 = (ob.y + ob.h - y1) * invD;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  return tmin;
}

function hasLineOfSight(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obstacles: ArenaObstacle[]
): boolean {
  for (let i = 0; i < obstacles.length; i++) {
    if (obstacles[i].destroyed) continue;
    if (segmentIntersectsRect(x1, y1, x2, y2, obstacles[i]) !== null) {
      return false;
    }
  }
  return true;
}

function castObstacleRay(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  map: ArenaMapData
): number {
  const ex = ox + dx * MAX_RAY_RANGE;
  const ey = oy + dy * MAX_RAY_RANGE;
  let bestT = 1.0;

  if (dx < -1e-6) bestT = Math.min(bestT, (20 - ox) / (dx * MAX_RAY_RANGE));
  if (dx > 1e-6) bestT = Math.min(bestT, (map.width - 20 - ox) / (dx * MAX_RAY_RANGE));
  if (dy < -1e-6) bestT = Math.min(bestT, (20 - oy) / (dy * MAX_RAY_RANGE));
  if (dy > 1e-6) bestT = Math.min(bestT, (map.height - 20 - oy) / (dy * MAX_RAY_RANGE));

  for (let i = 0; i < map.obstacles.length; i++) {
    const ob = map.obstacles[i];
    if (ob.destroyed) continue;
    const t = segmentIntersectsRect(ox, oy, ex, ey, ob);
    if (t !== null && t < bestT) {
      bestT = t;
    }
  }

  return Math.max(0, Math.min(1, bestT));
}

function resolveCircleRect(s: { x: number; y: number }, r: number, ob: ArenaObstacle): void {
  if (ob.destroyed) return;
  const closestX = Math.max(ob.x, Math.min(s.x, ob.x + ob.w));
  const closestY = Math.max(ob.y, Math.min(s.y, ob.y + ob.h));
  const dx = s.x - closestX;
  const dy = s.y - closestY;
  const dSq = dx * dx + dy * dy;
  if (dSq >= r * r) return;

  if (dSq > 1e-6) {
    const d = Math.sqrt(dSq);
    const push = r - d;
    s.x += (dx / d) * push;
    s.y += (dy / d) * push;
  } else {
    const left = s.x - ob.x;
    const right = ob.x + ob.w - s.x;
    const top = s.y - ob.y;
    const bottom = ob.y + ob.h - s.y;
    const minSide = Math.min(left, right, top, bottom);
    if (minSide === left) s.x = ob.x - r;
    else if (minSide === right) s.x = ob.x + ob.w + r;
    else if (minSide === top) s.y = ob.y - r;
    else s.y = ob.y + ob.h + r;
  }
}

export class ArenaPhysicsEngine {
  public readonly soldiers: PhysicsSoldier[] = [];
  public projectiles: ActiveProjectile[] = [];
  public pendingEvents: ArenaEventSnapshot[] = [];
  public map: ArenaMapData;
  public weather: WeatherMode;
  public elapsedTime = 0;
  public zoneRadius = 960;
  private nextProjId = 1;
  private nextEventSeq = 1;

  constructor(map: ArenaMapData, weather: WeatherMode, brains?: ArenaBrain[], arenaSubMode: ArenaSubMode = 'rookie') {
    this.map = map;
    this.weather = weather;
    this.reset(map, weather, brains, arenaSubMode);
  }

  private pushEvent(
    kind: ArenaEventKind,
    x: number,
    y: number,
    team: number,
    radius: number,
    actorId: number,
    targetId: number,
    weapon?: ArenaWeaponKind
  ): void {
    this.pendingEvents.push({
      seq: this.nextEventSeq++,
      timeMs: Math.round(this.elapsedTime * 1000),
      kind,
      x,
      y,
      team,
      radius,
      actorId,
      targetId,
      weapon,
    });
  }

  private triggerExplosion(
    ex: number,
    ey: number,
    team: number,
    radius: number,
    damage: number,
    ownerId: number
  ): void {
    this.pushEvent('explosion', ex, ey, team, radius, ownerId, -1, 'grenade');
    const owner = ownerId >= 0 ? this.soldiers[ownerId] : null;

    for (let sIdx = 0; sIdx < this.soldiers.length; sIdx++) {
      const target = this.soldiers[sIdx];
      if (!target.alive) continue;
      const d = Math.hypot(target.x - ex, target.y - ey);
      if (d <= radius) {
        const falloff = Math.max(0.25, 1 - d / (radius + 10));
        const dmg = Math.round(damage * falloff);
        target.hp -= dmg;
        if (owner && target.team !== owner.team) owner.damageDealt += dmg;
        if (target.hp <= 0) {
          target.hp = 0;
          target.alive = false;
          if (owner && target.team !== owner.team) owner.kills += 1;
          this.pushEvent('kill', target.x, target.y, team, 24, ownerId, target.id, 'grenade');
        }
      }
    }

    for (let oIdx = 0; oIdx < this.map.obstacles.length; oIdx++) {
      const ob = this.map.obstacles[oIdx];
      if (ob.destroyed) continue;
      const obCenterX = ob.x + ob.w * 0.5;
      const obCenterY = ob.y + ob.h * 0.5;
      const d = Math.hypot(obCenterX - ex, obCenterY - ey);
      if (d <= radius + Math.max(ob.w, ob.h) * 0.5) {
        ob.hp -= Math.round(damage * 1.2);
        if (ob.hp <= 0 && !ob.destroyed) {
          ob.destroyed = true;
          this.pushEvent(
            'destroy',
            obCenterX,
            obCenterY,
            team,
            Math.max(ob.w, ob.h),
            ownerId,
            -1,
            'grenade'
          );
          if (ob.kind === 'barrel') {
            this.triggerExplosion(obCenterX, obCenterY, team, radius, damage, ownerId);
          }
        }
      }
    }
  }

  public reset(map: ArenaMapData, weather: WeatherMode, brains?: ArenaBrain[], arenaSubMode: ArenaSubMode = 'rookie'): void {
    this.map = map;
    this.weather = weather;
    this.elapsedTime = 0;
    this.zoneRadius = 960;
    this.soldiers.length = 0;
    this.projectiles = [];
    this.pendingEvents = [];
    this.nextProjId = 1;
    this.nextEventSeq = 1;

    for (const ob of map.obstacles) {
      ob.hp = ob.maxHp;
      ob.destroyed = false;
    }

    const cx = map.width * 0.5;
    const cy = map.height * 0.5;

    let idCounter = 0;
    for (let team = 0; team < 3; team++) {
      const spawns = map.teamSpawns[team];
      for (let slot = 0; slot < 5; slot++) {
        const role = SQUAD_ROLE_PATTERN[slot];
        const cfg = ROLE_CONFIG[role];
        const pos = spawns[slot];
        const lookCenter = Math.atan2(cy - pos.y, cx - pos.x);
        const brain =
          brains && brains[idCounter]
            ? brains[idCounter].clone()
            : new ArenaBrain(role, undefined, arenaSubMode === 'rookie');

        this.soldiers.push({
          id: idCounter,
          team,
          role,
          x: pos.x,
          y: pos.y,
          vx: 0,
          vy: 0,
          angle: lookCenter,
          hp: cfg.maxHp,
          maxHp: cfg.maxHp,
          alive: true,
          fireCd: 0.25 + Math.random() * 0.25,
          meleeCd: 0,
          specialCd: role === 'cqb' ? 2.0 : role === 'medic' ? 1.5 : 0,
          firingTimer: 0,
          meleeTimer: 0,
          healTimer: 0,
          inCover: false,
          kills: 0,
          damageDealt: 0,
          healingDone: 0,
          fitness: 0,
          brain,
          rays: [1, 1, 1, 1],
          inputsBuffer: new Float64Array(ARENA_NN_INPUTS),
        });
        idCounter++;
      }
    }
  }

  public drainEvents(): ArenaEventSnapshot[] {
    if (this.pendingEvents.length === 0) return [];
    const copy = this.pendingEvents;
    this.pendingEvents = [];
    return copy;
  }

  public step(): ArenaTickResult {
    this.elapsedTime += DT;
    const cx = this.map.width * 0.5;
    const cy = this.map.height * 0.5;

    // Anillo de cierre en muerte súbita después de 32s
    if (this.elapsedTime > RING_START_SEC) {
      this.zoneRadius = Math.max(RING_MIN_RADIUS, 960 - (this.elapsedTime - RING_START_SEC) * 30);
    }

    const visionRange = this.weather === 'wet' ? 480 : 680;
    const speedMult = this.weather === 'wet' ? 0.91 : 1.0;

    // 1. Decisiones neuronales, movimiento, habilidades y disparos
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive) continue;

      const cfg = ROLE_CONFIG[s.role];
      s.fireCd = Math.max(0, s.fireCd - DT);
      s.meleeCd = Math.max(0, s.meleeCd - DT);
      s.specialCd = Math.max(0, s.specialCd - DT);
      s.firingTimer = Math.max(0, s.firingTimer - DT);
      s.meleeTimer = Math.max(0, s.meleeTimer - DT);
      s.healTimer = Math.max(0, s.healTimer - DT);

      // Daño fuera de zona segura
      const distCenter = Math.hypot(s.x - cx, s.y - cy);
      if (distCenter > this.zoneRadius) {
        s.hp -= 16 * DT;
        if (s.hp <= 0) {
          s.hp = 0;
          s.alive = false;
          this.pushEvent('kill', s.x, s.y, s.team, 18, -1, s.id, 'zone');
          continue;
        }
      }

      // 4 Raycasts de obstáculos
      for (let r = 0; r < 4; r++) {
        const ra = s.angle + WALL_RAY_ANGLES[r];
        s.rays[r] = castObstacleRay(s.x, s.y, Math.cos(ra), Math.sin(ra), this.map);
      }

      // Buscar enemigo más cercano (priorizando línea de tiro visible)
      let bestEnemy: PhysicsSoldier | null = null;
      let bestEnemyDist = Infinity;
      let bestEnemyVisible = false;

      for (let j = 0; j < this.soldiers.length; j++) {
        const o = this.soldiers[j];
        if (!o.alive || o.team === s.team) continue;
        const d = Math.hypot(o.x - s.x, o.y - s.y);
        const vis = d <= visionRange && hasLineOfSight(s.x, s.y, o.x, o.y, this.map.obstacles);
        if ((vis && !bestEnemyVisible) || (vis === bestEnemyVisible && d < bestEnemyDist)) {
          bestEnemy = o;
          bestEnemyDist = d;
          bestEnemyVisible = vis;
        }
      }

      // Cobertura más cercana y chequeo de estar cubierto
      let nearCoverDist = 9999;
      let nearCoverAngle = 0;
      let touchingCover = false;
      for (let c = 0; c < this.map.obstacles.length; c++) {
        const ob = this.map.obstacles[c];
        const ox = ob.x + ob.w * 0.5;
        const oy = ob.y + ob.h * 0.5;
        const closestX = Math.max(ob.x, Math.min(s.x, ob.x + ob.w));
        const closestY = Math.max(ob.y, Math.min(s.y, ob.y + ob.h));
        const edgeDist = Math.hypot(s.x - closestX, s.y - closestY);
        if (ob.kind === 'cover' && edgeDist < 26) touchingCover = true;
        if (edgeDist < nearCoverDist) {
          nearCoverDist = edgeDist;
          nearCoverAngle = normalizeAngle(Math.atan2(oy - s.y, ox - s.x) - s.angle) / Math.PI;
        }
      }
      s.inCover = touchingCover;

      // Aliado herido más cercano (para Médico y soporte en escuadrón)
      let injuredAllyDist = 1.0;
      let injuredAllyAngle = 0;
      for (let j = 0; j < this.soldiers.length; j++) {
        const a = this.soldiers[j];
        if (j === i || !a.alive || a.team !== s.team || a.hp >= a.maxHp * 0.92) continue;
        const d = Math.min(1, Math.hypot(a.x - s.x, a.y - s.y) / 600);
        if (d < injuredAllyDist) {
          injuredAllyDist = d;
          injuredAllyAngle = normalizeAngle(Math.atan2(a.y - s.y, a.x - s.x) - s.angle) / Math.PI;
        }
      }

      const enemyAngleNorm = bestEnemy
        ? normalizeAngle(Math.atan2(bestEnemy.y - s.y, bestEnemy.x - s.x) - s.angle) / Math.PI
        : 0;
      const enemyDistNorm = bestEnemy ? Math.min(1, bestEnemyDist / 750) : 1.0;

      // Cargar las 12 entradas normalizadas
      const inp = s.inputsBuffer;
      inp[0] = s.rays[0];
      inp[1] = s.rays[1];
      inp[2] = s.rays[2];
      inp[3] = s.rays[3];
      inp[4] = enemyDistNorm;
      inp[5] = enemyAngleNorm;
      inp[6] = bestEnemyVisible ? 1.0 : -1.0;
      inp[7] = Math.min(1, nearCoverDist / 350);
      inp[8] = nearCoverAngle;
      inp[9] = s.hp / s.maxHp;
      inp[10] = s.role === 'medic' ? injuredAllyAngle : normalizeAngle(Math.atan2(cy - s.y, cx - s.x) - s.angle) / Math.PI;
      inp[11] = Math.min(1, distCenter / Math.max(120, this.zoneRadius));

      const out = s.brain.forward(inp);
      const fwdCmd = out[0];
      const strafeCmd = out[1];
      const turnCmd = out[2];
      const actCmd = out[3];

      // Asistencia suave de seguimiento táctico combinada con control neuronal de puntería
      const desiredAimTurn = bestEnemy
        ? Math.max(-1, Math.min(1, enemyAngleNorm * 2.8))
        : 0;
      const aimMix = bestEnemyVisible ? 0.58 : 0.25;
      const finalTurn = turnCmd * (1 - aimMix) + desiredAimTurn * aimMix;
      s.angle = normalizeAngle(s.angle + finalTurn * 4.8 * DT);

      const fx = Math.cos(s.angle);
      const fy = Math.sin(s.angle);
      const lx = -fy;
      const ly = fx;

      // Sesgo de rango por clase + flanqueo suave cuando enemigo está tras cobertura
      let moveFwd = fwdCmd;
      let moveStrafe = strafeCmd;
      if (bestEnemy) {
        if (s.role === 'sniper' && bestEnemyDist < 240 && bestEnemyVisible) {
          moveFwd = Math.min(moveFwd, -0.35);
        } else if (s.role === 'cqb' && bestEnemyDist > 130) {
          moveFwd = Math.max(moveFwd, 0.45);
        } else if (s.role === 'medic' && injuredAllyDist < 0.7 && s.hp > 40) {
          moveFwd = Math.max(moveFwd, 0.25);
        }
        if (!bestEnemyVisible && Math.abs(moveStrafe) < 0.22) {
          moveStrafe = s.id % 2 === 0 ? 0.36 : -0.36;
        }
      }

      const targetVx = (fx * moveFwd + lx * moveStrafe * 0.75) * cfg.speed * speedMult;
      const targetVy = (fy * moveFwd + ly * moveStrafe * 0.75) * cfg.speed * speedMult;

      s.vx = s.vx * 0.72 + targetVx * 0.28;
      s.vy = s.vy * 0.72 + targetVy * 0.28;
      s.x += s.vx * DT;
      s.y += s.vy * DT;

      // Límites de arena y colisión con coberturas/muros
      s.x = Math.max(24, Math.min(this.map.width - 24, s.x));
      s.y = Math.max(24, Math.min(this.map.height - 24, s.y));
      for (let o = 0; o < this.map.obstacles.length; o++) {
        resolveCircleRect(s, SOLDIER_RADIUS, this.map.obstacles[o]);
      }

      // Combate Cuerpo a Cuerpo (CQB automático/táctico si está a <= 30 px)
      if (bestEnemy && bestEnemyDist <= 31 && s.meleeCd <= 0) {
        s.meleeCd = 0.65;
        s.meleeTimer = 0.22;
        const mDmg = cfg.meleeDmg;
        bestEnemy.hp -= mDmg;
        s.damageDealt += mDmg;

        const kx = (bestEnemy.x - s.x) / Math.max(1, bestEnemyDist);
        const ky = (bestEnemy.y - s.y) / Math.max(1, bestEnemyDist);
        bestEnemy.vx += kx * 180;
        bestEnemy.vy += ky * 180;

        this.pushEvent(
          'melee',
          (s.x + bestEnemy.x) * 0.5,
          (s.y + bestEnemy.y) * 0.5,
          s.team,
          26,
          s.id,
          bestEnemy.id,
          'melee'
        );

        if (bestEnemy.hp <= 0) {
          bestEnemy.hp = 0;
          bestEnemy.alive = false;
          s.kills += 1;
          this.pushEvent('kill', bestEnemy.x, bestEnemy.y, s.team, 22, s.id, bestEnemy.id, 'melee');
        }
      }

      // Habilidad Especial de Médico: Pulso de curación en área (145 px)
      if (s.role === 'medic' && s.specialCd <= 0 && (injuredAllyDist < 0.24 || s.hp < s.maxHp * 0.75)) {
        let healedSomeone = false;
        for (let j = 0; j < this.soldiers.length; j++) {
          const ally = this.soldiers[j];
          if (!ally.alive || ally.team !== s.team || ally.hp >= ally.maxHp) continue;
          if (Math.hypot(ally.x - s.x, ally.y - s.y) <= 145) {
            const healAmt = Math.min(ally.maxHp - ally.hp, 24);
            ally.hp += healAmt;
            s.healingDone += healAmt;
            healedSomeone = true;
          }
        }
        if (healedSomeone) {
          s.specialCd = 2.4;
          s.healTimer = 0.35;
          this.pushEvent('heal', s.x, s.y, s.team, 145, s.id, -1);
        }
      }

      // Habilidad Especial de Vanguardia CQB: Granada táctica
      if (
        s.role === 'cqb' &&
        s.specialCd <= 0 &&
        bestEnemy &&
        bestEnemyDist > 90 &&
        bestEnemyDist < 310 &&
        actCmd > 0.1
      ) {
        s.specialCd = 5.4;
        const gAng = Math.atan2(bestEnemy.y - s.y, bestEnemy.x - s.x);
        const throwSpd = Math.min(265, bestEnemyDist * 0.85);
        this.projectiles.push({
          id: this.nextProjId++,
          ownerId: s.id,
          team: s.team,
          kind: 'grenade',
          weapon: 'grenade',
          x: s.x + Math.cos(gAng) * 16,
          y: s.y + Math.sin(gAng) * 16,
          vx: Math.cos(gAng) * throwSpd,
          vy: Math.sin(gAng) * throwSpd,
          damage: 54,
          distLeft: 999,
          fuse: 1.25,
        });
        this.pushEvent('grenade', s.x, s.y, s.team, 20, s.id, bestEnemy.id, 'grenade');
      }

      // Disparo con arma de fuego si hay enemigo visible dentro de rango y puntería alineada
      if (
        bestEnemy &&
        bestEnemyVisible &&
        bestEnemyDist <= cfg.range &&
        s.fireCd <= 0 &&
        Math.abs(enemyAngleNorm) < 0.16 &&
        actCmd > -0.35
      ) {
        s.fireCd = cfg.fireCd;
        s.firingTimer = 0.14;
        const shotAng =
          Math.atan2(bestEnemy.y - s.y, bestEnemy.x - s.x) + (Math.random() - 0.5) * cfg.spread;
        const weaponKind: ArenaWeaponKind =
          s.role === 'sniper' ? 'sniper' : s.role === 'cqb' ? 'smg' : 'rifle';
        this.projectiles.push({
          id: this.nextProjId++,
          ownerId: s.id,
          team: s.team,
          kind: s.role === 'sniper' ? 'sniper' : 'bullet',
          weapon: weaponKind,
          x: s.x + Math.cos(shotAng) * 16,
          y: s.y + Math.sin(shotAng) * 16,
          vx: Math.cos(shotAng) * cfg.bulletSpeed,
          vy: Math.sin(shotAng) * cfg.bulletSpeed,
          damage: cfg.damage,
          distLeft: cfg.range,
          fuse: 0,
        });
      }
    }

    // 2. Separación física soldado-a-soldado + revalidación contra obstáculos
    for (let i = 0; i < this.soldiers.length; i++) {
      const a = this.soldiers[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.soldiers.length; j++) {
        const b = this.soldiers[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = SOLDIER_RADIUS * 2;
        const dSq = dx * dx + dy * dy;
        if (dSq < minDist * minDist && dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const overlap = (minDist - d) * 0.5;
          const nx = dx / d;
          const ny = dy / d;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
        }
      }
    }
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive) continue;
      s.x = Math.max(24, Math.min(this.map.width - 24, s.x));
      s.y = Math.max(24, Math.min(this.map.height - 24, s.y));
      for (let o = 0; o < this.map.obstacles.length; o++) {
        resolveCircleRect(s, SOLDIER_RADIUS, this.map.obstacles[o]);
      }
    }

    // 3. Simulación de balas y granadas
    const survivingProjectiles: ActiveProjectile[] = [];
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];

      if (p.kind === 'grenade') {
        p.fuse -= DT;
        p.vx *= 0.965;
        p.vy *= 0.965;
        const nx = p.x + p.vx * DT;
        const ny = p.y + p.vy * DT;

        // Rebote simple si toca obstáculo o pared
        let blocked = nx < 22 || nx > this.map.width - 22 || ny < 22 || ny > this.map.height - 22;
        if (!blocked) {
          for (let o = 0; o < this.map.obstacles.length; o++) {
            const ob = this.map.obstacles[o];
            if (nx >= ob.x && nx <= ob.x + ob.w && ny >= ob.y && ny <= ob.y + ob.h) {
              blocked = true;
              break;
            }
          }
        }
        if (blocked) {
          p.vx *= -0.45;
          p.vy *= -0.45;
        } else {
          p.x = nx;
          p.y = ny;
        }

        if (p.fuse <= 0) {
          this.triggerExplosion(p.x, p.y, p.team, 105, p.damage, p.ownerId);
          continue;
        }
        survivingProjectiles.push(p);
        continue;
      }

      // Bala o tiro de francotirador
      const stepX = p.vx * DT;
      const stepY = p.vy * DT;
      const nx = p.x + stepX;
      const ny = p.y + stepY;
      p.distLeft -= Math.hypot(stepX, stepY);

      if (p.distLeft <= 0 || nx < 16 || nx > this.map.width - 16 || ny < 16 || ny > this.map.height - 16) {
        continue;
      }

      let hitWall = false;
      let hitObstacle: ArenaObstacle | null = null;
      for (let o = 0; o < this.map.obstacles.length; o++) {
        const ob = this.map.obstacles[o];
        if (ob.destroyed) continue;
        if (segmentIntersectsRect(p.x, p.y, nx, ny, ob) !== null) {
          hitWall = true;
          hitObstacle = ob;
          break;
        }
      }
      if (hitWall) {
        if (hitObstacle) {
          hitObstacle.hp -= p.damage;
          if (hitObstacle.hp <= 0 && !hitObstacle.destroyed) {
            hitObstacle.destroyed = true;
            this.pushEvent('destroy', hitObstacle.x + hitObstacle.w * 0.5, hitObstacle.y + hitObstacle.h * 0.5, p.team, Math.max(hitObstacle.w, hitObstacle.h), p.ownerId, -1, p.weapon);
            if (hitObstacle.kind === 'barrel') {
              this.triggerExplosion(hitObstacle.x + hitObstacle.w * 0.5, hitObstacle.y + hitObstacle.h * 0.5, p.team, 95, 65, p.ownerId);
            }
          }
        }
        continue;
      }

      let hitSoldier: PhysicsSoldier | null = null;
      for (let sIdx = 0; sIdx < this.soldiers.length; sIdx++) {
        const target = this.soldiers[sIdx];
        if (!target.alive || target.team === p.team) continue;

        // Distancia punto-segmento al centro del soldado
        const segDx = nx - p.x;
        const segDy = ny - p.y;
        const segLenSq = segDx * segDx + segDy * segDy || 1;
        const t = Math.max(0, Math.min(1, ((target.x - p.x) * segDx + (target.y - p.y) * segDy) / segLenSq));
        const closestX = p.x + segDx * t;
        const closestY = p.y + segDy * t;
        if (Math.hypot(target.x - closestX, target.y - closestY) <= SOLDIER_RADIUS + 2) {
          hitSoldier = target;
          break;
        }
      }

      if (hitSoldier) {
        // Cobertura reduce ligeramente daño de bala estándar
        const dmg = hitSoldier.inCover && p.kind === 'bullet' ? Math.round(p.damage * 0.78) : p.damage;
        hitSoldier.hp -= dmg;
        const owner = this.soldiers[p.ownerId];
        if (owner) owner.damageDealt += dmg;

        this.pushEvent('hit', hitSoldier.x, hitSoldier.y, p.team, 14, p.ownerId, hitSoldier.id, p.weapon);

        if (hitSoldier.hp <= 0) {
          hitSoldier.hp = 0;
          hitSoldier.alive = false;
          if (owner) owner.kills += 1;
          this.pushEvent('kill', hitSoldier.x, hitSoldier.y, p.team, 22, p.ownerId, hitSoldier.id, p.weapon);
        }
        continue;
      }

      p.x = nx;
      p.y = ny;
      survivingProjectiles.push(p);
    }
    this.projectiles = survivingProjectiles;

    // 4. Actualizar fitness evolutivo y comprobar victoria de escuadrón
    const teamAlive = [0, 0, 0];
    const teamScore = [0, 0, 0];

    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      s.fitness =
        s.damageDealt * 3 +
        s.kills * 420 +
        s.healingDone * 4 +
        (s.alive ? 300 + s.hp * 2 : 0) +
        (s.inCover ? 30 : 0);

      if (s.alive) {
        teamAlive[s.team] += 1;
      }
      teamScore[s.team] += s.fitness;
    }

    const aliveTeamsList: number[] = [];
    for (let t = 0; t < 3; t++) {
      if (teamAlive[t] > 0) aliveTeamsList.push(t);
    }

    let winnerTeam: number | null = null;
    if (aliveTeamsList.length === 1) {
      winnerTeam = aliveTeamsList[0];
    } else if (aliveTeamsList.length === 0) {
      // Muerte simultánea -> gana escuadrón con mayor puntuación táctica
      winnerTeam = 0;
      if (teamScore[1] > teamScore[winnerTeam]) winnerTeam = 1;
      if (teamScore[2] > teamScore[winnerTeam]) winnerTeam = 2;
    }

    let mvpName = 'Soldado';
    if (winnerTeam !== null) {
      const mvp = [...this.soldiers].sort((a, b) => b.fitness - a.fitness)[0];
      if (mvp) {
        const teamTag = mvp.team === 0 ? 'Cian' : mvp.team === 1 ? 'Ámbar' : 'Carmesí';
        mvpName = `${teamTag} #${(mvp.id % 5) + 1} (${mvp.kills} bajas)`;
      }
    }

    return {
      winnerTeam,
      finishTimeMs: Math.round(this.elapsedTime * 1000),
      aliveTeams: aliveTeamsList.length,
      mvpName,
    };
  }

  public getSoldierSnapshots(): SoldierSnapshot[] {
    return this.soldiers.map((s) => ({
      id: s.id,
      team: s.team,
      role: s.role,
      x: Math.round(s.x * 10) / 10,
      y: Math.round(s.y * 10) / 10,
      angle: Math.round(s.angle * 1000) / 1000,
      hp: Math.max(0, Math.round(s.hp)),
      maxHp: s.maxHp,
      alive: s.alive,
      firing: s.firingTimer > 0,
      meleeing: s.meleeTimer > 0,
      healing: s.healTimer > 0,
      inCover: s.inCover,
      kills: s.kills,
      damageDealt: Math.round(s.damageDealt),
      fitness: Math.round(s.fitness),
      rays: [
        Math.round(s.rays[0] * 100) / 100,
        Math.round(s.rays[1] * 100) / 100,
        Math.round(s.rays[2] * 100) / 100,
        Math.round(s.rays[3] * 100) / 100,
      ],
    }));
  }

  public getProjectileSnapshots(): ProjectileSnapshot[] {
    return this.projectiles.map((p) => ({
      id: p.id,
      team: p.team,
      kind: p.kind,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      vx: Math.round(p.vx),
      vy: Math.round(p.vy),
      fuse: p.kind === 'grenade' ? Math.round(p.fuse * 100) / 100 : undefined,
    }));
  }
}
