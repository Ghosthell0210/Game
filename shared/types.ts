export type GameMode = 'race' | 'arena';
export type ArenaSubMode = 'rookie' | 'training';
export type TrackKey = 'oval' | 's_curves' | 'urban' | 'procedural';
export type ArenaMapKey = 'bunker' | 'ruins' | 'compound' | 'arena_proc';
export type MapOrTrackKey = TrackKey | ArenaMapKey;
export type WeatherMode = 'dry' | 'wet';
export type RoomPhase = 'LOBBY' | 'RACING' | 'FINISHED';
export type SimSpeed = 1 | 2 | 4 | 25 | 50 | 100;
export type SoldierRole = 'assault' | 'sniper' | 'medic' | 'cqb';

export interface Vec2 {
  x: number;
  y: number;
}

export interface TrackSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  length: number;
  cumDist: number;
}

export interface WallSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface CheckpointGate {
  index: number;
  x: number;
  y: number;
  nx: number; // forward tangent
  ny: number;
  px: number; // perpendicular across track
  py: number;
  halfWidth: number;
}

export interface TrackData {
  key: TrackKey;
  name: string;
  seed: number;
  width: number;
  height: number;
  asphaltHalfWidth: number;
  kerbHalfWidth: number;
  wallHalfWidth: number;
  totalLength: number;
  centerline: Vec2[];
  innerWall: Vec2[];
  outerWall: Vec2[];
  segments: TrackSegment[];
  wallSegments: WallSegment[];
  checkpoints: CheckpointGate[];
  startPos: Vec2;
  startAngle: number;
}

export interface ArenaObstacle {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'wall' | 'cover' | 'pillar' | 'barrel' | 'crate';
  hp: number;
  maxHp: number;
  destroyed: boolean;
}

export interface ArenaMapData {
  key: ArenaMapKey;
  name: string;
  seed: number;
  width: number;
  height: number;
  obstacles: ArenaObstacle[];
  teamSpawns: Vec2[][];
}

export interface CarMeta {
  index: number;
  name: string;
  color: string;
  accent: string;
}

export interface SquadMeta {
  index: number;
  code: string;
  name: string;
  color: string;
  accent: string;
  shape: 'diamond' | 'triangle' | 'hexagon';
}

export interface CarSnapshot {
  id: number;
  x: number;
  y: number;
  angle: number;
  velAngle: number;
  speed: number;
  drift: number;
  cp: number;
  alive: boolean;
  dnq: boolean;
  finished: boolean;
  fitness: number;
  rays: [number, number, number, number, number];
}

export interface SoldierSnapshot {
  id: number;
  team: number; // 0 | 1 | 2
  role: SoldierRole;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  firing: boolean;
  meleeing: boolean;
  healing: boolean;
  inCover: boolean;
  kills: number;
  damageDealt: number;
  fitness: number;
  rays: [number, number, number, number];
}

export interface ProjectileSnapshot {
  id: number;
  team: number;
  kind: 'bullet' | 'sniper' | 'grenade';
  x: number;
  y: number;
  vx: number;
  vy: number;
  fuse?: number;
}

export type ArenaWeaponKind = 'rifle' | 'sniper' | 'smg' | 'grenade' | 'melee' | 'zone';
export type ArenaEventKind = 'kill' | 'grenade' | 'explosion' | 'heal' | 'melee' | 'hit' | 'destroy';

export interface ArenaEventSnapshot {
  seq: number;
  timeMs: number;
  kind: ArenaEventKind;
  x: number;
  y: number;
  team: number;
  radius: number;
  actorId: number; // 0..14 or -1 for zone
  targetId: number; // 0..14 or -1
  weapon?: ArenaWeaponKind;
}

export interface RoomParticipant {
  clientId: string;
  uid: string | null;
  displayName: string;
  photoURL?: string;
  isGuest: boolean;
  isHost: boolean;
  credits: number;
}

export interface RoomBetSummary {
  clientId: string;
  uid: string | null;
  displayName: string;
  isGuest: boolean;
  carIndex: number; // 0..9 in race, 0..2 in arena
  amount: number;
}

export interface RaceFinishPayload {
  matchId: string;
  roomCode: string;
  gameMode: GameMode;
  trackKey: MapOrTrackKey;
  trackSeed: number;
  weather: WeatherMode;
  winnerCarIndex: number; // car index (0..9) or squad index (0..2)
  winnerCarName: string;
  mvpName?: string;
  generationReached: number;
  finishTimeMs: number;
  totalPool: number;
  jackpotRolloverIn: number;
  jackpotRolloverOut: number;
  isNewRecord: boolean;
  settlements: {
    clientId: string;
    uid: string | null;
    displayName: string;
    isGuest: boolean;
    carIndex: number;
    amount: number;
    payout: number;
    status: 'won' | 'lost' | 'rolled_over';
    newCredits: number;
  }[];
}

export interface RoomSnapshot {
  roomCode: string;
  isGlobal: boolean;
  gameMode: GameMode;
  arenaSubMode: ArenaSubMode;
  phase: RoomPhase;
  trackKey: TrackKey;
  trackSeed: number;
  arenaMapKey: ArenaMapKey;
  arenaSeed: number;
  weather: WeatherMode;
  simSpeed: SimSpeed;
  showSensorsRoom: boolean;
  showSkidsRoom: boolean;
  generation: number;
  mutationRate: number;
  bestFitnessRecord: number;
  arenaGeneration: number;
  arenaMutationRate: number;
  arenaBestFitnessRecord: number;
  elapsedMs: number;
  zoneRadius: number;
  rolloverPot: number;
  autoResetAt: number;
  hostClientId: string | null;
  participants: RoomParticipant[];
  bets: RoomBetSummary[];
  carPools: number[];
  carsMeta: CarMeta[];
  squadsMeta: SquadMeta[];
  track: TrackData;
  arenaMap: ArenaMapData;
  lastFinish: RaceFinishPayload | null;
}

export interface PublicMatchSummary {
  matchId: string;
  roomCode: string;
  gameMode?: GameMode;
  trackKey: MapOrTrackKey;
  weather: WeatherMode;
  winnerCarIndex: number;
  winnerCarName: string;
  generationReached: number;
  finishTimeMs: number;
  totalPool: number;
  jackpotRolloverOut: number;
  createdAt: string;
}

export interface PublicTrackRecordSummary {
  recordId: string;
  gameMode?: GameMode;
  trackKey: MapOrTrackKey;
  weather: WeatherMode;
  bestTimeMs: number;
  bestGeneration: number;
  bestCarName: string;
  achievedAt: string;
}

export const CAR_ROSTER: CarMeta[] = [
  { index: 0, name: 'Apex-01', color: '#06B6D4', accent: '#67E8F9' },
  { index: 1, name: 'Vortex-02', color: '#F59E0B', accent: '#FDE68A' },
  { index: 2, name: 'Kinetix-03', color: '#10B981', accent: '#6EE7B7' },
  { index: 3, name: 'Drift-04', color: '#F43F5E', accent: '#FDA4AF' },
  { index: 4, name: 'Nova-05', color: '#3B82F6', accent: '#93C5FD' },
  { index: 5, name: 'Pulse-06', color: '#A855F7', accent: '#D8B4FE' },
  { index: 6, name: 'Titan-07', color: '#EC4899', accent: '#F9A8D4' },
  { index: 7, name: 'Zenith-08', color: '#EAB308', accent: '#FEF08A' },
  { index: 8, name: 'Spectre-09', color: '#14B8A6', accent: '#5EEAD4' },
  { index: 9, name: 'Hyper-10', color: '#FB923C', accent: '#FED7AA' },
];

export const SQUAD_ROSTER: SquadMeta[] = [
  { index: 0, code: 'A', name: 'Escuadrón Cian', color: '#06B6D4', accent: '#67E8F9', shape: 'diamond' },
  { index: 1, code: 'B', name: 'Escuadrón Ámbar', color: '#F59E0B', accent: '#FDE68A', shape: 'triangle' },
  { index: 2, code: 'C', name: 'Escuadrón Carmesí', color: '#F43F5E', accent: '#FDA4AF', shape: 'hexagon' },
];

export const SQUAD_ROLE_PATTERN: SoldierRole[] = ['assault', 'assault', 'sniper', 'medic', 'cqb'];

export const ROLE_LABELS: Record<SoldierRole, { short: string; name: string }> = {
  assault: { short: 'AS', name: 'Asalto' },
  sniper: { short: 'SN', name: 'Francotirador' },
  medic: { short: 'MD', name: 'Médico' },
  cqb: { short: 'CQ', name: 'Vanguardia CQB' },
};
