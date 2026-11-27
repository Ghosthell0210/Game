import React from 'react';
import { AlertTriangle, CheckCircle2, Flag, Gauge } from 'lucide-react';
import { CAR_ROSTER, CarSnapshot } from '../../shared/types.ts';

interface LiveLeaderboardProps {
  cars: CarSnapshot[];
  carPools: number[];
  focusedCarId: number;
  myBetCarIndex?: number;
  onSelectCar: (id: number) => void;
}

export const LiveLeaderboard: React.FC<LiveLeaderboardProps> = ({
  cars,
  carPools,
  focusedCarId,
  myBetCarIndex,
  onSelectCar,
}) => {
  const sorted = [...cars].sort((a, b) => {
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return b.fitness - a.fitness;
  });

  return (
    <section
      aria-label="Telemetría de los 10 coches en vivo"
      className="bg-[#0F1420] border border-[#243044] rounded-xl p-4 flex flex-col gap-3"
    >
      <div className="flex items-center justify-between border-b border-[#243044] pb-2.5">
        <h3 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
          <Gauge className="w-4 h-4 text-cyan-400" aria-hidden="true" />
          Telemetría en vivo
        </h3>
        <span className="text-xs font-mono text-slate-300">25 checkpoints</span>
      </div>

      <div className="space-y-2">
        {sorted.map((c, rank) => {
          const meta = CAR_ROSTER[c.id];
          const progressPct = Math.min(100, Math.round((c.cp / 25) * 100));
          const isFocused = c.id === focusedCarId;
          const isBet = c.id === myBetCarIndex;
          const pool = carPools[c.id] || 0;

          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={isFocused}
              aria-label={`Enfocar coche ${meta.name}, posición ${rank + 1}, ${
                c.finished
                  ? 'Finalizó'
                  : c.alive
                  ? `${Math.round(c.speed * 0.65)} kilómetros por hora`
                  : c.dnq
                  ? 'Descalificado'
                  : 'Choque'
              }, checkpoint ${Math.min(25, c.cp)} de 25`}
              onClick={() => onSelectCar(c.id)}
              className={`min-h-[48px] w-full text-left px-3 py-2 rounded-lg border transition-colors flex flex-col gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                isFocused
                  ? 'bg-slate-800/90 border-cyan-400'
                  : 'bg-[#090D16] border-[#243044] hover:border-slate-500'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono tabular-nums font-bold text-slate-300 w-4">
                    {rank + 1}
                  </span>
                  <span
                    className="w-3 h-3 rounded-sm shrink-0"
                    style={{ backgroundColor: meta.color }}
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-white truncate">{meta.name}</span>
                  {isBet && (
                    <span className="text-[11px] font-semibold text-amber-300 shrink-0">
                      · Apuesta
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                  {pool > 0 && (
                    <span className="text-[11px] font-semibold text-amber-300">{pool} pts</span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 justify-end min-w-[68px] text-right font-semibold ${
                      c.finished
                        ? 'text-emerald-300'
                        : c.alive
                        ? 'text-slate-100'
                        : c.dnq
                        ? 'text-amber-300'
                        : 'text-rose-300'
                    }`}
                  >
                    {c.finished ? (
                      <>
                        <Flag className="w-3 h-3" aria-hidden="true" />
                        META
                      </>
                    ) : c.alive ? (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                        {Math.round(c.speed * 0.65)} km/h
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                        {c.dnq ? 'DNQ' : 'OUT'}
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex-1 h-2 bg-slate-900 rounded-full overflow-hidden">
                  <div
                    className="h-full transition-all duration-150"
                    style={{
                      width: `${progressPct}%`,
                      backgroundColor: c.finished
                        ? '#34D399'
                        : c.alive
                        ? meta.color
                        : '#64748B',
                    }}
                  />
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-300 w-16 text-right">
                  CP {Math.min(25, c.cp)}/25
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
