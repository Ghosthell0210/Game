import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Eye, RotateCcw, Video } from 'lucide-react';
import { CarMeta, CarSnapshot, TrackData, Vec2, WeatherMode } from '../../shared/types.ts';
import {
  afterSoftwareDraw,
  CarRig3D,
  createAsphaltTexture,
  createGTCar3D,
  createRadialShadowTexture,
  createStudioRenderer,
  detectSoftwareWebGL,
  disposeThreeHierarchy,
  to3DX,
  to3DZ,
  WORLD_SCALE,
} from '../lib/threeModels.ts';

interface Track3DCanvasProps {
  track: TrackData;
  weather: WeatherMode;
  carsRef: React.MutableRefObject<CarSnapshot[]>;
  carsMeta: CarMeta[];
  focusedCarId: number;
  onSelectCar: (id: number) => void;
  showSensors: boolean;
  phase: string;
}

type CameraView3D = 'chase' | 'orbit';

const RAY_ANGLES = [-1.22173, -0.523599, 0, 0.523599, 1.22173];
const MAX_SENSOR_RANGE = 250;

const _camGoal = new THREE.Vector3();
const _targetGoal = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();

function buildTrackRibbonGeometry(
  centerline: Vec2[],
  halfWidthPx: number,
  yHeight: number,
  mapW: number,
  mapH: number
): THREE.BufferGeometry {
  const n = centerline.length;
  const hw = halfWidthPx * WORLD_SCALE;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let cumLen = 0;
  for (let i = 0; i <= n; i++) {
    const p = centerline[i % n];
    const prev = centerline[(i - 1 + n) % n];
    const next = centerline[(i + 1) % n];
    if (i > 0) {
      cumLen += Math.hypot(p.x - prev.x, p.y - prev.y) * WORLD_SCALE;
    }

    const tx = next.x - prev.x;
    const tz = next.y - prev.y;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;

    const cx = to3DX(p.x, mapW);
    const cz = to3DZ(p.y, mapH);

    positions.push(cx - nx * hw, yHeight, cz - nz * hw);
    positions.push(cx + nx * hw, yHeight, cz + nz * hw);

    const vCoord = cumLen * 0.18;
    uvs.push(0, vCoord, 1, vCoord);
  }

  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildBarrierWallGeometry(
  loop: Vec2[],
  height: number,
  thickness: number,
  mapW: number,
  mapH: number
): THREE.BufferGeometry {
  const n = loop.length;
  const halfT = thickness * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const p = loop[i % n];
    const prev = loop[(i - 1 + n) % n];
    const next = loop[(i + 1) % n];
    const tx = next.x - prev.x;
    const tz = next.y - prev.y;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;
    const cx = to3DX(p.x, mapW);
    const cz = to3DZ(p.y, mapH);

    // 4 vertices per ring: innerBottom, outerBottom, outerTop, innerTop
    positions.push(cx - nx * halfT, 0, cz - nz * halfT);
    positions.push(cx + nx * halfT, 0, cz + nz * halfT);
    positions.push(cx + nx * halfT, height, cz + nz * halfT);
    positions.push(cx - nx * halfT, height, cz - nz * halfT);
  }

  for (let i = 0; i < n; i++) {
    const base = i * 4;
    const next = (i + 1) * 4;
    // outer face
    indices.push(base + 1, next + 1, base + 2, base + 2, next + 1, next + 2);
    // inner face
    indices.push(base + 0, base + 3, next + 0, base + 3, next + 3, next + 0);
    // top face
    indices.push(base + 3, base + 2, next + 3, base + 2, next + 2, next + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export const Track3DCanvas: React.FC<Track3DCanvasProps> = ({
  track,
  weather,
  carsRef,
  carsMeta,
  focusedCarId,
  onSelectCar,
  showSensors,
  phase,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [camMode, setCamMode] = useState<CameraView3D>('chase');
  const [contextLost, setContextLost] = useState(false);

  const camModeRef = useRef<CameraView3D>('chase');
  const focusedIdRef = useRef<number>(focusedCarId);
  const showSensorsRef = useRef<boolean>(showSensors);
  const phaseRef = useRef<string>(phase);
  const onSelectCarRef = useRef(onSelectCar);
  const resetCamTriggerRef = useRef(0);

  useEffect(() => {
    camModeRef.current = camMode;
  }, [camMode]);

  useEffect(() => {
    focusedIdRef.current = focusedCarId;
  }, [focusedCarId]);

  useEffect(() => {
    showSensorsRef.current = showSensors;
  }, [showSensors]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    onSelectCarRef.current = onSelectCar;
  }, [onSelectCar]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const { renderer, envRT, envTex } = createStudioRenderer(container, isSoftwareGl);
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const isWet = weather === 'wet';

    const scene = new THREE.Scene();
    const skyColor = isWet ? 0x070d18 : 0x0b1220;
    scene.background = new THREE.Color(skyColor);
    scene.fog = new THREE.FogExp2(skyColor, isWet ? 0.0082 : 0.0055);
    if (envTex) scene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(
      56,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.2,
      320
    );
    camera.position.set(0, 38, 42);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.minDistance = 5;
    controls.maxDistance = 115;
    controls.target.set(0, 0.5, 0);

    // 3-Point Studio / Stadium Lighting
    const hemi = new THREE.HemisphereLight(isWet ? 0x7dd3fc : 0xbae6fd, 0x0f172a, isWet ? 0.65 : 0.85);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(isWet ? 0xcbd5e1 : 0xfff3d6, isWet ? 1.45 : 1.9);
    sun.position.set(34, 52, 28);
    if (!isSoftwareGl) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.left = -52;
      sun.shadow.camera.right = 52;
      sun.shadow.camera.top = 38;
      sun.shadow.camera.bottom = -38;
      sun.shadow.camera.near = 10;
      sun.shadow.camera.far = 140;
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.02;
    }
    scene.add(sun);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.55);
    rim.position.set(-40, 22, -32);
    scene.add(rim);

    // Extended surrounding ground terrain (zero void box)
    const groundGeo = new THREE.PlaneGeometry(280, 280);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: isWet ? 0x091312 : 0x0f1814,
      roughness: 0.95,
      metalness: 0.02,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);

    const gridHelper = new THREE.GridHelper(160, 32, 0x1e293b, 0x111827);
    gridHelper.position.y = 0.01;
    scene.add(gridHelper);

    // Track 3D layers (Runoff -> Kerbs -> Asphalt -> Centerline -> Walls -> Gantry)
    const trackGroup = new THREE.Group();
    scene.add(trackGroup);

    const runoffGeo = buildTrackRibbonGeometry(
      track.centerline,
      track.wallHalfWidth,
      0.02,
      track.width,
      track.height
    );
    const runoffMat = new THREE.MeshStandardMaterial({
      color: isWet ? 0x13241e : 0x1e261f,
      roughness: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const runoffMesh = new THREE.Mesh(runoffGeo, runoffMat);
    runoffMesh.receiveShadow = true;
    trackGroup.add(runoffMesh);

    const kerbGeo = buildTrackRibbonGeometry(
      track.centerline,
      track.kerbHalfWidth,
      0.035,
      track.width,
      track.height
    );
    const kerbMat = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const kerbMesh = new THREE.Mesh(kerbGeo, kerbMat);
    kerbMesh.receiveShadow = true;
    trackGroup.add(kerbMesh);

    const asphaltTex = createAsphaltTexture(isWet, maxAniso);
    asphaltTex.repeat.set(1, 1);
    const asphaltGeo = buildTrackRibbonGeometry(
      track.centerline,
      track.asphaltHalfWidth,
      0.05,
      track.width,
      track.height
    );
    const asphaltMat = new THREE.MeshStandardMaterial({
      map: asphaltTex,
      roughness: isWet ? 0.34 : 0.78,
      metalness: isWet ? 0.18 : 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
    asphaltMesh.receiveShadow = true;
    trackGroup.add(asphaltMesh);

    // 3D Safety Barrier Walls (inner & outer)
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.65,
      metalness: 0.3,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.5,
      roughness: 0.3,
      metalness: 0.6,
    });
    for (const loop of [track.innerWall, track.outerWall]) {
      const wGeo = buildBarrierWallGeometry(loop, 0.55, 0.28, track.width, track.height);
      const wMesh = new THREE.Mesh(wGeo, wallMat);
      wMesh.castShadow = true;
      wMesh.receiveShadow = true;
      trackGroup.add(wMesh);

      const railGeo = buildBarrierWallGeometry(loop, 0.62, 0.12, track.width, track.height);
      const railMesh = new THREE.Mesh(railGeo, railMat);
      trackGroup.add(railMesh);
    }

    // Start/Finish Gantry Arch + Checkered Strip
    const gantryGroup = new THREE.Group();
    gantryGroup.position.set(
      to3DX(track.startPos.x, track.width),
      0,
      to3DZ(track.startPos.y, track.height)
    );
    gantryGroup.rotation.y = -track.startAngle;
    const trackSpan3D = track.asphaltHalfWidth * 2 * WORLD_SCALE + 0.8;
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.35 });
    for (const side of [-trackSpan3D * 0.5, trackSpan3D * 0.5]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 0.35), pillarMat);
      p.position.set(0, 1.6, side);
      p.castShadow = true;
      gantryGroup.add(p);
    }
    const truss = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, trackSpan3D + 0.4), pillarMat);
    truss.position.set(0, 3.2, 0);
    truss.castShadow = true;
    const lightBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.14, trackSpan3D * 0.65),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x22d3ee, emissiveIntensity: 1.4 })
    );
    lightBar.position.set(0, 2.95, 0);
    gantryGroup.add(truss, lightBar);

    // Checkered line on asphalt
    const sqCount = 8;
    const sqW = (track.asphaltHalfWidth * 2 * WORLD_SCALE) / sqCount;
    for (let c = 0; c < sqCount; c++) {
      for (let r = 0; r < 2; r++) {
        const sq = new THREE.Mesh(
          new THREE.PlaneGeometry(sqW * 0.75, sqW),
          new THREE.MeshBasicMaterial({ color: (r + c) % 2 === 0 ? 0xf8fafc : 0x0f172a })
        );
        sq.rotation.x = -Math.PI / 2;
        sq.position.set(
          (r - 0.5) * sqW * 0.75,
          0.075,
          -track.asphaltHalfWidth * WORLD_SCALE + (c + 0.5) * sqW
        );
        gantryGroup.add(sq);
      }
    }
    trackGroup.add(gantryGroup);

    // 10 GT Car 3D Rigs
    const shadowTex = createRadialShadowTexture();
    const carRigs: CarRig3D[] = carsMeta.map((meta) => {
      const rig = createGTCar3D(meta, shadowTex);
      scene.add(rig.root);
      return rig;
    });

    // Sensor ray lines for focused car
    const sensorPositions = new Float32Array(5 * 2 * 3);
    const sensorGeo = new THREE.BufferGeometry();
    sensorGeo.setAttribute('position', new THREE.BufferAttribute(sensorPositions, 3));
    const sensorLine = new THREE.LineSegments(
      sensorGeo,
      new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.75 })
    );
    scene.add(sensorLine);

    // Rain particles in wet weather
    let rainPoints: THREE.Points | null = null;
    if (isWet) {
      const count = 420;
      const rPos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        rPos[i * 3] = (Math.random() - 0.5) * 95;
        rPos[i * 3 + 1] = Math.random() * 24;
        rPos[i * 3 + 2] = (Math.random() - 0.5) * 65;
      }
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
      rainPoints = new THREE.Points(
        rGeo,
        new THREE.PointsMaterial({ color: 0x93c5fd, size: 0.16, transparent: true, opacity: 0.45 })
      );
      scene.add(rainPoints);
    }

    // Raycaster for clicking cars
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const hitboxes = carRigs.map((r) => r.hitbox);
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
        if (typeof id === 'number') onSelectCarRef.current(id);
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

    // Pre-warm shaders
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const carPrevSpeed = new Map<number, number>();
    const carInterp = new Map<number, { x: number; z: number; angle: number; alive: boolean }>();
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
        camera.position.set(0, 42, 46);
        controls.target.set(0, 0.5, 0);
        controls.update();
      }

      const cars = carsRef.current;
      for (let i = 0; i < cars.length && i < carRigs.length; i++) {
        const c = cars[i];
        const rig = carRigs[i];
        const tx = to3DX(c.x, track.width);
        const tz = to3DZ(c.y, track.height);

        let st = carInterp.get(c.id);
        if (!st || Math.hypot(tx - st.x, tz - st.z) > 6 || phaseRef.current === 'LOBBY') {
          st = { x: tx, z: tz, angle: c.angle, alive: c.alive };
          carInterp.set(c.id, st);
        } else {
          st.x = THREE.MathUtils.damp(st.x, tx, 18, dt);
          st.z = THREE.MathUtils.damp(st.z, tz, 18, dt);
          let diff = c.angle - st.angle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          st.angle += diff * (1 - Math.exp(-18 * dt));
          st.alive = c.alive;
        }

        rig.root.position.set(st.x, 0, st.z);
        rig.root.rotation.y = -st.angle;

        const isFocused = c.id === focusedIdRef.current;
        rig.focusRing.visible = isFocused && c.alive;

        const prevSpd = carPrevSpeed.get(c.id) ?? c.speed;
        const isBraking = c.alive && prevSpd - c.speed > 4;
        carPrevSpeed.set(c.id, c.speed);

        rig.brakeMaterial.emissiveIntensity = isBraking ? 2.6 : 0.7;
        rig.flameMesh.visible = c.alive && c.speed > 250 && Math.random() < 0.45;

        const bodyMat = rig.bodyMesh.material as THREE.MeshPhysicalMaterial;
        bodyMat.opacity = c.alive ? 1 : 0.55;
        bodyMat.transparent = !c.alive;

        // Wheel spin + front steering angle
        const spin = c.alive ? c.speed * WORLD_SCALE * dt * 4.2 : 0;
        for (const w of rig.wheelMeshes) {
          w.rotation.z -= spin;
        }
        let slip = c.velAngle - c.angle;
        while (slip > Math.PI) slip -= Math.PI * 2;
        while (slip < -Math.PI) slip += Math.PI * 2;
        const steer = THREE.MathUtils.clamp(slip * 0.65, -0.36, 0.36);
        for (const pv of rig.frontWheelPivots) {
          pv.rotation.y = steer;
        }
      }

      // Focused car sensor rays
      let rayCar = cars.find((c) => c.id === focusedIdRef.current && c.alive);
      if (!rayCar) {
        rayCar = [...cars].filter((c) => c.alive).sort((a, b) => b.fitness - a.fitness)[0];
      }
      if (showSensorsRef.current && rayCar && rayCar.alive) {
        sensorLine.visible = true;
        const st = carInterp.get(rayCar.id);
        const ox = st ? st.x : to3DX(rayCar.x, track.width);
        const oz = st ? st.z : to3DZ(rayCar.y, track.height);
        const baseAng = st ? st.angle : rayCar.angle;
        const attr = sensorGeo.attributes.position as THREE.BufferAttribute;
        for (let r = 0; r < 5; r++) {
          const dist3D = rayCar.rays[r] * MAX_SENSOR_RANGE * WORLD_SCALE;
          const a = baseAng + RAY_ANGLES[r];
          attr.setXYZ(r * 2, ox, 0.38, oz);
          attr.setXYZ(r * 2 + 1, ox + Math.cos(a) * dist3D, 0.38, oz + Math.sin(a) * dist3D);
        }
        attr.needsUpdate = true;
      } else {
        sensorLine.visible = false;
      }

      // Rain animation
      if (rainPoints) {
        const attr = rainPoints.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < attr.count; i++) {
          let y = attr.getY(i) - 24 * dt;
          if (y < 0) y = 24;
          attr.setY(i, y);
        }
        attr.needsUpdate = true;
      }

      // Smooth damped camera tracking
      if (camModeRef.current === 'chase') {
        const target = rayCar || cars[0];
        if (target) {
          const st = carInterp.get(target.id);
          const cx = st ? st.x : to3DX(target.x, track.width);
          const cz = st ? st.z : to3DZ(target.y, track.height);
          const ang = st ? st.angle : target.angle;

          const backDist = 7.4;
          const heightOffset = 3.6;
          _camGoal.set(
            cx - Math.cos(ang) * backDist,
            heightOffset,
            cz - Math.sin(ang) * backDist
          );
          _targetGoal.set(cx + Math.cos(ang) * 3.5, 0.45, cz + Math.sin(ang) * 3.5);

          camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoal.x, 6.5, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoal.y, 6.5, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoal.z, 6.5, dt);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetGoal.x, 9, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetGoal.y, 9, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetGoal.z, 9, dt);

          const speedFov = 54 + Math.min(10, (target.speed / 320) * 10);
          if (Math.abs(camera.fov - speedFov) > 0.15) {
            camera.fov = THREE.MathUtils.damp(camera.fov, speedFov, 5, dt);
            camera.updateProjectionMatrix();
          }
          controls.enabled = false;
          camera.lookAt(controls.target);
        }
      } else {
        controls.enabled = true;
        if (Math.abs(camera.fov - 52) > 0.15) {
          camera.fov = THREE.MathUtils.damp(camera.fov, 52, 6, dt);
          camera.updateProjectionMatrix();
        }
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
      disposeThreeHierarchy(scene);
      shadowTex.dispose();
      asphaltTex.dispose();
      envRT?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [track, weather, carsMeta, carsRef]);

  return (
    <div className="relative flex-1 w-full min-h-[360px] bg-[#06080D] rounded-xl border border-[#243044] overflow-hidden select-none">
      {/* Contenedor aislado exclusivamente para WebGL */}
      <div
        ref={mountRef}
        aria-label="Vista 3D en vivo del circuito con 10 coches GT autónomos"
        className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing"
      />

      {/* Barra inferior compacta sin backdrop-filter sobre WebGL */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5 px-2.5 py-1.5 bg-[#0B0F19]/95 border border-[#243044] rounded-lg shadow-lg max-w-[94%] overflow-x-auto">
        <button
          type="button"
          aria-pressed={camMode === 'chase'}
          onClick={() => setCamMode('chase')}
          className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
            camMode === 'chase'
              ? 'bg-cyan-400 text-slate-950 font-bold'
              : 'text-slate-200 hover:text-white'
          }`}
        >
          <Video className="w-3.5 h-3.5" aria-hidden="true" />
          Seguimiento
        </button>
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
          Clic en coche para enfocar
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
