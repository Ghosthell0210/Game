/**
 * EvoRace Bet — Motor de Red Neuronal Feedforward & Neuroevolución (Zero-Dependency)
 * Arquitectura: 9 Entradas -> 8 Neuronas Ocultas (tanh) -> 2 Salidas (tanh)
 * Usa Float64Array preasignados para minimizar la presión sobre el GC a 60 Hz.
 */

export const NN_INPUTS = 9;
export const NN_HIDDEN = 8;
export const NN_OUTPUTS = 2;
export const GENOME_SIZE = NN_INPUTS * NN_HIDDEN + NN_HIDDEN + NN_HIDDEN * NN_OUTPUTS + NN_OUTPUTS; // 72 + 8 + 16 + 2 = 98

export class NeuralBrain {
  public readonly weights: Float64Array;
  private readonly hiddenBuffer: Float64Array;
  private readonly outputBuffer: Float64Array;

  constructor(weights?: Float64Array) {
    this.weights = weights ? new Float64Array(weights) : new Float64Array(GENOME_SIZE);
    this.hiddenBuffer = new Float64Array(NN_HIDDEN);
    this.outputBuffer = new Float64Array(NN_OUTPUTS);
    if (!weights) {
      this.randomize();
    }
  }

  public randomize(): void {
    const scaleIH = Math.sqrt(2 / (NN_INPUTS + NN_HIDDEN)) * 1.6;
    const scaleHO = Math.sqrt(2 / (NN_HIDDEN + NN_OUTPUTS)) * 1.6;
    let idx = 0;

    // Pesos Input -> Hidden
    for (let i = 0; i < NN_INPUTS * NN_HIDDEN; i++) {
      this.weights[idx++] = (Math.random() * 2 - 1) * scaleIH;
    }
    // Sesgos Hidden
    for (let h = 0; h < NN_HIDDEN; h++) {
      this.weights[idx++] = (Math.random() * 2 - 1) * 0.4;
    }
    // Pesos Hidden -> Output
    for (let i = 0; i < NN_HIDDEN * NN_OUTPUTS; i++) {
      this.weights[idx++] = (Math.random() * 2 - 1) * scaleHO;
    }
    // Sesgos Output: ligero impulso inicial hacia adelante en aceleración (salida 1)
    this.weights[idx++] = (Math.random() * 2 - 1) * 0.25; // steering bias
    this.weights[idx++] = 0.45 + Math.random() * 0.35; // throttle bias
  }

  /**
   * Forward pass sin asignaciones de memoria.
   * @param inputs Float64Array(9) normalizado en [-1, 1] o [0, 1]
   * @returns [steering (-1..1), throttle (-1..1)]
   */
  public forward(inputs: Float64Array): Float64Array {
    const w = this.weights;
    const hBuf = this.hiddenBuffer;
    const oBuf = this.outputBuffer;

    const biasHOffset = NN_INPUTS * NN_HIDDEN;
    const weightHOOffset = biasHOffset + NN_HIDDEN;
    const biasOOffset = weightHOOffset + NN_HIDDEN * NN_OUTPUTS;

    for (let h = 0; h < NN_HIDDEN; h++) {
      let sum = w[biasHOffset + h];
      const rowOffset = h * NN_INPUTS;
      for (let i = 0; i < NN_INPUTS; i++) {
        sum += inputs[i] * w[rowOffset + i];
      }
      hBuf[h] = Math.tanh(sum);
    }

    for (let o = 0; o < NN_OUTPUTS; o++) {
      let sum = w[biasOOffset + o];
      const rowOffset = weightHOOffset + o * NN_HIDDEN;
      for (let h = 0; h < NN_HIDDEN; h++) {
        sum += hBuf[h] * w[rowOffset + h];
      }
      oBuf[o] = Math.tanh(sum);
    }

    return oBuf;
  }

  public clone(): NeuralBrain {
    return new NeuralBrain(this.weights);
  }
}

function gaussianRandom(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

export interface EvolutionInput {
  brain: NeuralBrain;
  fitness: number;
}

export interface EvolutionResult {
  nextBrains: NeuralBrain[];
  nextMutationRate: number;
  improved: boolean;
  bestFitness: number;
}

/**
 * Elitismo (Top 2 intactos) + Cruce y Mutación Adaptativa para los otros 8.
 * Si el récord de fitness de la pista no mejora respecto a la generación anterior,
 * incrementa automáticamente la tasa y amplitud de mutación para superar curvas difíciles.
 */
export function evolveGeneration(
  population: EvolutionInput[],
  previousBestFitness: number,
  currentMutationRate: number
): EvolutionResult {
  const sorted = [...population].sort((a, b) => b.fitness - a.fitness);
  const bestFitness = sorted[0]?.fitness ?? 0;
  const improved = bestFitness > previousBestFitness + 25;

  // Ajuste adaptativo de la tasa de mutación
  let nextMutationRate = currentMutationRate;
  if (improved) {
    nextMutationRate = Math.max(0.1, currentMutationRate * 0.85);
  } else {
    nextMutationRate = Math.min(0.48, currentMutationRate + 0.055);
  }

  const mutationSigma = improved ? 0.24 : 0.24 + (nextMutationRate - 0.1) * 1.15;
  const nextBrains: NeuralBrain[] = [];

  // 1. Elitismo: los 2 mejores pasan exactamente intactos
  const eliteCount = Math.min(2, sorted.length);
  for (let i = 0; i < eliteCount; i++) {
    nextBrains.push(sorted[i].brain.clone());
  }

  // Pool de padres ponderado (top 5)
  const parentPoolSize = Math.min(5, sorted.length);
  const pickParent = (): NeuralBrain => {
    const r = Math.random();
    // Sesgo cuadrático hacia los mejores fitness
    const idx = Math.min(parentPoolSize - 1, Math.floor(Math.pow(r, 1.8) * parentPoolSize));
    return sorted[idx].brain;
  };

  // 2. Los otros 8 nacen por cruce + mutación adaptativa
  while (nextBrains.length < 10) {
    const p1 = pickParent();
    const p2 = pickParent();
    const childWeights = new Float64Array(GENOME_SIZE);

    for (let g = 0; g < GENOME_SIZE; g++) {
      // Cruce uniforme con mezcla ocasional
      let gene = Math.random() < 0.5 ? p1.weights[g] : p2.weights[g];
      if (Math.random() < 0.15) {
        gene = (p1.weights[g] + p2.weights[g]) * 0.5;
      }

      // Mutación gaussiana adaptativa
      if (Math.random() < nextMutationRate) {
        gene += gaussianRandom() * mutationSigma;
      }

      // Re-exploración ocasional extrema si estamos muy estancados
      if (!improved && Math.random() < nextMutationRate * 0.08) {
        gene = (Math.random() * 2 - 1) * 1.4;
      }

      childWeights[g] = Math.max(-4.0, Math.min(4.0, gene));
    }

    nextBrains.push(new NeuralBrain(childWeights));
  }

  return {
    nextBrains,
    nextMutationRate,
    improved,
    bestFitness: Math.max(previousBestFitness, bestFitness),
  };
}
