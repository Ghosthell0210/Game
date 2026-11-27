import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CarMeta, ROLE_LABELS, SoldierRole, SquadMeta } from '../../shared/types.ts';

export const WORLD_SCALE = 0.05; // 1600px -> 80m, 1000px -> 50m

export function to3DX(x: number, mapWidth: number): number {
  return (x - mapWidth * 0.5) * WORLD_SCALE;
}

export function to3DZ(y: number, mapHeight: number): number {
  return (y - mapHeight * 0.5) * WORLD_SCALE;
}

export function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function createStudioRenderer(
  container: HTMLElement,
  isSoftwareGl: boolean
): { renderer: THREE.WebGLRenderer; envRT: THREE.WebGLRenderTarget | null; envTex: THREE.Texture | null } {
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  let envRT: THREE.WebGLRenderTarget | null = null;
  let envTex: THREE.Texture | null = null;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envRT = pmrem.fromScene(roomEnv, 0.04);
    envTex = envRT.texture;
    roomEnv.dispose();
    pmrem.dispose();
  } catch {
    envRT = null;
    envTex = null;
  }

  return { renderer, envRT, envTex };
}

export function afterSoftwareDraw(
  renderer: THREE.WebGLRenderer,
  cb: () => void,
  scheduleTimer: (fn: () => void, ms: number) => void
): void {
  try {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (!sync) {
          scheduleTimer(cb, 80);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          scheduleTimer(poll, 5);
        } else {
          gl.deleteSync(sync);
          scheduleTimer(cb, 80);
        }
      };
      scheduleTimer(poll, 5);
      return;
    }
  } catch {
    // fallback if WebGL2 sync not supported
  }
  scheduleTimer(cb, 80);
}

export function createRadialShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAsphaltTexture(isWet: boolean, maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = isWet ? '#182130' : '#232B3A';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 2200; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const bright = Math.random() > 0.5;
    ctx.fillStyle = bright
      ? isWet
        ? 'rgba(148, 197, 255, 0.06)'
        : 'rgba(226, 232, 240, 0.05)'
      : 'rgba(6, 8, 13, 0.22)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

export function createTacticalFloorTexture(isWet: boolean, maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = isWet ? '#0D1522' : '#151D2B';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle concrete grain
  for (let i = 0; i < 2800; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.14)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Expansion slab joints (256x256 quads)
  ctx.strokeStyle = isWet ? 'rgba(30, 58, 95, 0.45)' : 'rgba(71, 85, 105, 0.38)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, 253, 253);
  ctx.strokeRect(257.5, 1.5, 253, 253);
  ctx.strokeRect(1.5, 257.5, 253, 253);
  ctx.strokeRect(257.5, 257.5, 253, 253);

  // Corner anchor rivets
  ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
  for (const sx of [0, 256]) {
    for (const sy of [0, 256]) {
      ctx.fillRect(sx + 10, sy + 10, 5, 5);
      ctx.fillRect(sx + 241, sy + 10, 5, 5);
      ctx.fillRect(sx + 10, sy + 241, 5, 5);
      ctx.fillRect(sx + 241, sy + 241, 5, 5);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

export interface CarRig3D {
  root: THREE.Group;
  bodyMesh: THREE.Mesh;
  wheelMeshes: THREE.Mesh[];
  frontWheelPivots: THREE.Group[];
  brakeMaterial: THREE.MeshStandardMaterial;
  flameMesh: THREE.Mesh;
  focusRing: THREE.Mesh;
  hitbox: THREE.Mesh;
}

/**
 * Builds a composite 10-part GT Racing Car facing +X, bottom at y = 0.
 * Approximate physical dimensions: length ~2.25m, width ~1.05m, height ~0.62m.
 */
export function createGTCar3D(
  meta: CarMeta,
  shadowTex: THREE.Texture
): CarRig3D {
  const root = new THREE.Group();
  root.userData.entityId = meta.index;

  // 1. Contact shadow
  const shadowGeo = new THREE.PlaneGeometry(2.6, 1.45);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
  shadowPlane.position.y = 0.015;
  root.add(shadowPlane);

  // 2. Focus selection ring
  const ringGeo = new THREE.RingGeometry(1.32, 1.48, 36);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  const focusRing = new THREE.Mesh(ringGeo, ringMat);
  focusRing.position.y = 0.025;
  focusRing.visible = false;
  root.add(focusRing);

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.72,
    metalness: 0.25,
  });
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(meta.color),
    roughness: 0.22,
    metalness: 0.68,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(meta.accent),
    roughness: 0.35,
    metalness: 0.55,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x09101d,
    roughness: 0.08,
    metalness: 0.2,
    clearcoat: 1.0,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x111318,
    roughness: 0.9,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.25,
    metalness: 0.9,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfef08a,
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const brakeMaterial = new THREE.MeshStandardMaterial({
    color: 0x7f1d1d,
    emissive: 0x991b1b,
    emissiveIntensity: 0.8,
    roughness: 0.3,
  });

  // 3. Lower carbon splitter & floor pan
  const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.09, 0.98), carbonMat);
  floorMesh.position.set(0.02, 0.12, 0);
  floorMesh.castShadow = true;
  root.add(floorMesh);

  // 4. Sculpted GT body hull (ExtrudeGeometry side silhouette extruded along Z)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-1.02, 0.14);
  hullShape.lineTo(0.98, 0.14);
  hullShape.lineTo(1.12, 0.22);
  hullShape.lineTo(0.98, 0.33);
  hullShape.lineTo(0.45, 0.42);
  hullShape.lineTo(-0.35, 0.44);
  hullShape.lineTo(-0.98, 0.36);
  hullShape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.86,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  hullGeo.translate(0, 0, -0.43);
  const bodyMesh = new THREE.Mesh(hullGeo, paintMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  // 5. Racing twin stripes on hood/deck
  const stripeGeo = new THREE.BoxGeometry(1.9, 0.02, 0.09);
  const s1 = new THREE.Mesh(stripeGeo, accentMat);
  s1.position.set(0.02, 0.43, -0.1);
  const s2 = new THREE.Mesh(stripeGeo, accentMat);
  s2.position.set(0.02, 0.43, 0.1);
  root.add(s1, s2);

  // 6. Aerodynamic glass canopy + driver helmet
  const cabinShape = new THREE.Shape();
  cabinShape.moveTo(-0.48, 0.38);
  cabinShape.lineTo(0.46, 0.38);
  cabinShape.lineTo(0.18, 0.62);
  cabinShape.lineTo(-0.3, 0.62);
  cabinShape.closePath();
  const cabinGeo = new THREE.ExtrudeGeometry(cabinShape, {
    depth: 0.54,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  cabinGeo.translate(0, 0, -0.27);
  const cabinMesh = new THREE.Mesh(cabinGeo, glassMat);
  cabinMesh.castShadow = true;
  root.add(cabinMesh);

  // 7. Rear GT Wing + struts + endplates
  const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 1.04), carbonMat);
  wingBlade.position.set(-0.96, 0.62, 0);
  wingBlade.castShadow = true;
  root.add(wingBlade);

  for (const side of [-0.24, 0.24]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.04), carbonMat);
    strut.position.set(-0.94, 0.48, side);
    root.add(strut);
  }
  for (const endZ of [-0.52, 0.52]) {
    const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.03), accentMat);
    endplate.position.set(-0.96, 0.62, endZ);
    root.add(endplate);
  }

  // 8. 4 Wheels (rear wider, front steerable inside pivots)
  const wheelMeshes: THREE.Mesh[] = [];
  const frontWheelPivots: THREE.Group[] = [];

  const makeWheel = (radius: number, width: number) => {
    const wg = new THREE.Group();
    const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 18);
    tireGeo.rotateX(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    const rimGeo = new THREE.CylinderGeometry(radius * 0.58, radius * 0.58, width + 0.02, 12);
    rimGeo.rotateX(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    wg.add(tire, rim);
    wheelMeshes.push(tire);
    return wg;
  };

  for (const [wx, wz, isFront] of [
    [-0.64, -0.5, false],
    [-0.64, 0.5, false],
    [0.64, -0.48, true],
    [0.64, 0.48, true],
  ] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, isFront ? 0.17 : 0.18, wz);
    pivot.add(makeWheel(isFront ? 0.17 : 0.18, isFront ? 0.14 : 0.17));
    root.add(pivot);
    if (isFront) frontWheelPivots.push(pivot);
  }

  // 9. Headlights + brake taillights + exhaust flame
  for (const side of [-0.3, 0.3]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.16), headlightMat);
    hl.position.set(1.06, 0.24, side);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.2), brakeMaterial);
    tl.position.set(-1.02, 0.3, side);
    root.add(hl, tl);
  }

  const flameGeo = new THREE.ConeGeometry(0.06, 0.35, 8);
  flameGeo.rotateZ(Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
  });
  const flameMesh = new THREE.Mesh(flameGeo, flameMat);
  flameMesh.position.set(-1.18, 0.17, 0);
  flameMesh.visible = false;
  root.add(flameMesh);

  // 10. Invisible simplified hitbox for fast raycasting
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 0.9, 1.3),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitbox.position.y = 0.45;
  hitbox.layers.set(1);
  hitbox.userData.entityId = meta.index;
  root.add(hitbox);

  return {
    root,
    bodyMesh,
    wheelMeshes,
    frontWheelPivots,
    brakeMaterial,
    flameMesh,
    focusRing,
    hitbox,
  };
}

export interface SoldierRig3D {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  weaponPivot: THREE.Group;
  muzzleFlash: THREE.Mesh;
  focusRing: THREE.Mesh;
  healRing: THREE.Mesh;
  hpFill: THREE.Mesh;
  hpBarGroup: THREE.Group;
  flashlightCone: THREE.Mesh | null;
  hitbox: THREE.Mesh;
  aliveMats: { mat: THREE.MeshStandardMaterial; baseColor: number }[];
}

function createSoldierTagTexture(label: string, colorHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 40;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(6, 8, 13, 0.85)';
  ctx.beginPath();
  ctx.roundRect(6, 4, 116, 32, 8);
  ctx.fill();
  ctx.strokeStyle = colorHex;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = '700 18px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#F8FAFC';
  ctx.fillText(label, 64, 21);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a composite 10-part articulated tactical soldier facing +X, bottom at y = 0.
 * Physical height ~1.55m for crisp readability across a 80x50m tactical arena.
 */
export function createSoldier3D(
  id: number,
  team: number,
  role: SoldierRole,
  squad: SquadMeta,
  shadowTex: THREE.Texture,
  isWet: boolean
): SoldierRig3D {
  const root = new THREE.Group();
  root.userData.entityId = id;

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const shadowGeo = new THREE.PlaneGeometry(1.4, 1.4);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowPlane = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  shadowPlane.position.y = 0.015;
  root.add(shadowPlane);

  const focusRing = new THREE.Mesh(
    new THREE.RingGeometry(0.88, 1.04, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide })
  );
  focusRing.position.y = 0.025;
  focusRing.visible = false;
  root.add(focusRing);

  const healRing = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.15, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    })
  );
  healRing.position.y = 0.03;
  healRing.visible = false;
  root.add(healRing);

  const aliveMats: { mat: THREE.MeshStandardMaterial; baseColor: number }[] = [];
  const armorColorHex = new THREE.Color(squad.color).getHex();
  const accentColorHex = new THREE.Color(squad.accent).getHex();

  const armorMat = new THREE.MeshStandardMaterial({
    color: armorColorHex,
    roughness: 0.52,
    metalness: 0.3,
  });
  aliveMats.push({ mat: armorMat, baseColor: armorColorHex });

  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColorHex,
    roughness: 0.38,
    metalness: 0.5,
  });
  aliveMats.push({ mat: accentMat, baseColor: accentColorHex });

  const darkGearMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.85,
    metalness: 0.15,
  });
  const gunMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.35,
    metalness: 0.82,
  });

  // Articulated legs (pivoted at hip y = 0.58)
  const makeLeg = (zOff: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(0, 0.58, zOff);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.44, 0.2), darkGearMat);
    thigh.position.y = -0.22;
    thigh.castShadow = true;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.22), gunMetalMat);
    boot.position.set(0.04, -0.5, 0);
    boot.castShadow = true;
    legPivot.add(thigh, boot);
    return legPivot;
  };
  const legL = makeLeg(-0.15);
  const legR = makeLeg(0.15);
  bodyGroup.add(legL, legR);

  // Torso + ballistic plate carrier
  const torsoWidth = role === 'cqb' ? 0.68 : role === 'sniper' ? 0.54 : 0.6;
  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.64, torsoWidth),
    armorMat
  );
  torso.position.set(0, 0.92, 0);
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyGroup.add(torso);

  const chestPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.42, torsoWidth * 0.72),
    darkGearMat
  );
  chestPlate.position.set(0.01, 0.94, 0);
  bodyGroup.add(chestPlate);

  // CQB heavy pauldrons
  if (role === 'cqb') {
    for (const side of [-0.39, 0.39]) {
      const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.14), accentMat);
      pauldron.position.set(0, 1.12, side);
      pauldron.castShadow = true;
      bodyGroup.add(pauldron);
    }
  }

  // Role backpack / cloak
  if (role === 'medic') {
    const medPack = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.48, 0.42),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6, metalness: 0.1 })
    );
    medPack.position.set(-0.32, 0.95, 0);
    medPack.castShadow = true;
    const crossMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.4,
    });
    const cH = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.22), crossMat);
    cH.position.set(-0.44, 0.95, 0);
    const cV = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.08), crossMat);
    cV.position.set(-0.44, 0.95, 0);
    bodyGroup.add(medPack, cH, cV);
  } else if (role === 'sniper') {
    const cloak = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.76, 0.52), darkGearMat);
    cloak.position.set(-0.27, 0.85, 0);
    cloak.rotation.z = 0.16;
    cloak.castShadow = true;
    bodyGroup.add(cloak);
  } else {
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.42, 0.36), darkGearMat);
    pack.position.set(-0.3, 0.96, 0);
    pack.castShadow = true;
    bodyGroup.add(pack);
    if (role === 'assault') {
      const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.45, 6), accentMat);
      antenna.position.set(-0.32, 1.36, -0.12);
      bodyGroup.add(antenna);
    }
  }

  // Helmet + Visor
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), armorMat);
  helmet.position.set(0.02, 1.4, 0);
  helmet.castShadow = true;
  bodyGroup.add(helmet);

  const visorMat = new THREE.MeshStandardMaterial({
    color: role === 'sniper' ? 0x38bdf8 : 0xe2e8f0,
    emissive: role === 'sniper' ? 0x0284c7 : 0x334155,
    emissiveIntensity: 0.65,
    roughness: 0.15,
    metalness: 0.85,
  });
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.28), visorMat);
  visor.position.set(0.16, 1.39, 0);
  bodyGroup.add(visor);

  // Weapon pivot (right shoulder) + role weapon + muzzle flash
  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0.14, 0.98, 0.22);
  bodyGroup.add(weaponPivot);

  const rArm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.13, 0.13), armorMat);
  rArm.position.set(0.16, -0.02, 0);
  weaponPivot.add(rArm);

  const barrelLen = role === 'sniper' ? 1.15 : role === 'cqb' ? 0.62 : role === 'medic' ? 0.68 : 0.84;
  const gunBody = new THREE.Mesh(new THREE.BoxGeometry(barrelLen, 0.12, 0.09), gunMetalMat);
  gunBody.position.set(0.28 + barrelLen * 0.35, 0.02, -0.05);
  gunBody.castShadow = true;
  weaponPivot.add(gunBody);

  if (role === 'sniper') {
    const scope = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.04, 0.28, 8).rotateZ(Math.PI / 2),
      accentMat
    );
    scope.position.set(0.45, 0.12, -0.05);
    weaponPivot.add(scope);
  } else {
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.06), accentMat);
    mag.position.set(0.45, -0.1, -0.05);
    weaponPivot.add(mag);
  }

  const muzX = 0.3 + barrelLen * 0.85;
  const muzzleFlash = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.16, 0),
    new THREE.MeshBasicMaterial({ color: 0xfef08a })
  );
  muzzleFlash.position.set(muzX, 0.02, -0.05);
  muzzleFlash.scale.set(1.8, 0.8, 0.8);
  muzzleFlash.visible = false;
  weaponPivot.add(muzzleFlash);

  // Optional flashlight cone in wet/night storm
  let flashlightCone: THREE.Mesh | null = null;
  if (isWet) {
    const coneGeo = new THREE.ConeGeometry(1.5, 6.2, 16, 1, true);
    coneGeo.rotateZ(Math.PI / 2);
    coneGeo.translate(3.4, 0, 0);
    flashlightCone = new THREE.Mesh(
      coneGeo,
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.075,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    flashlightCone.position.set(0.35, 0.96, 0.18);
    bodyGroup.add(flashlightCone);
  }

  // Floating HP bar + Unit Tag billboard above head
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(0, 2.05, 0);
  root.add(hpBarGroup);

  const roleCode = ROLE_LABELS[role].short;
  const label = `${squad.code}${(id % 5) + 1}·${roleCode}`;
  const tagTex = createSoldierTagTexture(label, squad.color);
  const tagSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tagTex, transparent: true, depthTest: false })
  );
  tagSprite.position.y = 0.25;
  tagSprite.scale.set(1.35, 0.42, 1);
  hpBarGroup.add(tagSprite);

  const hpBg = new THREE.Mesh(
    new THREE.PlaneGeometry(1.12, 0.12),
    new THREE.MeshBasicMaterial({ color: 0x06080d, side: THREE.DoubleSide })
  );
  const hpFillGeo = new THREE.PlaneGeometry(1.06, 0.08);
  const hpFill = new THREE.Mesh(
    hpFillGeo,
    new THREE.MeshBasicMaterial({ color: armorColorHex, side: THREE.DoubleSide })
  );
  hpFill.position.z = 0.01;
  hpBarGroup.add(hpBg, hpFill);

  // Fast raycasting proxy hitbox
  const hitbox = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.62, 1.8, 10),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitbox.position.y = 0.9;
  hitbox.layers.set(1);
  hitbox.userData.entityId = id;
  root.add(hitbox);

  return {
    root,
    bodyGroup,
    legL,
    legR,
    weaponPivot,
    muzzleFlash,
    focusRing,
    healRing,
    hpFill,
    hpBarGroup,
    flashlightCone,
    hitbox,
    aliveMats,
  };
}

export function disposeThreeHierarchy(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => {
        const std = m as THREE.MeshStandardMaterial;
        std.map?.dispose();
        m.dispose();
      });
    } else if (mat) {
      const std = mat as THREE.MeshStandardMaterial;
      std.map?.dispose();
      mat.dispose();
    }
  });
}
