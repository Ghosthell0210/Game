import {
  ArenaEventSnapshot,
  CarSnapshot,
  RoomPhase,
  SoldierRole,
  SoldierSnapshot,
  WeatherMode,
} from '../../shared/types.ts';

/**
 * EvoRace Bet — Gestor de Audio Procedural Integral (Web Audio API)
 * Sintetiza sin archivos externos:
 * - Compresor maestro anti-saturación para ráfagas en 2x/4x.
 * - Ambiente climático dinámico (lluvia/tormenta o brisa de arena/circuito).
 * - Carreras: Motor dual, chirrido/spray de neumáticos e impactos.
 * - Arena Táctica: Armas por rol con mezcla espacial, impactos en blindaje,
 *   lanzamiento y detonación de granadas, cuerpo a cuerpo, curación, bajas y alerta de zona.
 * - Interfaz y flujo: Clics táctiles, confirmación de apuestas, inicio de ronda y victoria.
 */

export class SoundManager {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;

  // Motor (Carreras)
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Derrape (Carreras)
  private skidSource: AudioBufferSourceNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
  private skidGain: GainNode | null = null;

  // Ambiente climático continuo (Tormenta / Aire de pista/arena)
  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private volume = 0.65;
  private initialized = false;
  private prevCarState = new Map<number, { speed: number; velAngle: number; alive: boolean }>();
  private prevSoldierFiring = new Map<number, boolean>();
  private lastProcessedEventSeq = 0;

  private lastImpactAt = 0;
  private lastShotAt = 0;
  private lastHitAt = 0;
  private lastExplosionAt = 0;
  private lastGrenadeThrowAt = 0;
  private lastHealAt = 0;
  private lastMeleeAt = 0;
  private lastKillAt = 0;
  private lastZonePulseAt = 0;

  public isInitialized(): boolean {
    return this.initialized;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.setupGraph(this.ctx);
      this.initialized = true;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.applyMasterGain();
    return true;
  }

  private setupGraph(ctx: AudioContext): void {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.14;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    comp.connect(master);
    master.connect(ctx.destination);

    this.compressor = comp;
    this.masterGain = master;

    // 1. Sintetizador de Motor
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 52;

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 104;

    const eFilter = ctx.createBiquadFilter();
    eFilter.type = 'lowpass';
    eFilter.frequency.value = 260;
    eFilter.Q.value = 3.2;

    const eGain = ctx.createGain();
    eGain.gain.value = 0;

    osc1.connect(eFilter);
    osc2.connect(eFilter);
    eFilter.connect(eGain);
    eGain.connect(comp);

    osc1.start();
    osc2.start();

    this.engineOsc1 = osc1;
    this.engineOsc2 = osc2;
    this.engineFilter = eFilter;
    this.engineGain = eGain;

    // 2. Buffer de ruido blanco/rosa
    const bufferLen = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, bufferLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferLen; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.06 * white) / 1.06;
      data[i] = white * 0.55 + lastOut * 1.3;
    }
    this.noiseBuffer = buf;

    // 3. Derrape
    const skidSrc = ctx.createBufferSource();
    skidSrc.buffer = buf;
    skidSrc.loop = true;

    const sFilter = ctx.createBiquadFilter();
    sFilter.type = 'bandpass';
    sFilter.frequency.value = 1350;
    sFilter.Q.value = 5.0;

    const sGain = ctx.createGain();
    sGain.gain.value = 0;

    skidSrc.connect(sFilter);
    sFilter.connect(sGain);
    sGain.connect(comp);
    skidSrc.start();

    this.skidSource = skidSrc;
    this.skidFilter = sFilter;
    this.skidGain = sGain;

    // 4. Ambiente continuo (viento / lluvia en tormenta)
    const ambSrc = ctx.createBufferSource();
    ambSrc.buffer = buf;
    ambSrc.loop = true;

    const ambFilter = ctx.createBiquadFilter();
    ambFilter.type = 'bandpass';
    ambFilter.frequency.value = 480;
    ambFilter.Q.value = 0.7;

    const ambGain = ctx.createGain();
    ambGain.gain.value = 0;

    ambSrc.connect(ambFilter);
    ambFilter.connect(ambGain);
    ambGain.connect(comp);
    ambSrc.start();

    this.ambientSource = ambSrc;
    this.ambientFilter = ambFilter;
    this.ambientGain = ambGain;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted) {
      this.unlock();
    }
    this.applyMasterGain();
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.volume > 0 && !this.muted) {
      this.unlock();
    }
    this.applyMasterGain();
  }

  public resetArenaTracking(): void {
    this.prevSoldierFiring.clear();
    this.lastProcessedEventSeq = 0;
  }

  private updateAmbientBed(phase: RoomPhase, weather: WeatherMode): void {
    if (!this.ctx || !this.ambientGain || !this.ambientFilter) return;
    const now = this.ctx.currentTime;
    if (this.muted || phase !== 'RACING') {
      this.ambientGain.gain.setTargetAtTime(0, now, 0.18);
      return;
    }

    if (weather === 'wet') {
      this.ambientFilter.frequency.setTargetAtTime(920, now, 0.25);
      this.ambientFilter.Q.setTargetAtTime(0.65, now, 0.25);
      this.ambientGain.gain.setTargetAtTime(0.055, now, 0.25);
    } else {
      this.ambientFilter.frequency.setTargetAtTime(260, now, 0.25);
      this.ambientFilter.Q.setTargetAtTime(0.9, now, 0.25);
      this.ambientGain.gain.setTargetAtTime(0.018, now, 0.25);
    }
  }

  public updateFromSnapshots(
    cars: CarSnapshot[],
    focusedCarId: number,
    phase: RoomPhase,
    weather: WeatherMode
  ): void {
    if (
      !this.ctx ||
      !this.engineOsc1 ||
      !this.engineOsc2 ||
      !this.engineFilter ||
      !this.engineGain ||
      !this.skidFilter ||
      !this.skidGain
    ) {
      return;
    }
    if (this.ctx.state !== 'running') return;

    this.updateAmbientBed(phase, weather);
    const now = this.ctx.currentTime;

    let targetCar = cars.find((c) => c.id === focusedCarId);
    if (targetCar && !targetCar.alive && phase === 'RACING') {
      const aliveLeader = [...cars].filter((c) => c.alive).sort((a, b) => b.fitness - a.fitness)[0];
      if (aliveLeader) targetCar = aliveLeader;
    }

    if (!targetCar) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.skidGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const prev = this.prevCarState.get(targetCar.id);
    if (prev && phase === 'RACING') {
      const wallCrash = prev.alive && !targetCar.alive && !targetCar.dnq;
      const speedDrop = prev.speed - targetCar.speed;
      let angleDelta = Math.abs(targetCar.velAngle - prev.velAngle);
      if (angleDelta > Math.PI) angleDelta = Math.PI * 2 - angleDelta;

      if (wallCrash) {
        this.triggerCollision(1.0);
      } else if (
        prev.alive &&
        targetCar.alive &&
        (speedDrop > 42 || (angleDelta > 0.3 && prev.speed > 75))
      ) {
        const intensity = Math.min(0.85, Math.max(0.3, speedDrop / 140 + angleDelta * 0.4));
        this.triggerCollision(intensity);
      }
    }
    this.prevCarState.set(targetCar.id, {
      speed: targetCar.speed,
      velAngle: targetCar.velAngle,
      alive: targetCar.alive,
    });

    if (phase === 'FINISHED' || !targetCar.alive) {
      this.engineGain.gain.setTargetAtTime(0.015, now, 0.12);
      this.engineOsc1.frequency.setTargetAtTime(42, now, 0.12);
      this.engineOsc2.frequency.setTargetAtTime(84, now, 0.12);
      this.engineFilter.frequency.setTargetAtTime(160, now, 0.12);
    } else {
      const speedNorm = Math.min(1.15, targetCar.speed / 340);
      const isIdle = phase === 'LOBBY' || targetCar.speed < 12;
      const baseFreq = isIdle ? 48 : 54 + speedNorm * 135;
      const cutoff = isIdle ? 210 : 280 + speedNorm * 1150;
      const eVol = isIdle ? 0.075 : 0.11 + speedNorm * 0.09;

      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.045);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.045);
      this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.05);
      this.engineGain.gain.setTargetAtTime(eVol, now, 0.05);
    }

    if (phase === 'RACING' && targetCar.alive && targetCar.drift > 0.24 && targetCar.speed > 55) {
      const driftNorm = Math.min(1, (targetCar.drift - 0.24) / 0.72);
      const speedFactor = Math.min(1, targetCar.speed / 220);
      const skidVol = driftNorm * speedFactor * (weather === 'wet' ? 0.14 : 0.18);
      const skidFreq = weather === 'wet' ? 700 + driftNorm * 320 : 1220 + driftNorm * 580;

      this.skidFilter.Q.setTargetAtTime(weather === 'wet' ? 2.1 : 5.6, now, 0.05);
      this.skidFilter.frequency.setTargetAtTime(skidFreq, now, 0.04);
      this.skidGain.gain.setTargetAtTime(skidVol, now, 0.04);
    } else {
      this.skidGain.gain.setTargetAtTime(0, now, 0.06);
    }
  }

  public triggerCollision(intensity = 0.7): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    if (this.ctx.state !== 'running') return;

    const nowMs = performance.now();
    if (nowMs - this.lastImpactAt < 130) return;
    this.lastImpactAt = nowMs;

    const now = this.ctx.currentTime;
    const clamped = Math.max(0.2, Math.min(1, intensity));

    const thudOsc = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(145, now);
    thudOsc.frequency.exponentialRampToValueAtTime(34, now + 0.18);

    thudGain.gain.setValueAtTime(0.36 * clamped, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

    thudOsc.connect(thudGain);
    thudGain.connect(this.compressor);
    thudOsc.start(now);
    thudOsc.stop(now + 0.21);

    if (this.noiseBuffer) {
      const crunch = this.ctx.createBufferSource();
      crunch.buffer = this.noiseBuffer;

      const cFilter = this.ctx.createBiquadFilter();
      cFilter.type = 'bandpass';
      cFilter.frequency.setValueAtTime(920, now);
      cFilter.Q.value = 1.8;

      const cGain = this.ctx.createGain();
      cGain.gain.setValueAtTime(0.28 * clamped, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

      crunch.connect(cFilter);
      cFilter.connect(cGain);
      cGain.connect(this.compressor);
      crunch.start(now);
      crunch.stop(now + 0.13);
    }
  }

  private spatialAttenuation(x: number, y: number, lx: number, ly: number): number {
    const dist = Math.hypot(x - lx, y - ly);
    return Math.max(0.22, Math.min(1.0, 1.05 - dist / 950));
  }

  public updateFromArenaSnapshots(
    soldiers: SoldierSnapshot[],
    events: ArenaEventSnapshot[],
    focusedSoldierId: number,
    phase: RoomPhase,
    weather: WeatherMode,
    zoneRadius = 960
  ): void {
    if (!this.ctx || !this.engineGain || !this.skidGain) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, now, 0.04);
    this.skidGain.gain.setTargetAtTime(0, now, 0.04);
    this.updateAmbientBed(phase, weather);

    if (phase !== 'RACING' || this.muted) {
      for (const s of soldiers) {
        this.prevSoldierFiring.set(s.id, s.firing);
      }
      return;
    }

    let listener = soldiers.find((s) => s.id === focusedSoldierId && s.alive);
    if (!listener) {
      listener = [...soldiers].filter((s) => s.alive).sort((a, b) => b.fitness - a.fitness)[0] || soldiers[0];
    }
    const lx = listener ? listener.x : 800;
    const ly = listener ? listener.y : 500;

    for (const s of soldiers) {
      const wasFiring = this.prevSoldierFiring.get(s.id) ?? false;
      this.prevSoldierFiring.set(s.id, s.firing);
      if (s.firing && !wasFiring) {
        const gain =
          s.id === focusedSoldierId ? 0.95 : this.spatialAttenuation(s.x, s.y, lx, ly) * 0.72;
        this.triggerGunshot(s.role, gain);
      }
    }

    for (const ev of events) {
      if (ev.seq <= this.lastProcessedEventSeq) continue;
      this.lastProcessedEventSeq = ev.seq;

      const atten = this.spatialAttenuation(ev.x, ev.y, lx, ly);
      switch (ev.kind) {
        case 'explosion':
          this.triggerExplosion(Math.max(0.45, atten));
          break;
        case 'grenade':
          this.triggerGrenadeThrow(atten);
          break;
        case 'heal':
          this.triggerHealChime(atten);
          break;
        case 'melee':
          this.triggerMeleeStrike(atten);
          break;
        case 'hit':
          this.triggerArmorHit(atten * 0.8);
          break;
        case 'kill':
          this.triggerKillStinger(ev.actorId === focusedSoldierId ? 0.9 : atten * 0.65);
          break;
      }
    }

    // Pulso de advertencia cuando el anillo de Muerte Súbita está cerrándose
    if (zoneRadius < 945) {
      const nowMs = performance.now();
      const intervalMs = zoneRadius < 350 ? 1150 : 1850;
      if (nowMs - this.lastZonePulseAt > intervalMs) {
        this.lastZonePulseAt = nowMs;
        this.triggerZonePulse(zoneRadius < 350 ? 0.45 : 0.25);
      }
    }
  }

  private triggerGunshot(role: SoldierRole, intensity: number): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastShotAt < 45) return;
    this.lastShotAt = nowMs;

    const now = this.ctx.currentTime;
    const amp = Math.max(0.15, Math.min(1, intensity));

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(
        role === 'sniper' ? 1950 : role === 'cqb' ? 1180 : role === 'medic' ? 1620 : 1460,
        now
      );
      filter.Q.value = role === 'sniper' ? 2.5 : 1.35;

      const gain = this.ctx.createGain();
      const dur = role === 'sniper' ? 0.18 : role === 'cqb' ? 0.06 : 0.095;
      gain.gain.setValueAtTime((role === 'sniper' ? 0.36 : 0.22) * amp, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.compressor);
      src.start(now);
      src.stop(now + dur + 0.01);
    }

    const punch = this.ctx.createOscillator();
    const pGain = this.ctx.createGain();
    punch.type = role === 'sniper' ? 'sawtooth' : 'triangle';
    punch.frequency.setValueAtTime(role === 'sniper' ? 310 : role === 'cqb' ? 175 : 210, now);
    punch.frequency.exponentialRampToValueAtTime(46, now + 0.075);
    pGain.gain.setValueAtTime((role === 'sniper' ? 0.26 : 0.15) * amp, now);
    pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    punch.connect(pGain);
    pGain.connect(this.compressor);
    punch.start(now);
    punch.stop(now + 0.085);
  }

  private triggerArmorHit(intensity: number): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHitAt < 65) return;
    this.lastHitAt = nowMs;

    const now = this.ctx.currentTime;
    const amp = Math.max(0.15, Math.min(1, intensity));
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.055);
    g.gain.setValueAtTime(0.16 * amp, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  private triggerGrenadeThrow(intensity: number): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGrenadeThrowAt < 180) return;
    this.lastGrenadeThrowAt = nowMs;

    const now = this.ctx.currentTime;
    const amp = Math.max(0.2, Math.min(1, intensity));

    // Clic de anilla + silbido de lanzamiento
    const click = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(1350, now);
    click.frequency.exponentialRampToValueAtTime(640, now + 0.04);
    cg.gain.setValueAtTime(0.14 * amp, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    click.connect(cg);
    cg.connect(this.compressor);
    click.start(now);
    click.stop(now + 0.05);

    if (this.noiseBuffer) {
      const whoosh = this.ctx.createBufferSource();
      whoosh.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(520, now);
      bp.frequency.exponentialRampToValueAtTime(1400, now + 0.14);
      bp.Q.value = 2.0;
      const wg = this.ctx.createGain();
      wg.gain.setValueAtTime(0.15 * amp, now);
      wg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      whoosh.connect(bp);
      bp.connect(wg);
      wg.connect(this.compressor);
      whoosh.start(now);
      whoosh.stop(now + 0.17);
    }
  }

  private triggerExplosion(intensity = 0.85): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastExplosionAt < 140) return;
    this.lastExplosionAt = nowMs;

    const now = this.ctx.currentTime;
    const amp = Math.max(0.25, Math.min(1, intensity));

    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(118, now);
    boom.frequency.exponentialRampToValueAtTime(24, now + 0.38);
    boomGain.gain.setValueAtTime(0.48 * amp, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    boom.connect(boomGain);
    boomGain.connect(this.compressor);
    boom.start(now);
    boom.stop(now + 0.42);

    if (this.noiseBuffer) {
      const blast = this.ctx.createBufferSource();
      blast.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1100, now);
      lp.frequency.exponentialRampToValueAtTime(160, now + 0.36);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.36 * amp, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.37);

      blast.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.compressor);
      blast.start(now);
      blast.stop(now + 0.38);
    }
  }

  private triggerMeleeStrike(intensity = 0.7): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastMeleeAt < 110) return;
    this.lastMeleeAt = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.11);
    g.gain.setValueAtTime(0.28 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g);
    g.connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.125);
  }

  private triggerHealChime(intensity = 0.8): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHealAt < 340) return;
    this.lastHealAt = nowMs;

    const now = this.ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.compressor) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * 0.05;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.09 * intensity, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);
      osc.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      osc.stop(t0 + 0.22);
    });
  }

  private triggerKillStinger(intensity = 0.75): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastKillAt < 160) return;
    this.lastKillAt = nowMs;

    const now = this.ctx.currentTime;
    const notes = [880, 587.33];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.compressor) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.055;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.11 * intensity, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      osc.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      osc.stop(t0 + 0.13);
    });
  }

  private triggerZonePulse(intensity = 0.3): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(165, now + 0.22);
    g.gain.setValueAtTime(0.08 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g);
    g.connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  public playUiClick(): void {
    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.compressor || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(560, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.032);
    g.gain.setValueAtTime(0.075, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
    osc.connect(g);
    g.connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public playBetConfirm(): void {
    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.compressor || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    [587.33, 880].forEach((f, idx) => {
      if (!this.ctx || !this.compressor) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.065;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.11, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
      osc.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      osc.stop(t0 + 0.15);
    });
  }

  public playRoundStart(): void {
    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.compressor || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    [440, 554.37, 659.25].forEach((f, idx) => {
      if (!this.ctx || !this.compressor) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.09;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.12, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
      osc.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      osc.stop(t0 + 0.2);
    });
  }

  public playVictoryFanfare(wonBet: boolean): void {
    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.compressor || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const notes = wonBet ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.compressor) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.085;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.13, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    });
  }

  public dispose(): void {
    try {
      this.engineOsc1?.stop();
      this.engineOsc2?.stop();
      this.skidSource?.stop();
      this.ambientSource?.stop();
      void this.ctx?.close();
    } catch {
      // ignore cleanup error
    }
    this.ctx = null;
    this.initialized = false;
  }
}

export const soundManager = new SoundManager();
