import React, { useState } from 'react';
import {
  CloudRain,
  Crosshair,
  Eye,
  Flame,
  Flag,
  Play,
  RefreshCw,
  RotateCcw,
  Sun,
  Zap,
} from 'lucide-react';
import {
  ArenaMapKey,
  ArenaSubMode,
  CAR_ROSTER,
  GameMode,
  RoomSnapshot,
  SimSpeed,
  SQUAD_ROSTER,
  SquadMeta,
  TrackKey,
  WeatherMode,
} from '../../shared/types.ts';

interface BettingPanelProps {
  room: RoomSnapshot;
  myClientId: string;
  myCredits: number;
  selectedCarId: number;
  selectedSquadId: number;
  onSelectCar: (id: number) => void;
  onSelectSquad: (team: number) => void;
  onConfigRoom: (cfg: {
    gameMode?: GameMode;
    arenaSubMode?: ArenaSubMode;
    trackKey?: TrackKey;
    arenaMapKey?: ArenaMapKey;
    weather?: WeatherMode;
    newSeed?: boolean;
  }) => void;
  onPlaceBet: (carIndex: number, amount: number) => void;
  onCancelBet: () => void;
  onStartRace: () => void;
  onNextRound: () => void;
  onSetControls: (ctrl: {
    simSpeed?: SimSpeed;
    showSensorsRoom?: boolean;
    showSkidsRoom?: boolean;
  }) => void;
  showSensorsLocal: boolean;
  showSkidsLocal: boolean;
  onToggleSensorsLocal: () => void;
  onToggleSkidsLocal: () => void;
}

const TRACK_OPTIONS: { key: TrackKey; label: string }[] = [
  { key: 'oval', label: 'Óvalo Técnico' },
  { key: 's_curves', label: 'Curvas en S' },
  { key: 'urban', label: 'Circuito Urbano' },
  { key: 'procedural', label: 'Procedural' },
];

const ARENA_OPTIONS: { key: ArenaMapKey; label: string }[] = [
  { key: 'bunker', label: 'Búnker Central' },
  { key: 'ruins', label: 'Ruinas Cruzadas' },
  { key: 'compound', label: 'Complejo Urbano' },
  { key: 'arena_proc', label: 'Arena Procedural' },
];

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F1420]';

const SquadShapeBadge: React.FC<{ shape: SquadMeta['shape']; color: string }> = ({
  shape,
  color,
}) => {
  if (shape === 'diamond') {
    return (
      <span
        className="w-2.5 h-2.5 rotate-45 inline-block shrink-0"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
    );
  }
  if (shape === 'triangle') {
    return (
      <span
        className="inline-block w-0 h-0 shrink-0"
        style={{
          borderLeft: '5px solid transparent',
          borderRight: '5px solid transparent',
          borderBottom: `10px solid ${color}`,
        }}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      className="w-3 h-3 rounded-full inline-block shrink-0"
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
};

export const BettingPanel: React.FC<BettingPanelProps> = ({
  room,
  myClientId,
  myCredits,
  selectedCarId,
  selectedSquadId,
  onSelectCar,
  onSelectSquad,
  onConfigRoom,
  onPlaceBet,
  onCancelBet,
  onStartRace,
  onNextRound,
  onSetControls,
  showSensorsLocal,
  showSkidsLocal,
  onToggleSensorsLocal,
  onToggleSkidsLocal,
}) => {
  const [amountInput, setAmountInput] = useState<string>('100');

  const isArena = room.gameMode === 'arena';
  const isHostOrGlobal = room.isGlobal || room.hostClientId === myClientId;
  const myBet = room.bets.find((b) => b.clientId === myClientId);
  const currentPool = room.carPools.reduce((acc, v) => acc + v, 0);
  const totalPotWithJackpot = currentPool + room.rolloverPot;

  const activeTargetId = isArena ? selectedSquadId : selectedCarId;
  const selectedPool = room.carPools[activeTargetId] || 0;
  const selectedMeta = isArena ? SQUAD_ROSTER[selectedSquadId] : CAR_ROSTER[selectedCarId];

  const numericAmount = Math.max(0, Math.floor(Number(amountInput) || 0));
  const projectedPool =
    totalPotWithJackpot + (myBet ? Math.max(0, numericAmount - myBet.amount) : numericAmount);
  const projectedStake =
    selectedPool +
    (myBet && myBet.carIndex === activeTargetId
      ? numericAmount - myBet.amount
      : numericAmount);
  const estimatedMultiplier =
    projectedStake > 0 ? (projectedPool / projectedStake).toFixed(2) : '—';

  const applyPreset = (val: number) => {
    setAmountInput(String(Math.max(10, val)));
  };

  const activeGeneration = isArena ? room.arenaGeneration : room.generation;

  return (
    <section
      aria-label="Panel de configuración y apuestas"
      className="bg-[#0F1420] border border-[#243044] rounded-xl p-4 flex flex-col gap-4"
    >
      {/* Encabezado de Pozo y Bote Acumulado */}
      <div className="flex items-center justify-between border-b border-[#243044] pb-3">
        <div>
          <span className="text-xs font-medium text-slate-300 block">
            {isArena ? 'Pozo de combate' : 'Pozo total de carrera'}
          </span>
          <span className="text-xl font-mono font-bold tabular-nums text-amber-400">
            {totalPotWithJackpot.toLocaleString()} pts
          </span>
        </div>
        {room.rolloverPot > 0 && (
          <div className="text-right">
            <span className="text-xs text-amber-300 flex items-center justify-end gap-1 font-medium">
              <Flame className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              Bote acumulado
            </span>
            <span className="text-sm font-mono font-semibold tabular-nums text-amber-300">
              +{room.rolloverPot.toLocaleString()} pts
            </span>
          </div>
        )}
      </div>

      {/* Selector de Modo + Configuración de Escenario (Pre-partida) */}
      {room.phase === 'LOBBY' && (
        <div className="space-y-3 border-b border-[#243044] pb-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">Modo de simulación</span>
            {!isHostOrGlobal && (
              <span className="text-xs text-slate-400">Controlado por el anfitrión</span>
            )}
          </div>

          <div
            className="grid grid-cols-2 gap-1.5 p-1 bg-[#090D16] border border-[#243044] rounded-lg"
            role="group"
            aria-label="Elegir modo de juego"
          >
            <button
              type="button"
              disabled={!isHostOrGlobal}
              aria-pressed={!isArena}
              onClick={() => onConfigRoom({ gameMode: 'race' })}
              className={`min-h-[44px] flex items-center justify-center gap-1.5 px-2 rounded-md text-xs font-semibold transition-colors ${focusRing} ${
                !isArena
                  ? 'bg-cyan-400 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              } disabled:opacity-60`}
            >
              <Flag className="w-3.5 h-3.5" aria-hidden="true" />
              Carreras (10)
            </button>
            <button
              type="button"
              disabled={!isHostOrGlobal}
              aria-pressed={isArena}
              onClick={() => onConfigRoom({ gameMode: 'arena' })}
              className={`min-h-[44px] flex items-center justify-center gap-1.5 px-2 rounded-md text-xs font-semibold transition-colors ${focusRing} ${
                isArena
                  ? 'bg-cyan-400 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              } disabled:opacity-60`}
            >
              <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
              Arena (3×5)
            </button>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <span className="text-xs font-semibold text-slate-200">
              {isArena ? 'Arena y visibilidad' : 'Circuito y clima'}
            </span>
          </div>

          {!isArena ? (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Seleccionar circuito">
              {TRACK_OPTIONS.map((t) => {
                const active = room.trackKey === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    disabled={!isHostOrGlobal}
                    aria-pressed={active}
                    onClick={() => onConfigRoom({ trackKey: t.key })}
                    className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap truncate border ${focusRing} ${
                      active
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                        : 'bg-[#090D16] border-[#243044] text-slate-200 hover:border-slate-500'
                    } disabled:opacity-60`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Seleccionar arena táctica">
              {ARENA_OPTIONS.map((m) => {
                const active = room.arenaMapKey === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    disabled={!isHostOrGlobal}
                    aria-pressed={active}
                    onClick={() => onConfigRoom({ arenaMapKey: m.key })}
                    className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap truncate border ${focusRing} ${
                      active
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                        : 'bg-[#090D16] border-[#243044] text-slate-200 hover:border-slate-500'
                    } disabled:opacity-60`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-2">
            <div
              className="flex-1 grid grid-cols-2 gap-1 p-1 bg-[#090D16] border border-[#243044] rounded-lg"
              role="group"
              aria-label="Seleccionar clima"
            >
              <button
                type="button"
                disabled={!isHostOrGlobal}
                aria-pressed={room.weather === 'dry'}
                onClick={() => onConfigRoom({ weather: 'dry' })}
                className={`min-h-[40px] flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${focusRing} ${
                  room.weather === 'dry'
                    ? 'bg-amber-500/25 text-amber-200'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Sun className="w-4 h-4" aria-hidden="true" />
                {isArena ? 'Despejado' : 'Seco'}
              </button>
              <button
                type="button"
                disabled={!isHostOrGlobal}
                aria-pressed={room.weather === 'wet'}
                onClick={() => onConfigRoom({ weather: 'wet' })}
                className={`min-h-[40px] flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${focusRing} ${
                  room.weather === 'wet'
                    ? 'bg-cyan-500/25 text-cyan-200'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <CloudRain className="w-4 h-4" aria-hidden="true" />
                {isArena ? 'Tormenta' : 'Mojado'}
              </button>
            </div>

            {((!isArena && room.trackKey === 'procedural') ||
              (isArena && room.arenaMapKey === 'arena_proc')) &&
              isHostOrGlobal && (
                <button
                  type="button"
                  onClick={() => onConfigRoom({ newSeed: true })}
                  aria-label={isArena ? 'Generar nueva arena procedural' : 'Generar nuevo trazado procedural'}
                  className={`min-h-[44px] px-3 py-2 bg-[#090D16] border border-[#243044] hover:border-cyan-400 rounded-lg text-xs font-semibold text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 ${focusRing}`}
                >
                  <RefreshCw className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                  {isArena ? 'Nueva arena' : 'Nueva pista'}
                </button>
              )}
          </div>
        </div>
      )}

      {/* Boleta de Apuesta */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {isArena ? (
              <SquadShapeBadge
                shape={SQUAD_ROSTER[selectedSquadId]?.shape || 'diamond'}
                color={selectedMeta?.color || '#06B6D4'}
              />
            ) : (
              <span
                className="w-3 h-3 rounded-sm shrink-0"
                style={{ backgroundColor: selectedMeta?.color || '#06B6D4' }}
                aria-hidden="true"
              />
            )}
            <span className="text-sm font-display font-bold text-white">
              {selectedMeta?.name}
            </span>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-300">
            Cuota est. {estimatedMultiplier}x
          </span>
        </div>

        {/* Selector de coche (10) o escuadrón (3) */}
        {!isArena ? (
          <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Elegir coche para apostar">
            {CAR_ROSTER.map((c) => {
              const selected = selectedCarId === c.index;
              const hasMyBet = myBet?.carIndex === c.index;
              return (
                <button
                  key={c.index}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`Seleccionar ${c.name}${hasMyBet ? ' (tu apuesta actual)' : ''}`}
                  onClick={() => onSelectCar(c.index)}
                  className={`min-h-[44px] py-1.5 px-1 rounded-lg text-xs font-mono font-bold transition-colors border ${focusRing} ${
                    selected
                      ? 'bg-slate-800 border-cyan-400 text-white'
                      : 'bg-[#090D16] border-[#243044] text-slate-300 hover:text-white hover:border-slate-500'
                  }`}
                >
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: c.color }}
                      aria-hidden="true"
                    />
                    {c.index + 1}
                  </span>
                  {hasMyBet && (
                    <span className="block text-[10px] text-amber-300 leading-none mt-0.5">
                      Tuyo
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-1.5" role="group" aria-label="Elegir escuadrón para apostar">
            {SQUAD_ROSTER.map((sq) => {
              const selected = selectedSquadId === sq.index;
              const hasMyBet = myBet?.carIndex === sq.index;
              const sqPool = room.carPools[sq.index] || 0;
              return (
                <button
                  key={sq.index}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`Apostar por ${sq.name}${hasMyBet ? ' (tu apuesta actual)' : ''}`}
                  onClick={() => onSelectSquad(sq.index)}
                  className={`min-h-[48px] w-full px-3 py-2 rounded-lg text-left transition-colors border flex items-center justify-between gap-2 ${focusRing} ${
                    selected
                      ? 'bg-slate-800 border-cyan-400 text-white'
                      : 'bg-[#090D16] border-[#243044] text-slate-200 hover:border-slate-500'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-display font-bold text-white">
                      <SquadShapeBadge shape={sq.shape} color={sq.color} />
                      <span>{sq.name}</span>
                      {hasMyBet && (
                        <span className="text-[11px] font-sans font-semibold text-amber-300">
                          · Tuyo
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      2 Asalto · 1 Francotirador · 1 Médico · 1 CQB
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-xs shrink-0">
                    <span className={sqPool > 0 ? 'text-amber-300 font-semibold' : 'text-slate-400'}>
                      {sqPool.toLocaleString()} pts
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {room.phase === 'LOBBY' ? (
          <>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <label htmlFor="wager-amount" className="sr-only">
                  Cantidad a apostar en puntos
                </label>
                <input
                  id="wager-amount"
                  type="number"
                  min={10}
                  max={Math.max(10, myCredits + (myBet?.amount || 0))}
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className={`min-h-[44px] w-full bg-[#090D16] border border-[#2E3C54] focus:border-cyan-400 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-white outline-none ${focusRing}`}
                  placeholder="Cantidad"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-mono">
                  pts
                </span>
              </div>
              <button
                type="button"
                onClick={() => onPlaceBet(activeTargetId, numericAmount)}
                disabled={numericAmount < 10}
                className={`min-h-[44px] px-4 py-2 bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-bold text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 ${focusRing}`}
              >
                {myBet ? 'Actualizar' : 'Apostar'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              <div className="flex items-center gap-1.5">
                {[50, 100, 250].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => applyPreset(val)}
                    className={`min-h-[40px] px-2.5 py-1 bg-[#090D16] hover:bg-slate-800 border border-[#243044] rounded-lg text-xs font-mono font-semibold tabular-nums text-slate-200 ${focusRing}`}
                  >
                    {val}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => applyPreset(Math.floor((myCredits + (myBet?.amount || 0)) * 0.5))}
                  className={`min-h-[40px] px-2.5 py-1 bg-[#090D16] hover:bg-slate-800 border border-[#243044] rounded-lg text-xs font-mono font-semibold text-slate-200 ${focusRing}`}
                >
                  50%
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset(myCredits + (myBet?.amount || 0))}
                  className={`min-h-[40px] px-2.5 py-1 bg-[#090D16] hover:bg-slate-800 border border-[#243044] rounded-lg text-xs font-mono font-semibold text-amber-300 ${focusRing}`}
                >
                  MAX
                </button>
              </div>
              {myBet && (
                <button
                  type="button"
                  onClick={onCancelBet}
                  className={`min-h-[40px] px-2 text-xs font-semibold text-rose-300 hover:text-rose-200 whitespace-nowrap rounded ${focusRing}`}
                >
                  Retirar
                </button>
              )}
            </div>

            {myBet && (
              <div className="bg-[#090D16] border border-amber-400/40 rounded-lg px-3 py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-200">
                  Apuesta activa:{' '}
                  <strong className="text-white">
                    {isArena
                      ? SQUAD_ROSTER[myBet.carIndex]?.name
                      : CAR_ROSTER[myBet.carIndex]?.name}
                  </strong>
                </span>
                <span className="font-mono font-bold tabular-nums text-amber-300">
                  {myBet.amount.toLocaleString()} pts
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={onStartRace}
              disabled={!isHostOrGlobal}
              className={`min-h-[48px] w-full py-2.5 px-4 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-slate-950 font-display font-bold text-sm rounded-lg flex items-center justify-center gap-2 transition-colors ${focusRing}`}
            >
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              {isHostOrGlobal
                ? isArena
                  ? 'Iniciar Combate'
                  : 'Iniciar Carrera'
                : 'Esperando al anfitrión'}
            </button>
          </>
        ) : (
          <div className="space-y-3">
            {myBet ? (
              <div className="bg-[#090D16] border border-[#243044] rounded-lg px-3 py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-200">
                  Apuesta cerrada:{' '}
                  <strong className="text-white">
                    {isArena
                      ? SQUAD_ROSTER[myBet.carIndex]?.name
                      : CAR_ROSTER[myBet.carIndex]?.name}
                  </strong>
                </span>
                <span className="font-mono font-bold tabular-nums text-amber-300">
                  {myBet.amount.toLocaleString()} pts
                </span>
              </div>
            ) : (
              <div className="text-xs text-slate-300 bg-[#090D16] border border-[#243044] rounded-lg px-3 py-2.5">
                {isArena
                  ? 'Apuestas bloqueadas durante el combate en curso.'
                  : 'Apuestas bloqueadas durante la carrera en curso.'}
              </div>
            )}

            {room.phase === 'FINISHED' && isHostOrGlobal && (
              <button
                type="button"
                onClick={onNextRound}
                className={`min-h-[48px] w-full py-2.5 px-4 bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-display font-bold text-sm rounded-lg flex items-center justify-center gap-2 transition-colors ${focusRing}`}
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                Siguiente Ronda (Gen {activeGeneration + 1})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Controles de Simulación y Telemetría */}
      <div className="border-t border-[#243044] pt-3 space-y-2.5">
        {isArena && (
          <div className="space-y-1.5 pb-2 border-b border-[#243044]">
            <span className="text-xs font-semibold text-slate-200">Submodo de Soldados</span>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#090D16] border border-[#243044] rounded-lg">
              <button
                type="button"
                disabled={!isHostOrGlobal}
                onClick={() => onConfigRoom({ arenaSubMode: 'rookie' })}
                className={`min-h-[36px] px-2 rounded text-xs font-semibold transition-colors ${focusRing} ${
                  room.arenaSubMode === 'rookie'
                    ? 'bg-emerald-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                } disabled:opacity-50`}
              >
                Novatos (0)
              </button>
              <button
                type="button"
                disabled={!isHostOrGlobal}
                onClick={() => onConfigRoom({ arenaSubMode: 'training' })}
                className={`min-h-[36px] px-2 rounded text-xs font-semibold transition-colors ${focusRing} ${
                  room.arenaSubMode === 'training'
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                } disabled:opacity-50`}
              >
                Entrenamiento Turbo
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
            Velocidad sim.
          </span>
          <div
            className="flex items-center gap-1 bg-[#090D16] p-1 rounded-lg border border-[#243044] overflow-x-auto max-w-[220px]"
            role="group"
            aria-label="Velocidad de simulación"
          >
            {([1, 2, 4, 25, 50, 100] as SimSpeed[]).map((sp) => (
              <button
                key={sp}
                type="button"
                disabled={!isHostOrGlobal}
                aria-pressed={room.simSpeed === sp}
                onClick={() => onSetControls({ simSpeed: sp })}
                className={`min-h-[36px] min-w-[34px] px-1.5 py-1 rounded text-[11px] font-mono font-bold transition-colors ${focusRing} ${
                  room.simSpeed === sp
                    ? 'bg-cyan-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                } disabled:opacity-50`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>

        <div className={`grid gap-2 ${isArena ? 'grid-cols-1' : 'grid-cols-2'}`}>
          <button
            type="button"
            aria-pressed={showSensorsLocal}
            onClick={onToggleSensorsLocal}
            className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${focusRing} ${
              showSensorsLocal
                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                : 'bg-[#090D16] border-[#243044] text-slate-300'
            }`}
          >
            <Eye className="w-4 h-4" aria-hidden="true" />
            {isArena ? 'Sensores tácticos' : 'Sensores'}
          </button>
          {!isArena && (
            <button
              type="button"
              aria-pressed={showSkidsLocal}
              onClick={onToggleSkidsLocal}
              className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${focusRing} ${
                showSkidsLocal
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'bg-[#090D16] border-[#243044] text-slate-300'
              }`}
            >
              Derrapes
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
