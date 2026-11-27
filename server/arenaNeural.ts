import { SoldierRole } from '../shared/types.ts';

/**
 * EvoArena — Red Neuronal Especializada por Rol (Zero-Dependency)
 * Arquitectura: 12 Entradas -> 10 Neuronas Ocultas (tanh) -> 4 Salidas (tanh)
 * Salidas: [avance (-1..1), strafe (-1..1), giroPunteria (-1..1), accionEspecial/fuego (-1..1)]
 */

export const ARENA_NN_INPUTS = 12;
export const ARENA_NN_HIDDEN = 10;
export const ARENA_NN_OUTPUTS = 4;
export const ARENA_GENOME_SIZE =
  ARENA_NN_INPUTS * ARENA_NN_HIDDEN +
  ARENA_NN_HIDDEN +
  ARENA_NN_HIDDEN * ARENA_NN_OUTPUTS +
  ARENA_NN_OUTPUTS; // 120 + 10 + 40 + 4 = 174

export class ArenaBrain {
  public readonly weights: Float64Array;
  public readonly role: SoldierRole;
  private readonly hiddenBuffer: Float64Array;
  private readonly outputBuffer: Float64Array;

  constructor(role: SoldierRole, weights?: Float64Array, isRookie = false) {
    this.role = role;
    this.weights = weights ? new Float64Array(weights) : new Float64Array(ARENA_GENOME_SIZE);
    this.hiddenBuffer = new Float64Array(ARENA_NN_HIDDEN);
    this.outputBuffer = new Float64Array(ARENA_NN_OUTPUTS);
    if (!weights) {
      this.randomize(isRookie);
    }
  }

  public randomize(isRookie = false): void {
    const scaleIH = Math.sqrt(2 / (ARENA_NN_INPUTS + ARENA_NN_HIDDEN)) * (isRookie ? 1.0 : 1.45);
    const scaleHO = Math.sqrt(2 / (ARENA_NN_HIDDEN + ARENA_NN_OUTPUTS)) * (isRookie ? 1.0 : 1.45);
    let idx = 0;

    for (let i = 0; i < ARENA_NN_INPUTS * ARENA_NN_HIDDEN; i++) {
      this.weights[idx++] = (Math.random() * 2 - 1) * scaleIH;
    }
    for (let h = 0; h < ARENA_NN_HIDDEN; h++) {
      this.weights[idx++] = (Math.random() * 2 - 1) * (isRookie ? 0.5 : 0.35);
    }
    for (let i = 0; i < ARENA_NN_HIDDEN * ARENA_NN_OUTPUTS; i++) {
      this.weights[idx++] = (Math.random() * 2 - 1) * scaleHO;
    }

    if (isRookie) {
      this.weights[idx++] = (Math.random() * 2 - 1) * 0.2; // avance sin sesgo
      this.weights[idx++] = (Math.random() * 2 - 1) * 0.2; // strafe
      this.weights[idx++] = (Math.random() * 2 - 1) * 0.2; // giro
      this.weights[idx++] = (Math.random() * 2 - 1) * 0.2; // disparo aleatorio
    } else {
      const forwardBias =
        this.role === 'cqb' ? 0.55 : this.role === 'sniper' ? 0.1 : 0.32;
      this.weights[idx++] = forwardBias + (Math.random() - 0.5) * 0.25; // avance
      this.weights[idx++] = (Math.random() * 2 - 1) * 0.25; // strafe
      this.weights[idx++] = (Math.random() * 2 - 1) * 0.2; // giro de puntería
      this.weights[idx++] = 0.28 + Math.random() * 0.3; // disparo / habilidad
    }
  }

  public forward(inputs: Float64Array): Float64Array {
    const w = this.weights;
    const hBuf = this.hiddenBuffer;
    const oBuf = this.outputBuffer;

    const biasHOffset = ARENA_NN_INPUTS * ARENA_NN_HIDDEN;
    const weightHOOffset = biasHOffset + ARENA_NN_HIDDEN;
    const biasOOffset = weightHOOffset + ARENA_NN_HIDDEN * ARENA_NN_OUTPUTS;

    for (let h = 0; h < ARENA_NN_HIDDEN; h++) {
      let sum = w[biasHOffset + h];
      const rowOffset = h * ARENA_NN_INPUTS;
      for (let i = 0; i < ARENA_NN_INPUTS; i++) {
        sum += inputs[i] * w[rowOffset + i];
      }
      hBuf[h] = Math.tanh(sum);
    }

    for (let o = 0; o < ARENA_NN_OUTPUTS; o++) {
      let sum = w[biasOOffset + o];
      const rowOffset = weightHOOffset + o * ARENA_NN_HIDDEN;
      for (let h = 0; h < ARENA_NN_HIDDEN; h++) {
        sum += hBuf[h] * w[rowOffset + h];
      }
      oBuf[o] = Math.tanh(sum);
    }

    return oBuf;
  }

  public clone(): ArenaBrain {
    return new ArenaBrain(this.role, this.weights);
  }
}

function gaussianRandom(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

export interface ArenaEvolutionSoldier {
  team: number;
  role: SoldierRole;
  brain: ArenaBrain;
  fitness: number;
}

export interface ArenaEvolutionResult {
  nextBrains: ArenaBrain[];
  nextMutationRate: number;
  improved: boolean;
  bestFitness: number;
}

/**
 * Neuroevolución por especialidad de rol:
 * Para cada una de las 15 plazas (3 escuadrones x 5 roles), cruza y muta los mejores
 * cerebros de ese mismo rol manteniendo elitismo para que asalto, sniper, médico y CQB
 * mejoren su táctica entre rondas.
 */
export function evolveArenaSquads(
  soldiers: ArenaEvolutionSoldier[],
  previousBestFitness: number,
  currentMutationRate: number
): ArenaEvolutionResult {
  const bestFitness = Math.max(0, ...soldiers.map((s) => s.fitness));
  const improved = bestFitness > previousBestFitness + 35;

  const nextMutationRate = improved
    ? Math.max(0.1, currentMutationRate * 0.88)
    : Math.min(0.42, currentMutationRate + 0.045);

  const mutationSigma = improved ? 0.22 : 0.22 + (nextMutationRate - 0.1) * 1.05;

  // Agrupar por rol ordenados por fitness
  const byRole = new Map<SoldierRole, ArenaEvolutionSoldier[]>();
  for (const s of soldiers) {
    const arr = byRole.get(s.role) || [];
    arr.push(s);
    byRole.set(s.role, arr);
  }
  for (const arr of byRole.values()) {
    arr.sort((a, b) => b.fitness - a.fitness);
  }

  const roleEliteUsed = new Map<SoldierRole, number>();
  const nextBrains: ArenaBrain[] = [];

  for (let i = 0; i < soldiers.length; i++) {
    const slot = soldiers[i];
    const pool = byRole.get(slot.role) || [slot];
    const used = roleEliteUsed.get(slot.role) || 0;

    // El mejor de cada rol pasa intacto a su equipo en la siguiente generación
    if (used === 0 && pool.length > 0) {
      roleEliteUsed.set(slot.role, 1);
      nextBrains.push(pool[0].brain.clone());
      continue;
    }

    const p1 = pool[Math.min(pool.length - 1, Math.floor(Math.pow(Math.random(), 1.7) * pool.length))].brain;
    const p2 = pool[Math.min(pool.length - 1, Math.floor(Math.pow(Math.random(), 1.7) * pool.length))].brain;
    const childWeights = new Float64Array(ARENA_GENOME_SIZE);

    for (let g = 0; g < ARENA_GENOME_SIZE; g++) {
      let gene = Math.random() < 0.5 ? p1.weights[g] : p2.weights[g];
      if (Math.random() < 0.16) {
        gene = (p1.weights[g] + p2.weights[g]) * 0.5;
      }
      if (Math.random() < nextMutationRate) {
        gene += gaussianRandom() * mutationSigma;
      }
      childWeights[g] = Math.max(-4.0, Math.min(4.0, gene));
    }

    nextBrains.push(new ArenaBrain(slot.role, childWeights));
  }

  return {
    nextBrains,
    nextMutationRate,
    improved,
    bestFitness: Math.max(previousBestFitness, bestFitness),
  };
}
