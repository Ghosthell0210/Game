import React from 'react';
import { Crosshair, Flag, Zap, Award, Shield } from 'lucide-react';
import { ArenaSubMode, GameMode } from '../../shared/types.ts';

interface ModeSelectScreenProps {
  onSelectMode: (gameMode: GameMode, arenaSubMode: ArenaSubMode) => void;
}

export const ModeSelectScreen: React.FC<ModeSelectScreenProps> = ({ onSelectMode }) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080D]/95 backdrop-blur-md p-4 overflow-y-auto">
      <div className="max-w-4xl w-full bg-[#0F1420] border border-[#243044] rounded-2xl p-6 sm:p-8 shadow-2xl flex flex-col gap-6">
        <div className="text-center space-y-2">
          <h1 className="font-display font-bold text-2xl sm:text-3xl text-white tracking-tight">
            EvoRace Bet · Selecciona el Modo de Juego
          </h1>
          <p className="text-sm text-slate-400">
            Elige entre carreras autónomas de coches GT o combates tácticos con redes neuronales y destrucción física.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Modo Carreras */}
          <button
            type="button"
            onClick={() => onSelectMode('race', 'rookie')}
            className="group bg-[#090D16] hover:bg-[#131B2E] border border-[#243044] hover:border-cyan-400 rounded-xl p-6 text-left flex flex-col justify-between transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 shadow-lg"
          >
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-400/30 flex items-center justify-center text-cyan-400 group-hover:scale-105 transition-transform">
                <Flag className="w-6 h-6" />
              </div>
              <h2 className="font-display font-bold text-lg text-white">Carreras GT (10 Coches)</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Simulación física de 10 bólidos autónomos con neuroevolución, clima seco/mojado, sensores láser y apuestas con bote acumulado.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-[#243044] flex items-center justify-between text-xs font-semibold text-cyan-400">
              <span>Modo Clásico</span>
              <span>Iniciar &rarr;</span>
            </div>
          </button>

          {/* Soldados Novatos */}
          <button
            type="button"
            onClick={() => onSelectMode('arena', 'rookie')}
            className="group bg-[#090D16] hover:bg-[#131B2E] border border-[#243044] hover:border-emerald-400 rounded-xl p-6 text-left flex flex-col justify-between transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 shadow-lg"
          >
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-400/30 flex items-center justify-center text-emerald-400 group-hover:scale-105 transition-transform">
                <Shield className="w-6 h-6" />
              </div>
              <h2 className="font-display font-bold text-lg text-white">Combate Novatos (3×5)</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                3 escuadrones de soldados (Asaltos, Snipers, Médicos, CQB) con cerebros virgenes que aprenden desde cero combate cuerpo a cuerpo y cobertura.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-[#243044] flex items-center justify-between text-xs font-semibold text-emerald-400">
              <span>Evolución Natural</span>
              <span>Iniciar &rarr;</span>
            </div>
          </button>

          {/* Soldados Entrenamiento Turbo x50/x100 */}
          <button
            type="button"
            onClick={() => onSelectMode('arena', 'training')}
            className="group bg-[#090D16] hover:bg-[#131B2E] border border-[#243044] hover:border-amber-400 rounded-xl p-6 text-left flex flex-col justify-between transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 shadow-lg relative overflow-hidden"
          >
            <div className="absolute top-0 right-0 bg-amber-400 text-slate-950 font-bold text-[10px] px-3 py-1 rounded-bl-lg tracking-wider uppercase">
              Turbo x100
            </div>
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-400/30 flex items-center justify-center text-amber-400 group-hover:scale-105 transition-transform">
                <Zap className="w-6 h-6" />
              </div>
              <h2 className="font-display font-bold text-lg text-white">Entrenamiento Turbo</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Modo acelerado x50 y x100 con auto-evolución continua sin pausas entre rondas. Entrena tácticas avanzadas y destrucción de ambiente a velocidad extrema.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-[#243044] flex items-center justify-between text-xs font-semibold text-amber-400">
              <span>IA Avanzada</span>
              <span>Iniciar Turbo &rarr;</span>
            </div>
          </button>
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-slate-400 pt-2 border-t border-[#243044]">
          <Award className="w-4 h-4 text-cyan-400" />
          <span>Compatible con visualización 2D y modelado 3D interactivo en tiempo real</span>
        </div>
      </div>
    </div>
  );
};
