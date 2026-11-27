import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  Box,
  Gift,
  LogOut,
  PanelRightClose,
  PanelRightOpen,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ArenaEventSnapshot,
  ArenaMapKey,
  ArenaSubMode,
  ArenaWeaponKind,
  CAR_ROSTER,
  CarSnapshot,
  GameMode,
  ProjectileSnapshot,
  RaceFinishPayload,
  ROLE_LABELS,
  RoomPhase,
  RoomSnapshot,
  SimSpeed,
  SoldierRole,
  SoldierSnapshot,
  SQUAD_ROSTER,
  TrackKey,
  WeatherMode,
} from '../shared/types.ts';
import { Arena3DCanvas } from './components/Arena3DCanvas.tsx';
import { ArenaCanvas } from './components/ArenaCanvas.tsx';
import { ArenaLeaderboard } from './components/ArenaLeaderboard.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { BettingPanel } from './components/BettingPanel.tsx';
import { CombatLog } from './components/CombatLog.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { HistoryModal } from './components/HistoryModal.tsx';
import { LiveLeaderboard } from './components/LiveLeaderboard.tsx';
import { ModeSelectScreen } from './components/ModeSelectScreen.tsx';
import { RaceResultModal } from './components/RaceResultModal.tsx';
import { RoomsModal } from './components/RoomsModal.tsx';
import { Track3DCanvas } from './components/Track3DCanvas.tsx';
import { TrackCanvas } from './components/TrackCanvas.tsx';
import { auth, googleAuthProvider } from './lib/firebase.ts';
import {
  persistDailyBonus,
  persistRaceSettlement,
  PersistentUserProfile,
  syncOrCreateUserProfile,
} from './lib/firestoreStore.ts';
import { soundManager } from './lib/soundManager.ts';

type MobileTab = 'bet' | 'leaderboard';

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400';

const IDX_TO_ROLE: SoldierRole[] = ['assault', 'sniper', 'medic', 'cqb'];
const IDX_TO_PROJ = ['bullet', 'sniper', 'grenade'] as const;
const IDX_TO_EV = ['kill', 'grenade', 'explosion', 'heal', 'melee', 'hit'] as const;
const IDX_TO_WEAPON: ArenaWeaponKind[] = ['rifle', 'sniper', 'smg', 'grenade', 'melee', 'zone'];

function EvoRaceApp() {
  const wsRef = useRef<WebSocket | null>(null);
  const carsRef = useRef<CarSnapshot[]>([]);
  const soldiersRef = useRef<SoldierSnapshot[]>([]);
  const projectilesRef = useRef<ProjectileSnapshot[]>([]);
  const arenaEventsRef = useRef<ArenaEventSnapshot[]>([]);
  const zoneRadiusRef = useRef<number>(960);
  const profileRef = useRef<PersistentUserProfile | null>(null);
  const firebaseUserRef = useRef<User | null>(null);
  const guestNicknameRef = useRef<string | null>(null);
  const myClientIdRef = useRef<string>('');
  const focusedCarIdRef = useRef<number>(0);
  const focusedSoldierIdRef = useRef<number>(0);
  const gameModeRef = useRef<GameMode>('race');
  const roomPhaseRef = useRef<RoomPhase>('LOBBY');
  const weatherRef = useRef<WeatherMode>('dry');

  const [wsReady, setWsReady] = useState(false);
  const [myClientId, setMyClientId] = useState<string>('');
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [leaderboardCars, setLeaderboardCars] = useState<CarSnapshot[]>([]);
  const [leaderboardSoldiers, setLeaderboardSoldiers] = useState<SoldierSnapshot[]>([]);
  const [zoneRadius, setZoneRadius] = useState<number>(960);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [generation, setGeneration] = useState(1);
  const [mutationRate, setMutationRate] = useState(14);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<PersistentUserProfile | null>(null);
  const [guestNickname, setGuestNickname] = useState<string | null>(null);
  const [myCredits, setMyCredits] = useState<number>(1000);

  const [authChecked, setAuthChecked] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [focusedCarId, setFocusedCarId] = useState<number>(0);
  const [focusedSoldierId, setFocusedSoldierId] = useState<number>(0);
  const [selectedSquadId, setSelectedSquadId] = useState<number>(0);
  const [showSensorsLocal, setShowSensorsLocal] = useState(true);
  const [showSkidsLocal, setShowSkidsLocal] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileTab>('bet');

  const [audioMuted, setAudioMuted] = useState(false);
  const [audioVolume, setAudioVolume] = useState(0.65);

  const [roomsOpen, setRoomsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [finishResult, setFinishResult] = useState<RaceFinishPayload | null>(null);
  const [combatLogVersion, setCombatLogVersion] = useState(0);
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('3d');
  const [showModeSelect, setShowModeSelect] = useState(true);

  const handleSelectMode = (gameMode: GameMode, arenaSubMode: ArenaSubMode) => {
    soundManager.playUiClick();
    sendWs({ type: 'room:config', gameMode, arenaSubMode });
    if (arenaSubMode === 'training') {
      sendWs({ type: 'race:controls', simSpeed: 50 });
    }
    setShowModeSelect(false);
  };

  useEffect(() => {
    focusedCarIdRef.current = focusedCarId;
  }, [focusedCarId]);

  useEffect(() => {
    focusedSoldierIdRef.current = focusedSoldierId;
  }, [focusedSoldierId]);

  // Desbloqueo seguro de AudioContext en la primera interacción del usuario
  useEffect(() => {
    const unlockAudio = () => {
      if (!soundManager.isInitialized()) {
        soundManager.unlock();
      }
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      soundManager.dispose();
    };
  }, []);

  const toggleMute = useCallback(() => {
    soundManager.unlock();
    setAudioMuted((prev) => {
      const next = !prev;
      soundManager.setMuted(next);
      return next;
    });
  }, []);

  const handleVolumeChange = (val: number) => {
    soundManager.unlock();
    setAudioVolume(val);
    soundManager.setVolume(val);
    if (val > 0 && audioMuted) {
      setAudioMuted(false);
      soundManager.setMuted(false);
    }
  };

  // Atajos de teclado globales (M audio, P ampliar mapa, 1-0 seleccionar coche / 1-3 escuadrón)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setPanelOpen((v) => !v);
      } else if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        soundManager.playUiClick();
        setViewMode((m) => (m === '3d' ? '2d' : '3d'));
      } else if (gameModeRef.current === 'arena') {
        if (e.key === '1' || e.key === '2' || e.key === '3') {
          const sq = Number(e.key) - 1;
          setSelectedSquadId(sq);
          setFocusedSoldierId(sq * 5);
        }
      } else if (e.key >= '1' && e.key <= '9') {
        setFocusedCarId(Number(e.key) - 1);
      } else if (e.key === '0') {
        setFocusedCarId(9);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleMute]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  // Conexión WebSocket persistente
  useEffect(() => {
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = async () => {
        setWsReady(true);
        const u = firebaseUserRef.current;
        if (u && profileRef.current) {
          const idToken = await u.getIdToken();
          ws.send(
            JSON.stringify({
              type: 'auth:google',
              idToken,
              credits: profileRef.current.credits,
            })
          );
        } else if (guestNicknameRef.current) {
          ws.send(JSON.stringify({ type: 'auth:guest', nickname: guestNicknameRef.current }));
        }
      };

      ws.onmessage = async (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          switch (msg.type) {
            case 'ws:connected':
              myClientIdRef.current = msg.clientId;
              setMyClientId(msg.clientId);
              break;
            case 'room:state': {
              const st: RoomSnapshot = msg.state;
              const prevPhase = roomPhaseRef.current;
              const prevMode = gameModeRef.current;
              gameModeRef.current = st.gameMode;
              roomPhaseRef.current = st.phase;
              weatherRef.current = st.weather;
              zoneRadiusRef.current = st.zoneRadius;
              if (prevPhase !== 'RACING' && st.phase === 'RACING') {
                soundManager.playRoundStart();
              }
              if (prevMode !== st.gameMode && st.gameMode === 'arena') {
                arenaEventsRef.current = [];
                soundManager.resetArenaTracking();
                setCombatLogVersion((v) => v + 1);
              }
              setRoom(st);
              setZoneRadius(st.zoneRadius);
              setGeneration(st.gameMode === 'arena' ? st.arenaGeneration : st.generation);
              setMutationRate(st.gameMode === 'arena' ? st.arenaMutationRate : st.mutationRate);
              setElapsedMs(st.elapsedMs);
              break;
            }
            case 'race:cars_init': {
              carsRef.current = msg.cars;
              setLeaderboardCars(msg.cars);
              soundManager.updateFromSnapshots(
                msg.cars,
                focusedCarIdRef.current,
                roomPhaseRef.current,
                weatherRef.current
              );
              break;
            }
            case 'race:frame': {
              setGeneration(msg.gen);
              setElapsedMs(msg.t);
              setMutationRate(msg.mut);
              const decoded: CarSnapshot[] = msg.c.map((arr: number[]) => ({
                id: arr[0],
                x: arr[1],
                y: arr[2],
                angle: arr[3],
                velAngle: arr[4],
                speed: arr[5],
                drift: arr[6],
                cp: arr[7],
                alive: Boolean(arr[8] & 1),
                dnq: Boolean(arr[8] & 2),
                finished: Boolean(arr[8] & 4),
                fitness: arr[9],
                rays: [arr[10], arr[11], arr[12], arr[13], arr[14]],
              }));
              carsRef.current = decoded;
              setLeaderboardCars(decoded);
              soundManager.updateFromSnapshots(
                decoded,
                focusedCarIdRef.current,
                roomPhaseRef.current,
                weatherRef.current
              );
              break;
            }
            case 'arena:soldiers_init': {
              soldiersRef.current = msg.soldiers;
              projectilesRef.current = msg.projectiles || [];
              arenaEventsRef.current = [];
              soundManager.resetArenaTracking();
              setCombatLogVersion((v) => v + 1);
              const zr = typeof msg.zoneRadius === 'number' ? msg.zoneRadius : 960;
              zoneRadiusRef.current = zr;
              setZoneRadius(zr);
              setLeaderboardSoldiers(msg.soldiers);
              soundManager.updateFromArenaSnapshots(
                msg.soldiers,
                [],
                focusedSoldierIdRef.current,
                roomPhaseRef.current,
                weatherRef.current,
                zr
              );
              break;
            }
            case 'arena:frame': {
              setGeneration(msg.gen);
              setElapsedMs(msg.t);
              setMutationRate(msg.mut);
              zoneRadiusRef.current = msg.zr;
              setZoneRadius(msg.zr);

              const decodedSoldiers: SoldierSnapshot[] = msg.s.map((arr: number[]) => ({
                id: arr[0],
                team: arr[1],
                role: IDX_TO_ROLE[arr[2]] ?? 'assault',
                x: arr[3],
                y: arr[4],
                angle: arr[5],
                hp: arr[6],
                maxHp: arr[7],
                alive: Boolean(arr[8] & 1),
                firing: Boolean(arr[8] & 2),
                meleeing: Boolean(arr[8] & 4),
                healing: Boolean(arr[8] & 8),
                inCover: Boolean(arr[8] & 16),
                kills: arr[9],
                damageDealt: arr[10],
                fitness: arr[10] * 3 + arr[9] * 420 + (arr[8] & 1 ? 300 + arr[6] * 2 : 0),
                rays: [arr[11], arr[12], arr[13], arr[14]],
              }));

              const decodedProj: ProjectileSnapshot[] = (msg.p || []).map((arr: number[]) => ({
                id: arr[0],
                team: arr[1],
                kind: IDX_TO_PROJ[arr[2]] ?? 'bullet',
                x: arr[3],
                y: arr[4],
                vx: arr[5],
                vy: arr[6],
                fuse: arr[7] > 0 ? arr[7] : undefined,
              }));

              const decodedEvents: ArenaEventSnapshot[] = (msg.ev || []).map((arr: number[]) => ({
                seq: arr[0],
                timeMs: arr[1],
                kind: IDX_TO_EV[arr[2]] ?? 'hit',
                x: arr[3],
                y: arr[4],
                team: arr[5],
                radius: arr[6],
                actorId: arr[7] ?? -1,
                targetId: arr[8] ?? -1,
                weapon: arr[9] >= 0 ? IDX_TO_WEAPON[arr[9]] : undefined,
              }));

              soldiersRef.current = decodedSoldiers;
              projectilesRef.current = decodedProj;
              if (decodedEvents.length > 0) {
                arenaEventsRef.current.push(...decodedEvents);
                if (arenaEventsRef.current.length > 80) {
                  arenaEventsRef.current.splice(0, arenaEventsRef.current.length - 80);
                }
                if (decodedEvents.some((e) => e.kind !== 'hit')) {
                  setCombatLogVersion((v) => v + 1);
                }
              }

              setLeaderboardSoldiers(decodedSoldiers);
              soundManager.updateFromArenaSnapshots(
                decodedSoldiers,
                decodedEvents,
                focusedSoldierIdRef.current,
                roomPhaseRef.current,
                weatherRef.current,
                msg.zr
              );
              break;
            }
            case 'evo:next_gen':
              showToast(
                `Generación ${msg.generation} iniciada · Mutación ${msg.mutationRate}%${
                  msg.improved ? ' (Nuevo avance)' : ''
                }`
              );
              break;
            case 'user:credits':
              setMyCredits(msg.credits);
              break;
            case 'user:bonus_claimed': {
              setMyCredits(msg.credits);
              showToast('Bono diario de +500 pts acreditado');
              if (firebaseUserRef.current && profileRef.current) {
                const updated = {
                  ...profileRef.current,
                  credits: msg.credits,
                  lastDailyBonusAt: msg.claimedAtIso,
                };
                profileRef.current = updated;
                setUserProfile(updated);
                await persistDailyBonus(
                  firebaseUserRef.current.uid,
                  msg.credits,
                  msg.claimedAtIso
                );
              }
              break;
            }
            case 'race:finished': {
              roomPhaseRef.current = 'FINISHED';
              const finishPayload: RaceFinishPayload = msg.payload;
              setFinishResult(finishPayload);
              const mySettle = finishPayload.settlements.find(
                (s) =>
                  (firebaseUserRef.current && !s.isGuest && s.uid === firebaseUserRef.current.uid) ||
                  s.clientId === myClientIdRef.current
              );
              soundManager.playVictoryFanfare(mySettle?.status === 'won');
              if (mySettle) {
                setMyCredits(mySettle.newCredits);
              }
              if (firebaseUserRef.current && profileRef.current) {
                try {
                  const nextProf = await persistRaceSettlement(
                    firebaseUserRef.current,
                    profileRef.current,
                    finishPayload
                  );
                  profileRef.current = nextProf;
                  setUserProfile(nextProf);
                  setMyCredits(nextProf.credits);
                } catch (err) {
                  console.error('Error guardando liquidación en Firestore:', err);
                }
              }
              break;
            }
            case 'error':
              showToast(msg.message || 'Error en la sala');
              break;
          }
        } catch (err) {
          console.error('Error procesando mensaje WS:', err);
        }
      };

      ws.onclose = () => {
        setWsReady(false);
        if (!closed) {
          reconnectTimer = setTimeout(connect, 1500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [showToast]);

  // Sincronizar saldo personal desde room.participants
  useEffect(() => {
    if (!room || !myClientId) return;
    const me = room.participants.find((p) => p.clientId === myClientId);
    if (me) {
      setMyCredits(me.credits);
    }
  }, [room, myClientId]);

  // Listener de Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      firebaseUserRef.current = user;
      setFirebaseUser(user);
      if (user) {
        try {
          setAuthLoading(true);
          const prof = await syncOrCreateUserProfile(user);
          profileRef.current = prof;
          setUserProfile(prof);
          setMyCredits(prof.credits);
          guestNicknameRef.current = null;
          setGuestNickname(null);

          if (wsRef.current?.readyState === WebSocket.OPEN) {
            const idToken = await user.getIdToken();
            wsRef.current.send(
              JSON.stringify({
                type: 'auth:google',
                idToken,
                credits: prof.credits,
              })
            );
          }
        } catch (err) {
          setAuthError('No se pudo cargar tu perfil desde Firestore.');
          console.error(err);
        } finally {
          setAuthLoading(false);
          setAuthChecked(true);
        }
      } else {
        profileRef.current = null;
        setUserProfile(null);
        setAuthChecked(true);
      }
    });
    return () => unsub();
  }, []);

  const handleGoogleLogin = async () => {
    soundManager.unlock();
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      setAuthError(err?.message || 'Inicio de sesión cancelado.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGuestLogin = (nickname: string) => {
    soundManager.unlock();
    const clean = nickname.trim() || 'PilotoInvitado';
    guestNicknameRef.current = clean;
    setGuestNickname(clean);
    setMyCredits(1000);
    sendWs({ type: 'auth:guest', nickname: clean });
  };

  const handleLogout = async () => {
    sendWs({ type: 'auth:logout' });
    if (firebaseUser) {
      await signOut(auth);
    }
    guestNicknameRef.current = null;
    setGuestNickname(null);
    setRoom(null);
    carsRef.current = [];
    soldiersRef.current = [];
    projectilesRef.current = [];
    arenaEventsRef.current = [];
    soundManager.resetArenaTracking();
    setCombatLogVersion((v) => v + 1);
    setLeaderboardCars([]);
    setLeaderboardSoldiers([]);
    setFinishResult(null);
  };

  const handleSelectCar = (id: number) => {
    soundManager.playUiClick();
    setFocusedCarId(id);
  };

  const handleSelectSoldier = (id: number) => {
    soundManager.playUiClick();
    setFocusedSoldierId(id);
    setSelectedSquadId(Math.floor(id / 5));
  };

  const handleSelectSquad = (team: number) => {
    soundManager.playUiClick();
    setSelectedSquadId(team);
    setFocusedSoldierId(team * 5);
  };

  const isAuthenticated = Boolean(firebaseUser || guestNickname);
  const activeDisplayName = userProfile?.displayName || guestNickname || 'Piloto';
  const myBet = room?.bets.find((b) => b.clientId === myClientId);
  const isHostOrGlobal = Boolean(room && (room.isGlobal || room.hostClientId === myClientId));
  const isArena = room?.gameMode === 'arena';

  // Datos de telemetría para barra superior dedicada fuera del mapa
  const aliveCount = leaderboardCars.filter((c) => c.alive).length;
  const focusedCar = leaderboardCars.find((c) => c.id === focusedCarId);
  const focusedMeta = CAR_ROSTER[focusedCarId];

  const squadAliveCounts = [0, 1, 2].map(
    (t) => leaderboardSoldiers.filter((s) => s.team === t && s.alive).length
  );
  const focusedSoldier = leaderboardSoldiers.find((s) => s.id === focusedSoldierId);
  const focusedSquadMeta = focusedSoldier ? SQUAD_ROSTER[focusedSoldier.team] : SQUAD_ROSTER[0];
  const formattedTime = (elapsedMs / 1000).toFixed(2);

  return (
    <div className="min-h-screen flex flex-col bg-[#06080D] text-slate-100 overflow-x-hidden">
      {/* Barra Superior (3 Zonas · >=44px táctil) */}
      <header className="min-h-[56px] border-b border-[#243044] bg-[#0B0F19] px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
        {/* Zona 1: Wordmark */}
        <div className="flex items-center shrink-0">
          <span className="font-display font-bold text-base sm:text-lg tracking-tight text-white whitespace-nowrap">
            EvoRace Bet
          </span>
        </div>

        {/* Zona 2: Navegación */}
        <nav
          aria-label="Navegación principal"
          className="flex items-center gap-1 sm:gap-5 text-xs sm:text-sm font-semibold text-slate-300"
        >
          <button
            type="button"
            onClick={() => {
              setRoomsOpen(false);
              setHistoryOpen(false);
            }}
            className={`min-h-[44px] px-2 sm:px-2.5 hover:text-white transition-colors whitespace-nowrap shrink-0 text-white rounded-lg ${focusRing}`}
          >
            <span className="sm:hidden">Pista</span>
            <span className="hidden sm:inline">Pista en Vivo</span>
          </button>
          <button
            type="button"
            onClick={() => setRoomsOpen(true)}
            disabled={!room}
            className={`min-h-[44px] px-2 sm:px-2.5 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 flex items-center gap-1.5 rounded-lg ${focusRing}`}
          >
            <Users className="w-4 h-4 text-cyan-400 hidden sm:inline" aria-hidden="true" />
            Salas {room ? `(${room.roomCode})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setShowModeSelect(true)}
            className={`min-h-[44px] px-2 sm:px-2.5 text-cyan-400 hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 rounded-lg ${focusRing}`}
          >
            Modo / Submodo
          </button>
        </nav>

        {/* Zona 3: Saldo + Bono Diario + Cuenta */}
        <div className="flex items-center gap-2.5 shrink-0">
          {isAuthenticated && (
            <>
              <div className="text-right hidden sm:block">
                <div className="text-xs font-mono font-bold tabular-nums text-amber-300">
                  {myCredits.toLocaleString()} pts
                </div>
                <div className="text-[11px] text-slate-300 truncate max-w-[130px]">
                  {activeDisplayName}
                </div>
              </div>

              {myCredits === 0 && (
                <button
                  type="button"
                  onClick={() => sendWs({ type: 'user:claim_bonus' })}
                  className={`min-h-[44px] px-3 py-1.5 bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 ${focusRing}`}
                >
                  <Gift className="w-4 h-4" aria-hidden="true" />
                  Bono +500
                </button>
              )}

              <button
                type="button"
                onClick={handleLogout}
                aria-label="Cambiar cuenta o cerrar sesión"
                title="Cambiar cuenta o salir"
                className={`min-h-[44px] min-w-[44px] flex items-center justify-center bg-[#0F1420] hover:bg-slate-800 border border-[#243044] rounded-lg text-slate-200 hover:text-white transition-colors shrink-0 ${focusRing}`}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Barra de Telemetría Dedicada (Fuera del Mapa, Cero Obstrucción) */}
      {room && (
        <div
          aria-label="Barra de telemetría de escenario y controles de vista"
          className="border-b border-[#243044] bg-[#0F1420] px-3 sm:px-5 py-1.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="font-display font-bold text-sm text-white">
              {isArena ? room.arenaMap.name : room.track.name}
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className={room.weather === 'wet' ? 'text-cyan-300 font-semibold' : 'text-amber-300 font-semibold'}>
              {isArena
                ? room.weather === 'wet'
                  ? 'Tormenta'
                  : 'Despejado'
                : room.weather === 'wet'
                ? 'Mojado'
                : 'Seco'}
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-200">
              Gen {generation}
            </span>
            <span className="text-slate-600 hidden sm:inline" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-300 hidden sm:inline">
              Mut {mutationRate}%
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-bold text-cyan-300">
              {formattedTime}s
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>

            {isArena ? (
              <>
                <span className="inline-flex items-center gap-2 font-mono tabular-nums font-semibold">
                  {SQUAD_ROSTER.map((sq, idx) => (
                    <span key={sq.index} style={{ color: sq.color }}>
                      {sq.code} {squadAliveCounts[idx]}/5
                    </span>
                  ))}
                </span>
                {zoneRadius < 950 && (
                  <>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums font-semibold text-rose-300">
                      Zona {zoneRadius}m
                    </span>
                  </>
                )}
                {focusedSoldier && (
                  <>
                    <span className="text-slate-600 hidden md:inline" aria-hidden="true">·</span>
                    <span className="hidden md:inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-200">
                      <span
                        className="w-2.5 h-2.5 rounded-sm inline-block"
                        style={{ backgroundColor: focusedSquadMeta?.color }}
                        aria-hidden="true"
                      />
                      <span>
                        {focusedSquadMeta?.code}
                        {(focusedSoldier.id % 5) + 1}·{ROLE_LABELS[focusedSoldier.role].short}
                      </span>
                      <span className="text-slate-400">
                        {focusedSoldier.alive ? `${focusedSoldier.hp} HP` : 'KIA'}
                      </span>
                      <span className="text-amber-300">{focusedSoldier.kills}B</span>
                    </span>
                  </>
                )}
              </>
            ) : (
              <>
                <span className="font-mono tabular-nums text-emerald-300 font-semibold">
                  {aliveCount}/10 en pista
                </span>
                {focusedCar && (
                  <>
                    <span className="text-slate-600 hidden md:inline" aria-hidden="true">·</span>
                    <span className="hidden md:inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-200">
                      <span
                        className="w-2.5 h-2.5 rounded-sm inline-block"
                        style={{ backgroundColor: focusedMeta?.color }}
                        aria-hidden="true"
                      />
                      <span>{focusedMeta?.name}</span>
                      <span className="text-slate-400">
                        {Math.round(focusedCar.speed * 0.65)} km/h
                      </span>
                      <span className="text-cyan-300">
                        CP {Math.min(25, focusedCar.cp)}/25
                      </span>
                    </span>
                  </>
                )}
              </>
            )}
          </div>

          {/* Controles rápidos de Vista 2D/3D, Audio y Expansión de Mapa */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Modo de visualización 2D o 3D"
              className="flex items-center gap-0.5 bg-[#090D16] border border-[#243044] rounded-lg p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === '2d'}
                onClick={() => {
                  soundManager.playUiClick();
                  setViewMode('2d');
                }}
                title="Mapa táctico 2D (tecla V)"
                className={`min-h-[36px] px-2.5 rounded-md text-xs font-mono font-bold transition-colors ${focusRing} ${
                  viewMode === '2d'
                    ? 'bg-cyan-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                2D
              </button>
              <button
                type="button"
                aria-pressed={viewMode === '3d'}
                onClick={() => {
                  soundManager.playUiClick();
                  setViewMode('3d');
                }}
                title="Modelado 3D interactivo (tecla V)"
                className={`min-h-[36px] px-2.5 rounded-md text-xs font-mono font-bold flex items-center gap-1 transition-colors ${focusRing} ${
                  viewMode === '3d'
                    ? 'bg-cyan-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Box className="w-3.5 h-3.5" aria-hidden="true" />
                3D
              </button>
            </div>

            <div className="flex items-center gap-1.5 bg-[#090D16] border border-[#243044] rounded-lg px-1.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-pressed={!audioMuted}
                aria-label={audioMuted ? 'Activar audio procedural (tecla M)' : 'Silenciar audio procedural (tecla M)'}
                title="Audio procedural (tecla M)"
                className={`min-h-[40px] px-2 flex items-center gap-1.5 text-xs font-semibold rounded-md ${
                  audioMuted ? 'text-slate-400' : 'text-cyan-300'
                } ${focusRing}`}
              >
                {audioMuted ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{audioMuted ? 'Silencio' : 'Audio'}</span>
              </button>
              <label htmlFor="audio-volume-slider" className="sr-only">
                Volumen del simulador
              </label>
              <input
                id="audio-volume-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={audioMuted ? 0 : audioVolume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className={`w-16 accent-cyan-400 cursor-pointer hidden sm:block ${focusRing}`}
              />
            </div>

            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              aria-expanded={panelOpen}
              aria-label={panelOpen ? 'Ocultar panel lateral para ampliar mapa (tecla P)' : 'Mostrar panel de apuestas y telemetría (tecla P)'}
              title="Ampliar o contraer mapa (tecla P)"
              className={`hidden lg:inline-flex min-h-[40px] px-3 py-1.5 bg-[#090D16] hover:bg-slate-800 border border-[#243044] rounded-lg text-xs font-semibold text-slate-200 items-center gap-1.5 whitespace-nowrap ${focusRing}`}
            >
              {panelOpen ? (
                <>
                  <PanelRightClose className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                  Ampliar mapa
                </>
              ) : (
                <>
                  <PanelRightOpen className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                  Mostrar panel
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Escenario Principal (Mapa Grande sin Obstrucciones + Panel Plegable) */}
      <main className="flex-1 flex flex-col lg:flex-row gap-3 p-2.5 sm:p-3.5 w-full min-h-0 lg:h-[calc(100vh-106px)] lg:overflow-hidden">
        {/* Escenario Canvas 2D / 3D */}
        <section
          aria-label={
            isArena
              ? `Arena táctica de combate ${viewMode.toUpperCase()}`
              : `Circuito de carreras ${viewMode.toUpperCase()}`
          }
          className="flex-1 min-h-[360px] sm:min-h-[460px] lg:min-h-0 lg:h-full flex flex-col"
        >
          {room ? (
            isArena ? (
              viewMode === '3d' ? (
                <Arena3DCanvas
                  arenaMap={room.arenaMap}
                  weather={room.weather}
                  soldiersRef={soldiersRef}
                  projectilesRef={projectilesRef}
                  arenaEventsRef={arenaEventsRef}
                  zoneRadiusRef={zoneRadiusRef}
                  squadsMeta={room.squadsMeta || SQUAD_ROSTER}
                  focusedSoldierId={focusedSoldierId}
                  onSelectSoldier={handleSelectSoldier}
                  showSensors={showSensorsLocal}
                  phase={room.phase}
                />
              ) : (
                <ArenaCanvas
                  arenaMap={room.arenaMap}
                  weather={room.weather}
                  soldiersRef={soldiersRef}
                  projectilesRef={projectilesRef}
                  arenaEventsRef={arenaEventsRef}
                  zoneRadiusRef={zoneRadiusRef}
                  squadsMeta={room.squadsMeta || SQUAD_ROSTER}
                  focusedSoldierId={focusedSoldierId}
                  onSelectSoldier={handleSelectSoldier}
                  showSensors={showSensorsLocal}
                  generation={generation}
                  phase={room.phase}
                />
              )
            ) : viewMode === '3d' ? (
              <Track3DCanvas
                track={room.track}
                weather={room.weather}
                carsRef={carsRef}
                carsMeta={CAR_ROSTER}
                focusedCarId={focusedCarId}
                onSelectCar={handleSelectCar}
                showSensors={showSensorsLocal}
                phase={room.phase}
              />
            ) : (
              <TrackCanvas
                track={room.track}
                weather={room.weather}
                carsRef={carsRef}
                carsMeta={CAR_ROSTER}
                focusedCarId={focusedCarId}
                onSelectCar={handleSelectCar}
                showSensors={showSensorsLocal}
                showSkids={showSkidsLocal}
                generation={generation}
                phase={room.phase}
              />
            )
          ) : (
            <div className="flex-1 bg-[#0F1420] border border-[#243044] rounded-xl flex items-center justify-center text-sm text-slate-300">
              {wsReady ? 'Cargando escenario...' : 'Conectando al servidor de simulación 60 Hz...'}
            </div>
          )}
        </section>

        {/* Columna Lateral Plegable (Apuestas + Telemetría) */}
        {room && (
          <aside
            aria-label="Apuestas y clasificación"
            className={`w-full lg:w-[380px] shrink-0 flex flex-col gap-3 lg:h-full lg:overflow-y-auto lg:pr-1 transition-opacity duration-200 ${
              panelOpen ? 'flex' : 'flex lg:hidden'
            }`}
          >
            {/* Selector táctil móvil vertical */}
            <div
              role="tablist"
              aria-label="Vista móvil"
              className="grid grid-cols-2 gap-1 p-1 bg-[#0F1420] border border-[#243044] rounded-lg lg:hidden"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'bet'}
                onClick={() => setMobileTab('bet')}
                className={`min-h-[44px] py-2 text-xs font-bold rounded-md transition-colors ${focusRing} ${
                  mobileTab === 'bet' ? 'bg-cyan-400 text-slate-950' : 'text-slate-300'
                }`}
              >
                Apuestas ({myCredits.toLocaleString()} pts)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'leaderboard'}
                onClick={() => setMobileTab('leaderboard')}
                className={`min-h-[44px] py-2 text-xs font-bold rounded-md transition-colors ${focusRing} ${
                  mobileTab === 'leaderboard' ? 'bg-cyan-400 text-slate-950' : 'text-slate-300'
                }`}
              >
                {isArena ? 'Escuadrones (15)' : 'Telemetría (10 coches)'}
              </button>
            </div>

            <div className={`${mobileTab === 'bet' ? 'block' : 'hidden'} lg:block`}>
              <BettingPanel
                room={room}
                myClientId={myClientId}
                myCredits={myCredits}
                selectedCarId={focusedCarId}
                selectedSquadId={selectedSquadId}
                onSelectCar={handleSelectCar}
                onSelectSquad={handleSelectSquad}
                onConfigRoom={(cfg: {
                  gameMode?: GameMode;
                  trackKey?: TrackKey;
                  arenaMapKey?: ArenaMapKey;
                  weather?: WeatherMode;
                  newSeed?: boolean;
                }) => {
                  soundManager.playUiClick();
                  sendWs({ type: 'room:config', ...cfg });
                }}
                onPlaceBet={(carIndex, amount) => {
                  soundManager.playBetConfirm();
                  sendWs({ type: 'bet:place', carIndex, amount });
                }}
                onCancelBet={() => {
                  soundManager.playUiClick();
                  sendWs({ type: 'bet:cancel' });
                }}
                onStartRace={() => {
                  soundManager.unlock();
                  sendWs({ type: 'race:start' });
                }}
                onNextRound={() => {
                  soundManager.playUiClick();
                  sendWs({ type: 'race:next_round' });
                }}
                onSetControls={(ctrl: { simSpeed?: SimSpeed }) => {
                  soundManager.playUiClick();
                  sendWs({ type: 'race:controls', ...ctrl });
                }}
                showSensorsLocal={showSensorsLocal}
                showSkidsLocal={showSkidsLocal}
                onToggleSensorsLocal={() => {
                  soundManager.playUiClick();
                  setShowSensorsLocal((v) => !v);
                }}
                onToggleSkidsLocal={() => {
                  soundManager.playUiClick();
                  setShowSkidsLocal((v) => !v);
                }}
              />
            </div>

            <div className={`${mobileTab === 'leaderboard' ? 'block' : 'hidden'} lg:block space-y-3`}>
              {isArena ? (
                <>
                  <ArenaLeaderboard
                    soldiers={leaderboardSoldiers}
                    squadPools={room.carPools}
                    squadsMeta={room.squadsMeta || SQUAD_ROSTER}
                    focusedSoldierId={focusedSoldierId}
                    myBetSquadIndex={myBet?.carIndex}
                    onSelectSoldier={handleSelectSoldier}
                  />
                  <CombatLog
                    arenaEventsRef={arenaEventsRef}
                    version={combatLogVersion}
                    squadsMeta={room.squadsMeta || SQUAD_ROSTER}
                    phase={room.phase}
                    onSelectSoldier={handleSelectSoldier}
                  />
                </>
              ) : (
                <LiveLeaderboard
                  cars={leaderboardCars}
                  carPools={room.carPools}
                  focusedCarId={focusedCarId}
                  myBetCarIndex={myBet?.carIndex}
                  onSelectCar={handleSelectCar}
                />
              )}
            </div>
          </aside>
        )}
      </main>

      {/* Región accesible aria-live para anuncios de evolución y estado */}
      <div aria-live="polite" className="sr-only">
        {toast || ''}
      </div>

      {/* Toast visual discreto */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 bg-[#0F1420] border border-cyan-400/60 text-white px-4 py-2.5 rounded-lg text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}

      {/* Modales */}
      <AuthModal
        open={authChecked && !isAuthenticated}
        onGoogleLogin={handleGoogleLogin}
        onGuestLogin={handleGuestLogin}
        loading={authLoading}
        error={authError}
      />

      {room && (
        <RoomsModal
          open={roomsOpen}
          onClose={() => setRoomsOpen(false)}
          room={room}
          onJoinRoom={(code) => sendWs({ type: 'room:join', roomCode: code })}
          onCreatePrivateRoom={() => sendWs({ type: 'room:create' })}
        />
      )}

      <HistoryModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        googleUid={firebaseUser?.uid || null}
      />

      <RaceResultModal
        result={finishResult}
        myClientId={myClientId}
        isHostOrGlobal={isHostOrGlobal}
        onNextRound={() => {
          setFinishResult(null);
          sendWs({ type: 'race:next_round' });
        }}
        onDismiss={() => setFinishResult(null)}
      />

      {showModeSelect && isAuthenticated && (
        <ModeSelectScreen onSelectMode={handleSelectMode} />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EvoRaceApp />
    </ErrorBoundary>
  );
}
