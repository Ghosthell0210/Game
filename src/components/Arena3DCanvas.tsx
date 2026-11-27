import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Eye, RotateCcw, Video } from 'lucide-react';
import {
  ArenaEventSnapshot,
  ArenaMapData,
  ProjectileSnapshot,
  RoomPhase,
  SoldierSnapshot,
  SQUAD_ROLE_PATTERN,
  SquadMeta,
  WeatherMode,
} from '../../shared/types.ts';
import {
  afterSoftwareDraw,
  createRadialShadowTexture,
  createSoldier3D,
  createStudioRenderer,
  createTacticalFloorTexture,
  detectSoftwareWebGL,
  disposeThreeHierarchy,
  SoldierRig3D,
  to3DX,
  to3DZ,
  WORLD_SCALE,
} from '../lib/threeModels.ts';

interface Arena3DCanvasProps {
  arenaMap: ArenaMapData;
  weather: WeatherMode;
  soldiersRef: React.MutableRefObject<SoldierSnapshot[]>;
  projectilesRef: React.MutableRefObject<ProjectileSnapshot[]>;
  arenaEventsRef: React.MutableRefObject<ArenaEventSnapshot[]>;
  zoneRadiusRef: React.MutableRefObject<number>;
  squadsMeta: SquadMeta[];
  focusedSoldierId: number;
  onSelectSoldier: (id: number) => void;
  showSensors: boolean;
  phase: RoomPhase;
}

type ArenaCameraView3D = 'orbit' | 'follow';

interface PulseEffect3D {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
}

const WALL_RAY_ANGLES = [-1.0472, -0.349066, 0.349066, 1.0472];
const MAX_RAY_RANGE = 220;
const _camGoal = new THREE.Vector3();
const _targetGoal = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();

export const Arena3DCanvas: React.FC<Arena3DCanvasProps> = ({
  arenaMap,
  weather,
  soldiersRef,
  projectilesRef,
  arenaEventsRef,
  zoneRadiusRef,
  squadsMeta,
  focusedSoldierId,
  onSelectSoldier,
  showSensors,
  phase,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [camMode, setCamMode] = useState<ArenaCameraView3D>('orbit');
  const [contextLost, setContextLost] = useState(false);

  const camModeRef = useRef<ArenaCameraView3D>('orbit');
  const focusedIdRef = useRef<number>(focusedSoldierId);
  const showSensorsRef = useRef<boolean>(showSensors);
  const phaseRef = useRef<RoomPhase>(phase);
  const onSelectSoldierRef = useRef(onSelectSoldier);
  const resetCamTriggerRef = useRef(0);

  useEffect(() => {
    camModeRef.current = camMode;
  }, [camMode]);

  useEffect(() => {
    focusedIdRef.current = focusedSoldierId;
  }, [focusedSoldierId]);

  useEffect(() => {
    showSensorsRef.current = showSensors;
  }, [showSensors]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    onSelectSoldierRef.current = onSelectSoldier;
  }, [onSelectSoldier]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const { renderer, envRT, envTex } = createStudioRenderer(container, isSoftwareGl);
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const isWet = weather === 'wet';

    const scene = new THREE.Scene();
    const skyColor = isWet ? 0x060b14 : 0x0b111e;
    scene.background = new THREE.Color(skyColor);
    scene.fog = new THREE.FogExp2(skyColor, isWet ? 0.0085 : 0.0052);
    if (envTex) scene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(
      50,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.2,
      300
    );
    camera.position.set(0, 44, 48);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.minDistance = 6;
    controls.maxDistance = 105;
    controls.target.set(0, 0.8, 0);

    // Lighting
    const hemi = new THREE.HemisphereLight(isWet ? 0x7dd3fc : 0xcbd5e1, 0x0f172a, isWet ? 0.65 : 0.9);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(isWet ? 0xdbeafe : 0xfff3d6, isWet ? 1.4 : 1.85);
    keyLight.position.set(30, 50, 26);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.left = -48;
      keyLight.shadow.camera.right = 48;
      keyLight.shadow.camera.top = 34;
      keyLight.shadow.camera.bottom = -34;
      keyLight.shadow.camera.near = 8;
      keyLight.shadow.camera.far = 135;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
    rimLight.position.set(-36, 20, -28);
    scene.add(rimLight);

    // Extended outer landscape + Arena concrete pad
    const outerTerrain = new THREE.Mesh(
      new THREE.PlaneGeometry(260, 260).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: isWet ? 0x070d16 : 0x0d1420,
        roughness: 0.95,
      })
    );
    outerTerrain.position.y = -0.02;
    outerTerrain.receiveShadow = true;
    scene.add(outerTerrain);

    const arenaW = arenaMap.width * WORLD_SCALE;
    const arenaH = arenaMap.height * WORLD_SCALE;
    const floorTex = createTacticalFloorTexture(isWet, maxAniso);
    const arenaFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(arenaW, arenaH).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: isWet ? 0.36 : 0.78,
        metalness: isWet ? 0.2 : 0.06,
      })
    );
    arenaFloor.receiveShadow = true;
    scene.add(arenaFloor);

    // Center tactical reticle ring
    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(6.1, 6.4, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
      })
    );
    centerRing.position.y = 0.02;
    scene.add(centerRing);

    // Perimeter Arena Armored Walls
    const perimMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.35 });
    const perimTrimMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
    });
    const wallSpecs: [number, number, number, number][] = [
      [0, -arenaH * 0.5, arenaW + 0.8, 0.7],
      [0, arenaH * 0.5, arenaW + 0.8, 0.7],
      [-arenaW * 0.5, 0, 0.7, arenaH + 0.8],
      [arenaW * 0.5, 0, 0.7, arenaH + 0.8],
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(ww, 1.4, wd), perimMat);
      m.position.set(wx, 0.7, wz);
      m.castShadow = true;
      m.receiveShadow = true;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(ww, 0.12, wd * 0.5), perimTrimMat);
      trim.position.set(wx, 1.46, wz);
      scene.add(m, trim);
    }

    // 3D Obstacles (walls, sandbag cover, armored pillars)
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75, metalness: 0.2 });
    const concreteCapMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.55, metalness: 0.3 });
    const sandbagMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.9, metalness: 0.05 });
    const coverStripMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.3 });
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.65 });

    for (const ob of arenaMap.obstacles) {
      const ow = ob.w * WORLD_SCALE;
      const od = ob.h * WORLD_SCALE;
      const ox = to3DX(ob.x + ob.w * 0.5, arenaMap.width);
      const oz = to3DZ(ob.y + ob.h * 0.5, arenaMap.height);

      if (ob.kind === 'wall') {
        const h = 2.3;
        const base = new THREE.Mesh(new THREE.BoxGeometry(ow, h, od), concreteMat);
        base.position.set(ox, h * 0.5, oz);
        base.castShadow = true;
        base.receiveShadow = true;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(ow + 0.14, 0.18, od + 0.14), concreteCapMat);
        cap.position.set(ox, h + 0.09, oz);
        scene.add(base, cap);
      } else if (ob.kind === 'cover') {
        const h = 0.95;
        const base = new THREE.Mesh(new THREE.BoxGeometry(ow, h, od), sandbagMat);
        base.position.set(ox, h * 0.5, oz);
        base.castShadow = true;
        base.receiveShadow = true;
        const strip = new THREE.Mesh(new THREE.BoxGeometry(ow * 0.92, 0.12, od * 0.92), coverStripMat);
        strip.position.set(ox, h + 0.06, oz);
        scene.add(base, strip);
      } else {
        const h = 2.8;
        const base = new THREE.Mesh(new THREE.BoxGeometry(ow, h, od), pillarMat);
        base.position.set(ox, h * 0.5, oz);
        base.castShadow = true;
        base.receiveShadow = true;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(ow * 0.72, 0.22, od * 0.72), perimTrimMat);
        cap.position.set(ox, h + 0.11, oz);
        scene.add(base, cap);
      }
    }

    // Sudden Death closing zone barrier cylinder + ground ring
    const zoneWallMat = new THREE.MeshBasicMaterial({
      color: 0xf43f5e,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const zoneWall = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 5.5, 48, 1, true),
      zoneWallMat
    );
    zoneWall.position.y = 2.75;
    zoneWall.visible = false;
    scene.add(zoneWall);

    // 15 Articulated Soldier 3D Rigs
    const shadowTex = createRadialShadowTexture();
    const soldierRigs: SoldierRig3D[] = [];
    for (let id = 0; id < 15; id++) {
      const team = Math.floor(id / 5);
      const role = SQUAD_ROLE_PATTERN[id % 5] ?? 'assault';
      const sq = squadsMeta[team] || squadsMeta[0];
      const rig = createSoldier3D(id, team, role, sq, shadowTex, isWet);
      scene.add(rig.root);
      soldierRigs.push(rig);
    }

    // Sensor ray lines for focused soldier
    const sensorPositions = new Float32Array(4 * 2 * 3);
    const sensorGeo = new THREE.BufferGeometry();
    sensorGeo.setAttribute('position', new THREE.BufferAttribute(sensorPositions, 3));
    const sensorLine = new THREE.LineSegments(
      sensorGeo,
      new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.78 })
    );
    scene.add(sensorLine);

    // Projectile Mesh Pool
    const projGroup = new THREE.Group();
    scene.add(projGroup);
    const bulletGeo = new THREE.BoxGeometry(0.6, 0.08, 0.08);
    const sniperGeo = new THREE.BoxGeometry(1.4, 0.1, 0.1);
    const grenadeGeo = new THREE.SphereGeometry(0.24, 10, 8);
    const bulletMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    const sniperMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
    const grenadeMat = new THREE.MeshStandardMaterial({ color: 0x3f6212, emissive: 0xef4444, emissiveIntensity: 0.9 });

    const projPool: THREE.Mesh[] = [];
    for (let i = 0; i < 64; i++) {
      const m = new THREE.Mesh(bulletGeo, bulletMat);
      m.visible = false;
      projGroup.add(m);
      projPool.push(m);
    }

    // Visual Pulse Effects Pool (Explosions, Heals, Kills)
    const activePulses: PulseEffect3D[] = [];
    const expGeo = new THREE.SphereGeometry(1, 16, 12);
    const ringPulseGeo = new THREE.RingGeometry(0.85, 1, 28).rotateX(-Math.PI / 2);

    // Rain in storm weather
    let rainPoints: THREE.Points | null = null;
    if (isWet) {
      const count = 420;
      const rPos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        rPos[i * 3] = (Math.random() - 0.5) * 90;
        rPos[i * 3 + 1] = Math.random() * 24;
        rPos[i * 3 + 2] = (Math.random() - 0.5) * 60;
      }
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
      rainPoints = new THREE.Points(
        rGeo,
        new THREE.PointsMaterial({ color: 0x93c5fd, size: 0.16, transparent: true, opacity: 0.45 })
      );
      scene.add(rainPoints);
    }

    // Raycaster for clicking soldiers
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const hitboxes = soldierRigs.map((r) => r.hitbox);
    let pointerDownX = 0;
    let pointerDownY = 0;

    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      const dragDist = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (dragDist > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_rayMouse, camera);
      const hits = raycaster.intersectObjects(hitboxes, false);
      if (hits.length > 0) {
        const id = hits[0].object.userData.entityId;
        if (typeof id === 'number') onSelectSoldierRef.current(id);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObs = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObs.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const soldierInterp = new Map<
      number,
      { x: number; z: number; angle: number; walkPhase: number; recoil: number }
    >();
    let lastProcessedSeq = 0;
    let lastResetSeen = resetCamTriggerRef.current;
    let lastTime = performance.now();
    let frameId = 0;
    let disposed = false;

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (resetCamTriggerRef.current !== lastResetSeen) {
        lastResetSeen = resetCamTriggerRef.current;
        camera.position.set(0, 44, 48);
        controls.target.set(0, 0.8, 0);
        controls.update();
      }

      const soldiers = soldiersRef.current;
      for (let i = 0; i < soldiers.length && i < soldierRigs.length; i++) {
        const s = soldiers[i];
        const rig = soldierRigs[i];
        const tx = to3DX(s.x, arenaMap.width);
        const tz = to3DZ(s.y, arenaMap.height);

        let st = soldierInterp.get(s.id);
        if (!st || Math.hypot(tx - st.x, tz - st.z) > 6 || phaseRef.current === 'LOBBY') {
          st = { x: tx, z: tz, angle: s.angle, walkPhase: 0, recoil: 0 };
          soldierInterp.set(s.id, st);
        } else {
          const prevX = st.x;
          const prevZ = st.z;
          st.x = THREE.MathUtils.damp(st.x, tx, 20, dt);
          st.z = THREE.MathUtils.damp(st.z, tz, 20, dt);
          const moved = Math.hypot(st.x - prevX, st.z - prevZ);
          if (s.alive && moved > 0.01) {
            st.walkPhase += moved * 5.2;
          }
          let diff = s.angle - st.angle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          st.angle += diff * (1 - Math.exp(-20 * dt));
        }

        rig.root.position.set(st.x, 0, st.z);
        rig.root.rotation.y = -st.angle;

        if (s.alive) {
          rig.bodyGroup.rotation.x = 0;
          rig.bodyGroup.position.y = 0;
          const swing = Math.sin(st.walkPhase) * 0.55;
          rig.legL.rotation.z = swing;
          rig.legR.rotation.z = -swing;

          if (s.firing) {
            st.recoil = 0.14;
            rig.muzzleFlash.visible = true;
            rig.muzzleFlash.rotation.x += 0.8;
          } else {
            st.recoil = THREE.MathUtils.damp(st.recoil, 0, 18, dt);
            rig.muzzleFlash.visible = false;
          }
          rig.weaponPivot.position.x = 0.14 - st.recoil;
          rig.weaponPivot.rotation.y = s.meleeing ? Math.sin(now * 0.04) * 0.75 : 0;

          rig.focusRing.visible = s.id === focusedIdRef.current;
          rig.healRing.visible = s.healing;
          if (rig.flashlightCone) rig.flashlightCone.visible = true;
          rig.hpBarGroup.visible = true;
          const hpPct = Math.max(0.02, Math.min(1, s.hp / Math.max(1, s.maxHp)));
          rig.hpFill.scale.x = hpPct;
          rig.hpFill.position.x = -(1 - hpPct) * 0.53;
          rig.hpBarGroup.lookAt(camera.position);

          for (const item of rig.aliveMats) {
            item.mat.color.setHex(item.baseColor);
          }
        } else {
          rig.bodyGroup.rotation.x = Math.PI * 0.45;
          rig.bodyGroup.position.y = 0.28;
          rig.legL.rotation.z = 0;
          rig.legR.rotation.z = 0;
          rig.muzzleFlash.visible = false;
          rig.focusRing.visible = false;
          rig.healRing.visible = false;
          if (rig.flashlightCone) rig.flashlightCone.visible = false;
          rig.hpBarGroup.visible = false;
          for (const item of rig.aliveMats) {
            item.mat.color.setHex(0x475569);
          }
        }
      }

      // Sudden death zone cylinder
      const zr = zoneRadiusRef.current;
      if (zr < 950) {
        const r3d = Math.max(0.5, zr * WORLD_SCALE);
        zoneWall.visible = true;
        zoneWall.scale.set(r3d, 1, r3d);
      } else {
        zoneWall.visible = false;
      }

      // Projectiles
      const projs = projectilesRef.current;
      for (let i = 0; i < projPool.length; i++) {
        const m = projPool[i];
        if (i >= projs.length) {
          m.visible = false;
          continue;
        }
        const p = projs[i];
        m.visible = true;
        const px = to3DX(p.x, arenaMap.width);
        const pz = to3DZ(p.y, arenaMap.height);
        m.position.set(px, p.kind === 'grenade' ? 0.55 : 0.96, pz);

        if (p.kind === 'grenade') {
          if (m.geometry !== grenadeGeo) m.geometry = grenadeGeo;
          if (m.material !== grenadeMat) m.material = grenadeMat;
          m.rotation.set(now * 0.01, now * 0.015, 0);
        } else if (p.kind === 'sniper') {
          if (m.geometry !== sniperGeo) m.geometry = sniperGeo;
          if (m.material !== sniperMat) m.material = sniperMat;
          m.rotation.set(0, -Math.atan2(p.vy, p.vx), 0);
        } else {
          if (m.geometry !== bulletGeo) m.geometry = bulletGeo;
          if (m.material !== bulletMat) m.material = bulletMat;
          m.rotation.set(0, -Math.atan2(p.vy, p.vx), 0);
        }
      }

      // Non-destructive event pulses (explosions, heals, kills)
      const events = arenaEventsRef.current;
      if (events.length > 0) {
        const newestSeq = events[events.length - 1].seq;
        if (newestSeq < lastProcessedSeq) {
          lastProcessedSeq = 0;
        }
        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          if (ev.seq <= lastProcessedSeq) continue;
          lastProcessedSeq = ev.seq;

          if (ev.kind === 'explosion' || ev.kind === 'heal' || ev.kind === 'kill') {
            const ex = to3DX(ev.x, arenaMap.width);
            const ez = to3DZ(ev.y, arenaMap.height);
            const isExp = ev.kind === 'explosion';
            const mesh = new THREE.Mesh(
              isExp ? expGeo : ringPulseGeo,
              new THREE.MeshBasicMaterial({
                color: isExp ? 0xfb923c : ev.kind === 'heal' ? 0x34d399 : 0xf43f5e,
                transparent: true,
                opacity: 0.85,
                side: THREE.DoubleSide,
                depthWrite: false,
              })
            );
            mesh.position.set(ex, isExp ? 0.6 : 0.08, ez);
            scene.add(mesh);
            activePulses.push({
              mesh,
              life: 0,
              maxLife: isExp ? 0.45 : 0.42,
              maxScale: Math.max(1.2, ev.radius * WORLD_SCALE),
            });
          }
        }
      }

      for (let i = activePulses.length - 1; i >= 0; i--) {
        const p = activePulses[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          scene.remove(p.mesh);
          (p.mesh.material as THREE.Material).dispose();
          activePulses.splice(i, 1);
          continue;
        }
        const prog = p.life / p.maxLife;
        const sc = 0.25 + prog * p.maxScale;
        p.mesh.scale.setScalar(sc);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - prog) * 0.82;
      }

      // Focused soldier sensor rays
      let raySoldier = soldiers.find((s) => s.id === focusedIdRef.current && s.alive);
      if (!raySoldier) {
        raySoldier = [...soldiers].filter((s) => s.alive).sort((a, b) => b.fitness - a.fitness)[0];
      }
      if (showSensorsRef.current && raySoldier && raySoldier.alive) {
        sensorLine.visible = true;
        const st = soldierInterp.get(raySoldier.id);
        const ox = st ? st.x : to3DX(raySoldier.x, arenaMap.width);
        const oz = st ? st.z : to3DZ(raySoldier.y, arenaMap.height);
        const baseAng = st ? st.angle : raySoldier.angle;
        const attr = sensorGeo.attributes.position as THREE.BufferAttribute;
        for (let r = 0; r < 4; r++) {
          const dist3D = raySoldier.rays[r] * MAX_RAY_RANGE * WORLD_SCALE;
          const a = baseAng + WALL_RAY_ANGLES[r];
          attr.setXYZ(r * 2, ox, 0.85, oz);
          attr.setXYZ(r * 2 + 1, ox + Math.cos(a) * dist3D, 0.85, oz + Math.sin(a) * dist3D);
        }
        attr.needsUpdate = true;
      } else {
        sensorLine.visible = false;
      }

      // Rain
      if (rainPoints) {
        const attr = rainPoints.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < attr.count; i++) {
          let y = attr.getY(i) - 24 * dt;
          if (y < 0) y = 24;
          attr.setY(i, y);
        }
        attr.needsUpdate = true;
      }

      // Camera mode update
      if (camModeRef.current === 'follow') {
        const target = raySoldier || soldiers[0];
        if (target) {
          const st = soldierInterp.get(target.id);
          const cx = st ? st.x : to3DX(target.x, arenaMap.width);
          const cz = st ? st.z : to3DZ(target.y, arenaMap.height);
          const ang = st ? st.angle : target.angle;

          _camGoal.set(cx - Math.cos(ang) * 7.8, 5.2, cz - Math.sin(ang) * 7.8);
          _targetGoal.set(cx + Math.cos(ang) * 3.0, 1.0, cz + Math.sin(ang) * 3.0);

          camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoal.x, 6.5, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoal.y, 6.5, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoal.z, 6.5, dt);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetGoal.x, 9, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetGoal.y, 9, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetGoal.z, 9, dt);

          controls.enabled = false;
          camera.lookAt(controls.target);
        }
      } else {
        controls.enabled = true;
        controls.update();
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterSoftwareDraw(renderer, tick, (fn, ms) => {
          frameId = window.setTimeout(fn, ms);
        });
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      frameId = window.setTimeout(tick, 16);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      for (const p of activePulses) {
        scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
      }
      disposeThreeHierarchy(scene);
      shadowTex.dispose();
      floorTex.dispose();
      expGeo.dispose();
      ringPulseGeo.dispose();
      bulletGeo.dispose();
      sniperGeo.dispose();
      grenadeGeo.dispose();
      bulletMat.dispose();
      sniperMat.dispose();
      grenadeMat.dispose();
      envRT?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [arenaMap, weather, squadsMeta, soldiersRef, projectilesRef, arenaEventsRef, zoneRadiusRef]);

  return (
    <div className="relative flex-1 w-full min-h-[360px] bg-[#06080D] rounded-xl border border-[#243044] overflow-hidden select-none">
      {/* Contenedor aislado exclusivamente para WebGL */}
      <div
        ref={mountRef}
        aria-label="Arena táctica 3D con 3 escuadrones de 5 soldados autónomos"
        className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing"
      />

      {/* Barra inferior compacta sin backdrop-filter sobre WebGL */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5 px-2.5 py-1.5 bg-[#0B0F19]/95 border border-[#243044] rounded-lg shadow-lg max-w-[94%] overflow-x-auto">
        <button
          type="button"
          aria-pressed={camMode === 'orbit'}
          onClick={() => setCamMode('orbit')}
          className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
            camMode === 'orbit'
              ? 'bg-cyan-400 text-slate-950 font-bold'
              : 'text-slate-200 hover:text-white'
          }`}
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Vista orbital
        </button>
        <button
          type="button"
          aria-pressed={camMode === 'follow'}
          onClick={() => setCamMode('follow')}
          className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
            camMode === 'follow'
              ? 'bg-cyan-400 text-slate-950 font-bold'
              : 'text-slate-200 hover:text-white'
          }`}
        >
          <Video className="w-3.5 h-3.5" aria-hidden="true" />
          Seguimiento
        </button>
        {camMode === 'orbit' && (
          <button
            type="button"
            onClick={() => {
              resetCamTriggerRef.current += 1;
            }}
            aria-label="Restablecer cámara orbital"
            className="min-h-[36px] px-2.5 py-1 rounded-md text-xs font-semibold text-slate-300 hover:text-white flex items-center gap-1 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Centrar
          </button>
        )}
        <span className="hidden md:inline text-[11px] text-slate-400 pl-1.5 border-l border-[#243044] whitespace-nowrap">
          Clic en soldado para enfocar
        </span>
      </div>

      {contextLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#06080D]/90 text-sm text-slate-200 p-6 text-center">
          Contexto WebGL pausado por el navegador. Cambia a vista 2D o recarga para reanudar 3D.
        </div>
      )}
    </div>
  );
};
