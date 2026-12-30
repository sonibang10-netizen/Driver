import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QualityTier } from './aaaEnvironment';
import {
  createBloodStainDecalTexture,
  createBrokenGlassDecalTexture,
  createBuildingSignTexture,
  createCctvMonitorTexture,
  createCeilingStainDecalTexture,
  createIndonesianPosterTexture,
  createIndoorLightPoolTexture,
  createPlasterWallTexture,
  createScatteredPaperTexture,
  createTerrazzoTilePBR,
  createWallCrackDecalTexture,
  createWallGrimeBandTexture,
} from './districtTextures';
import type { ParkingBulletHitBox, ParkingRaycastResult } from './parkingLotTest';
import {
  createCastConcretePBR,
  createElectricalPanelTexture,
  createHazardStripeTexture,
  createParkingProbeEnvMap,
  createStructuralSteelPBR,
  ParkingTimeOfDay,
} from './parkingTextures';
import type { ObstacleBox } from './zombieSystem';

/** Normalize geometry attributes so `mergeGeometries` succeeds cleanly with zero mismatches. */
function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

class StaticBatchBuilder {
  private readonly buckets = new Map<string, THREE.BufferGeometry[]>();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();

  public add(
    bucketKey: string,
    proto: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1
  ) {
    const g = normalizeForMerge(proto);
    this.tmpEuler.set(rx, ry, rz);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpPos.set(x, y, z);
    this.tmpScale.set(sx, sy, sz);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    g.applyMatrix4(this.tmpMat);
    let list = this.buckets.get(bucketKey);
    if (!list) {
      list = [];
      this.buckets.set(bucketKey, list);
    }
    list.push(g);
  }

  public addBox(
    bucketKey: string,
    unitBox: THREE.BufferGeometry,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) {
    this.add(bucketKey, unitBox, cx, cy, cz, rx, ry, rz, w, h, d);
  }

  public build(
    bucketKey: string,
    material: THREE.Material,
    receiveShadow: boolean,
    outGeos: THREE.BufferGeometry[],
    outShadowCasters?: THREE.Object3D[]
  ): THREE.Mesh | null {
    const list = this.buckets.get(bucketKey);
    if (!list || list.length === 0) return null;
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) return null;
    merged.computeBoundingSphere();
    outGeos.push(merged);
    const mesh = new THREE.Mesh(merged, material);
    mesh.receiveShadow = receiveShadow;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    if (outShadowCasters) outShadowCasters.push(mesh);
    return mesh;
  }
}

/**
 * Lightweight guard checkpoint & gate barrier:
 * - Pos Jaga & Palang Gerbang Masuk — X:[5.2..9.2], Z:[9.0..12.4]
 * - Gate road markings along Z:[7.2..13.6]
 * (Minimarket, Plaza Sentral, and Bengkel removed for maximum performance.)
 */
export class DistrictBuildings {
  public readonly group = new THREE.Group();
  public readonly obstacles: ObstacleBox[] = [];
  private readonly hitBoxes: ParkingBulletHitBox[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly probeEnvByTod: Partial<Record<ParkingTimeOfDay, THREE.Texture>> = {};
  private readonly envBoundMaterials: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> = [];
  private readonly shadowCasters: THREE.Object3D[] = [];

  private readonly renderer: THREE.WebGLRenderer;

  private readonly lampEmissiveMat: THREE.MeshStandardMaterial;
  private readonly lightPoolMat: THREE.MeshBasicMaterial;
  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly steelMat: THREE.MeshStandardMaterial;
  private readonly chromeMat: THREE.MeshStandardMaterial;
  private readonly terrazzoMat: THREE.MeshStandardMaterial;
  private readonly signMaterials: THREE.MeshStandardMaterial[] = [];

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    tier: QualityTier,
    maxAniso: number
  ) {
    this.renderer = renderer;
    const aniso = Math.max(1, Math.min(tier === 'low' ? 1 : 4, maxAniso));

    const trackTex = <T extends THREE.Texture>(t: T): T => {
      this.textures.push(t);
      return t;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.materials.push(m);
      return m;
    };
    const trackEnv = <T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(m: T): T => {
      this.envBoundMaterials.push(m);
      this.materials.push(m);
      return m;
    };

    const initialProbe = this.ensureProbeEnv('sunset');

    // Procedural PBR & Indonesian textures (only what Pos Jaga uses)
    const steelMaps = createStructuralSteelPBR(aniso);
    const concreteMaps = createCastConcretePBR(aniso);
    const hazardTex = trackTex(createHazardStripeTexture(aniso));
    const terrazzoMaps = createTerrazzoTilePBR(aniso, 5, 5);

    const plasterLightTex = trackTex(createPlasterWallTexture(aniso, '#d4d0c8', true, 4, 2));
    const plasterDarkTex = trackTex(createPlasterWallTexture(aniso, '#4b525a', true, 4, 2));
    const panelTex = trackTex(createElectricalPanelTexture(aniso));
    const lightPoolTex = trackTex(createIndoorLightPoolTexture());
    const cctvTex = trackTex(createCctvMonitorTexture(aniso));
    const paperTex = trackTex(createScatteredPaperTexture());
    const bloodTex = trackTex(createBloodStainDecalTexture());
    const glassShardTex = trackTex(createBrokenGlassDecalTexture());
    const wallCrackTex = trackTex(createWallCrackDecalTexture(aniso));
    const grimeBandTex = trackTex(createWallGrimeBandTexture());
    const ceilStainTex = trackTex(createCeilingStainDecalTexture());

    const posterDaruratTex = trackTex(createIndonesianPosterTexture(aniso, 'darurat'));
    const posterJadwalTex = trackTex(createIndonesianPosterTexture(aniso, 'jadwal'));

    this.textures.push(
      steelMaps.map,
      steelMaps.normalMap,
      steelMaps.roughnessMap,
      concreteMaps.map,
      concreteMaps.normalMap,
      concreteMaps.roughnessMap,
      terrazzoMaps.map,
      terrazzoMaps.roughnessMap
    );

    // Core architectural PBR materials
    const concreteMat = trackEnv(
      new THREE.MeshStandardMaterial({
        map: concreteMaps.map,
        normalMap: concreteMaps.normalMap,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: concreteMaps.roughnessMap,
        roughness: 0.9,
        metalness: 0.04,
        color: 0xc2c4c6,
        envMap: initialProbe,
        envMapIntensity: 0.42,
      })
    );
    const plasterLightMat = trackEnv(
      new THREE.MeshStandardMaterial({
        map: plasterLightTex,
        roughness: 0.84,
        metalness: 0.02,
        envMap: initialProbe,
        envMapIntensity: 0.36,
      })
    );
    const slateWallMat = trackEnv(
      new THREE.MeshStandardMaterial({
        map: plasterDarkTex,
        roughness: 0.62,
        metalness: 0.24,
        envMap: initialProbe,
        envMapIntensity: 0.72,
      })
    );
    this.steelMat = trackEnv(
      new THREE.MeshStandardMaterial({
        map: steelMaps.map,
        normalMap: steelMaps.normalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughnessMap: steelMaps.roughnessMap,
        color: 0x3b424a,
        metalness: 0.82,
        roughness: 0.38,
        envMap: initialProbe,
        envMapIntensity: 1.5,
      })
    );
    this.chromeMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: 0xd0d6dd,
        metalness: 0.94,
        roughness: 0.16,
        envMap: initialProbe,
        envMapIntensity: 1.85,
      })
    );
    this.glassMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: 0x9ec0d8,
        metalness: 0.2,
        roughness: 0.08,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
        envMap: initialProbe,
        envMapIntensity: 1.9,
        side: THREE.DoubleSide,
      })
    );
    this.terrazzoMat = trackEnv(
      new THREE.MeshStandardMaterial({
        map: terrazzoMaps.map,
        roughnessMap: terrazzoMaps.roughnessMap,
        roughness: 0.55,
        metalness: 0.04,
        envMap: initialProbe,
        envMapIntensity: 0.58,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );

    const hazardMat = trackMat(new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.58, metalness: 0.22 }));
    const safetyYellowMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6a817, roughness: 0.42, metalness: 0.28 }));
    const accentRedMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xb92b27, roughness: 0.44, metalness: 0.34 }));
    const accentBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1d5b96, roughness: 0.46, metalness: 0.28 }));
    const galonBlueMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: 0x3ba4e6,
        roughness: 0.22,
        metalness: 0.08,
        transparent: true,
        opacity: 0.88,
        envMap: initialProbe,
        envMapIntensity: 1.1,
      })
    );
    const walnutMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x453122, roughness: 0.52, metalness: 0.06 }));
    const leatherDarkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.68, metalness: 0.05 }));
    const ceilingMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd7d9dc, roughness: 0.88, metalness: 0.0 }));
    const barrierWhiteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xeef1f5, roughness: 0.42, metalness: 0.2 }));
    const plasticGreenMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.44, metalness: 0.04 }));

    const roadMarkMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xdcdbd4,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const roadYellowMarkMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe3b12c,
        transparent: true,
        opacity: 0.76,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const paperMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: paperTex,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    const bloodMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: bloodTex,
        transparent: true,
        opacity: 0.76,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    const brokenGlassMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: glassShardTex,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    const wallCrackMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: wallCrackTex,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const grimeBandMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: grimeBandTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const ceilStainMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: ceilStainTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );

    this.lampEmissiveMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf6f9ff,
        emissive: 0xeef6ff,
        emissiveIntensity: 1.9,
        roughness: 0.2,
        metalness: 0.0,
      })
    );
    this.lightPoolMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: lightPoolTex,
        color: 0xfff5e0,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );

    const cctvMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: cctvTex,
        emissiveMap: cctvTex,
        emissive: 0x8ef5d0,
        emissiveIntensity: 0.95,
        roughness: 0.15,
        metalness: 0.1,
      })
    );
    const panelMat = trackMat(new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.56, metalness: 0.36 }));

    const mkPosterMat = (tex: THREE.CanvasTexture) =>
      trackMat(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.04 }));
    const daruratMat = mkPosterMat(posterDaruratTex);
    const jadwalMat = mkPosterMat(posterJadwalTex);

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const unitBevel = new RoundedBoxGeometry(1, 1, 1, 1, 0.06);
    const unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
    const unitPlane = new THREE.PlaneGeometry(1, 1);
    const protos: THREE.BufferGeometry[] = [unitBox, unitBevel, unitCyl, unitPlane];

    const batch = new StaticBatchBuilder();

    const addColliderAndHit = (
      cx: number,
      cy: number,
      cz: number,
      w: number,
      h: number,
      d: number,
      kind: 'metal' | 'concrete',
      blocksMovement: boolean,
      minY?: number,
      maxY?: number
    ) => {
      if (blocksMovement) {
        const obs: ObstacleBox = { centerX: cx, centerZ: cz, halfW: w * 0.5, halfD: d * 0.5 };
        if (minY !== undefined) obs.minY = minY;
        if (maxY !== undefined) obs.maxY = maxY;
        this.obstacles.push(obs);
      }
      this.hitBoxes.push({
        centerX: cx,
        centerY: cy,
        centerZ: cz,
        halfW: w * 0.5,
        halfH: h * 0.5,
        halfD: d * 0.5,
        kind,
      });
    };

    const addBox = (
      bucket: string,
      cx: number,
      cy: number,
      cz: number,
      w: number,
      h: number,
      d: number,
      hitKind?: 'metal' | 'concrete',
      blocksMovement = false,
      rx = 0,
      ry = 0,
      rz = 0,
      minY?: number,
      maxY?: number
    ) => {
      batch.addBox(bucket, unitBox, cx, cy, cz, w, h, d, rx, ry, rz);
      if (hitKind) {
        addColliderAndHit(cx, cy, cz, w, h, d, hitKind, blocksMovement, minY, maxY);
      }
    };

    const addBevel = (
      bucket: string,
      cx: number,
      cy: number,
      cz: number,
      w: number,
      h: number,
      d: number,
      hitKind?: 'metal' | 'concrete',
      blocksMovement = false,
      rx = 0,
      ry = 0,
      rz = 0,
      minY?: number,
      maxY?: number
    ) => {
      batch.addBox(bucket, unitBevel, cx, cy, cz, w, h, d, rx, ry, rz);
      if (hitKind) {
        addColliderAndHit(cx, cy, cz, w, h, d, hitKind, blocksMovement, minY, maxY);
      }
    };

    const addDecal = (bucket: string, cx: number, y: number, cz: number, w: number, d: number, ry = 0) => {
      batch.add(bucket, unitPlane, cx, y, cz, -Math.PI / 2, ry, 0, w, d, 1);
    };

    const addGrimeBand = (cx: number, yBase: number, cz: number, len: number, h: number, ry: number) => {
      batch.add('grimeBand', unitPlane, cx, yBase + h * 0.5, cz, 0, ry, 0, len, h, 1);
    };

    const addWallCrack = (cx: number, yMid: number, cz: number, w: number, h: number, ry: number) => {
      batch.add('wallCrack', unitPlane, cx, yMid, cz, 0, ry, 0, w, h, 1);
    };

    const addCeilingStain = (cx: number, yCeil: number, cz: number, w: number, d: number, ry = 0) => {
      batch.add('ceilStain', unitPlane, cx, yCeil - 0.032, cz, Math.PI / 2, ry, 0, w, d, 1);
    };

    const addSign = (
      title: string,
      subtitle: string,
      bg: string,
      fg: string,
      accent: string,
      cx: number,
      cy: number,
      cz: number,
      w: number,
      h: number,
      ry: number
    ) => {
      const tex = trackTex(createBuildingSignTexture(aniso, title, subtitle, bg, fg, accent));
      const mat = trackMat(
        new THREE.MeshStandardMaterial({
          map: tex,
          emissiveMap: tex,
          emissive: 0xffffff,
          emissiveIntensity: 0.34,
          roughness: 0.38,
          metalness: 0.14,
        })
      );
      this.signMaterials.push(mat);
      const geo = new THREE.PlaneGeometry(w, h);
      this.geometries.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(cx, cy, cz);
      m.rotation.y = ry;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      this.group.add(m);
    };

    const addTexturedPanel = (
      mat: THREE.Material,
      cx: number,
      cy: number,
      cz: number,
      w: number,
      h: number,
      ry: number,
      rz = 0
    ) => {
      const geo = new THREE.PlaneGeometry(w, h);
      this.geometries.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(cx, cy, cz);
      m.rotation.set(0, ry, rz);
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      this.group.add(m);
    };

    const addWindowWallX = (
      bucketWall: string,
      cx: number,
      cz: number,
      lenX: number,
      thickZ: number,
      baseY: number,
      sillOff: number,
      winTopOff: number,
      totalH: number
    ) => {
      addBox(bucketWall, cx, baseY + sillOff * 0.5, cz, lenX, sillOff, thickZ);
      addBox('glass', cx, baseY + (sillOff + winTopOff) * 0.5, cz, lenX - 0.12, winTopOff - sillOff, 0.05);
      addBox(bucketWall, cx, baseY + (winTopOff + totalH) * 0.5, cz, lenX, totalH - winTopOff, thickZ);
      addBox('steel', cx, baseY + sillOff + 0.03, cz, lenX, 0.06, thickZ + 0.02);
      addBox('steel', cx, baseY + winTopOff - 0.03, cz, lenX, 0.06, thickZ + 0.02);
      const mullCount = Math.max(2, Math.round(lenX / 2.0));
      for (let i = 0; i <= mullCount; i++) {
        const mx = cx - lenX * 0.5 + (lenX * i) / mullCount;
        addBox('steel', mx, baseY + (sillOff + winTopOff) * 0.5, cz, 0.07, winTopOff - sillOff, thickZ * 0.7);
      }
      addColliderAndHit(cx, baseY + totalH * 0.5, cz, lenX, totalH, thickZ, 'concrete', true);
    };

    const addWindowWallZ = (
      bucketWall: string,
      cx: number,
      cz: number,
      thickX: number,
      lenZ: number,
      sillH: number,
      winTopH: number,
      totalH: number
    ) => {
      addBox(bucketWall, cx, sillH * 0.5, cz, thickX, sillH, lenZ);
      addBox('glass', cx, (sillH + winTopH) * 0.5, cz, 0.05, winTopH - sillH, lenZ - 0.12);
      addBox(bucketWall, cx, (winTopH + totalH) * 0.5, cz, thickX, totalH - winTopH, lenZ);
      addBox('steel', cx, sillH + 0.03, cz, thickX + 0.02, 0.06, lenZ);
      addBox('steel', cx, winTopH - 0.03, cz, thickX + 0.02, 0.06, lenZ);
      const mullCount = Math.max(2, Math.round(lenZ / 2.0));
      for (let i = 0; i <= mullCount; i++) {
        const mz = cz - lenZ * 0.5 + (lenZ * i) / mullCount;
        addBox('steel', cx, (sillH + winTopH) * 0.5, mz, thickX * 0.7, winTopH - sillH, 0.07);
      }
      addColliderAndHit(cx, totalH * 0.5, cz, thickX, totalH, lenZ, 'concrete', true);
    };

    const addBollard = (x: number, z: number, h = 0.88) => {
      batch.add('yellow', unitCyl, x, h * 0.5, z, 0, 0, 0, 0.16, h, 0.16);
      batch.add('hazard', unitCyl, x, h - 0.16, z, 0, 0, 0, 0.17, 0.18, 0.17);
      batch.add('steel', unitCyl, x, 0.025, z, 0, 0, 0, 0.24, 0.05, 0.24);
      addColliderAndHit(x, h * 0.5, z, 0.22, h, 0.22, 'metal', true);
    };

    const addGalonDispenser = (x: number, yBase: number, z: number) => {
      addBox('barrierWhite', x, yBase + 0.48, z, 0.34, 0.96, 0.34);
      addBox('steel', x, yBase + 0.72, z + 0.16, 0.22, 0.24, 0.05);
      addBox('red', x - 0.06, yBase + 0.72, z + 0.18, 0.04, 0.05, 0.04);
      addBox('blue', x + 0.06, yBase + 0.72, z + 0.18, 0.04, 0.05, 0.04);
      batch.add('galon', unitCyl, x, yBase + 1.15, z, 0, 0, 0, 0.27, 0.38, 0.27);
      batch.add('galon', unitCyl, x, yBase + 1.36, z, 0, 0, 0, 0.16, 0.08, 0.16);
    };

    const addApar = (x: number, yBase: number, z: number) => {
      batch.add('red', unitCyl, x, yBase + 0.28, z, 0, 0, 0, 0.16, 0.52, 0.16);
      batch.add('steel', unitCyl, x, yBase + 0.57, z, 0, 0, 0, 0.08, 0.09, 0.08);
      addBox('steel', x, yBase + 0.62, z + 0.04, 0.14, 0.03, 0.08);
      addBox('hazard', x, yBase + 0.3, z + 0.082, 0.1, 0.14, 0.01);
    };

    const addOfficeChair = (x: number, yBase: number, z: number, ry = 0) => {
      addBevel('leather', x, yBase + 0.23, z, 0.46, 0.08, 0.45, undefined, false, 1.36, ry, 0.22);
      addBevel('leather', x - Math.sin(ry) * 0.24, yBase + 0.24, z - Math.cos(ry) * 0.24, 0.42, 0.52, 0.08, undefined, false, 1.38, ry, 0.22);
      batch.add('chrome', unitCyl, x + Math.sin(ry) * 0.21, yBase + 0.17, z + Math.cos(ry) * 0.21, 1.4, ry, 0.15, 0.06, 0.38, 0.06);
      addBox('steel', x + Math.sin(ry) * 0.38, yBase + 0.24, z + Math.cos(ry) * 0.38, 0.46, 0.035, 0.06, undefined, false, 1.4, ry, 0.15);
      addBox('steel', x + Math.sin(ry) * 0.38, yBase + 0.24, z + Math.cos(ry) * 0.38, 0.06, 0.035, 0.46, undefined, false, 1.4, ry, 0.15);
    };

    const addFirstAidKit = (x: number, yBase: number, z: number, ry = 0) => {
      addBevel('barrierWhite', x, yBase + 0.1, z, 0.38, 0.2, 0.28, undefined, false, 0, ry, 0);
      addBox('red', x, yBase + 0.205, z, 0.16, 0.015, 0.045, undefined, false, 0, ry, 0);
      addBox('red', x, yBase + 0.205, z, 0.045, 0.015, 0.16, undefined, false, 0, ry, 0);
      addBox('steel', x, yBase + 0.12, z + 0.14, 0.14, 0.04, 0.02, undefined, false, 0, ry, 0);
    };

    // =========================================================================
    // 1. POS JAGA & PALANG GERBANG MASUK
    // =========================================================================
    {
      const x0 = 5.2;
      const x1 = 9.2;
      const z0 = 9.0;
      const z1 = 12.4;
      const cx = (x0 + x1) * 0.5;
      const cz = (z0 + z1) * 0.5;
      const h = 2.95;
      const t = 0.18;

      addBox('terrazzo', cx, 0.02, cz, x1 - x0, 0.04, z1 - z0);
      addBox('concrete', cx, 0.012, cz, x1 - x0 + 0.5, 0.024, z1 - z0 + 0.5);

      // North front with WIDE 2.4m doorway X:[6.0..8.4]
      addWindowWallX('plasterLight', 5.6, z0 + t * 0.5, 0.8, t, 0, 1.02, 2.28, h);
      addWindowWallX('plasterLight', 8.8, z0 + t * 0.5, 0.8, t, 0, 1.02, 2.28, h);
      addBox('plasterLight', 7.2, 2.6, z0 + t * 0.5, 2.4, 0.7, t, 'concrete', false);
      addBox('steel', 6.02, 1.12, z0 + t * 0.5, 0.08, 2.24, t + 0.04);
      addBox('steel', 8.38, 1.12, z0 + t * 0.5, 0.08, 2.24, t + 0.04);
      addBox('steel', 7.2, 2.24, z0 + t * 0.5, 2.44, 0.08, t + 0.04);

      addWindowWallX('plasterLight', cx, z1 - t * 0.5, x1 - x0, t, 0, 1.02, 2.28, h);
      addWindowWallZ('plasterLight', x0 + t * 0.5, cz, t, z1 - z0 - 2 * t, 1.02, 2.28, h);
      addWindowWallZ('plasterLight', x1 - t * 0.5, cz, t, z1 - z0 - 2 * t, 1.02, 2.28, h);

      // Blue Satpam exterior stripes — strictly ONLY on solid wall flanks
      addBox('blue', 5.6, 0.42, z0 - 0.015, 0.82, 0.22, 0.025);
      addBox('blue', 8.8, 0.42, z0 - 0.015, 0.82, 0.22, 0.025);
      addBox('blue', cx, 0.42, z1 + 0.015, x1 - x0 + 0.04, 0.22, 0.025);
      addBox('blue', x0 - 0.015, 0.42, cz, 0.025, 0.22, z1 - z0 + 0.04);
      addBox('blue', x1 + 0.015, 0.42, cz, 0.025, 0.22, z1 - z0 + 0.04);

      addBox('slate', cx, h + 0.14, cz, x1 - x0 + 1.1, 0.28, z1 - z0 + 1.1, 'metal', false);
      addBox('ceiling', cx, h - 0.02, cz, x1 - x0 - 0.12, 0.04, z1 - z0 - 0.12);
      addBox('yellow', cx, h + 0.05, z0 - 0.56, x1 - x0 + 1.12, 0.08, 0.04);

      addBox('steel', cx, h - 0.07, cz, 1.8, 0.05, 0.18);
      addBox('lamp', cx, h - 0.1, cz, 1.7, 0.03, 0.12);
      addDecal('lightPool', cx, 0.046, cz, 3.6, 3.2);

      // Guard desk cluttered with beveled CCTV, HT radio, mug, flashlight & Buku Tamu
      addBevel('walnut', 7.2, 0.76, 11.82, 3.12, 0.07, 0.68, 'concrete', true);
      addBox('slate', 5.82, 0.37, 11.82, 0.08, 0.74, 0.62);
      addBox('slate', 8.58, 0.37, 11.82, 0.08, 0.74, 0.62);
      addBox('slate', 7.2, 0.56, 12.06, 2.72, 0.38, 0.05);
      addBevel('steel', 6.85, 1.06, 11.98, 0.88, 0.5, 0.06, undefined, false, 0, 0.08, 0);
      addBox('steel', 6.85, 0.83, 11.94, 0.16, 0.08, 0.14);
      addTexturedPanel(cctvMat, 6.85, 1.06, 11.94, 0.8, 0.42, Math.PI + 0.08);
      addBevel('leather', 6.82, 0.805, 11.68, 0.44, 0.025, 0.15, undefined, false, 0, -0.18, 0);
      addBevel('steel', 7.62, 0.87, 11.82, 0.12, 0.19, 0.08, undefined, false, 0, -0.22, 0);
      batch.add('steel', unitCyl, 7.65, 1.04, 11.82, 0, 0, 0, 0.015, 0.18, 0.015);
      batch.add('steel', unitCyl, 7.86, 0.815, 11.68, 0, 0.6, Math.PI / 2, 0.05, 0.22, 0.05);
      batch.add('barrierWhite', unitCyl, 6.24, 0.84, 11.74, 0, 0, 0, 0.085, 0.1, 0.085);
      addBevel('blue', 8.1, 0.812, 11.7, 0.34, 0.042, 0.24, undefined, false, 0, 0.22, 0);

      addOfficeChair(7.45, 0.04, 10.9, 0.6);
      addDecal('paper', 6.95, 0.048, 10.45, 1.1, 1.1, 0.35);
      addDecal('blood', 7.9, 0.048, 10.2, 0.85, 0.85, 0.9);
      addDecal('brokenGlass', 6.18, 0.049, 9.75, 1.1, 0.95, 0.4);
      addGrimeBand(cx, 0.04, z1 - t - 0.015, x1 - x0 - 0.36, 0.95, Math.PI);
      addGrimeBand(x0 + t + 0.015, 0.04, cz, z1 - z0 - 0.36, 0.95, Math.PI / 2);
      addGrimeBand(x1 - t - 0.015, 0.04, cz, z1 - z0 - 0.36, 0.95, -Math.PI / 2);
      addWallCrack(x1 - t - 0.018, 0.54, 10.55, 0.85, 0.86, -Math.PI / 2);
      addCeilingStain(6.2, h - 0.04, 10.2, 1.4, 1.2, 0.3);

      addGalonDispenser(8.78, 0.04, 10.25);
      addBox('steel', 5.44, 1.48, 10.45, 0.12, 0.72, 0.48);
      addTexturedPanel(panelMat, 5.515, 1.48, 10.45, 0.42, 0.64, Math.PI / 2);
      addTexturedPanel(jadwalMat, 5.41, 1.62, 11.2, 0.48, 0.6, Math.PI / 2, -0.04);
      addTexturedPanel(daruratMat, 8.8, 1.65, z0 - 0.025, 0.48, 0.6, Math.PI, 0.06);
      addApar(5.58, 0.36, 9.52);
      addFirstAidKit(5.78, 0.04, 11.45, 0.35);

      batch.add('plasticGreen', unitCyl, 4.55, 0.18, 9.8, 0, 0.4, Math.PI / 2, 0.36, 0.56, 0.36);

      addSign('POS JAGA', 'KEAMANAN & GERBANG', '#0f2744', '#f8fafc', '#f59e0b', cx, h + 0.16, z0 - 0.57, 2.7, 0.62, Math.PI);
      addSign('POS JAGA', 'CHECKPOINT 01', '#0f2744', '#f8fafc', '#f59e0b', x0 - 0.57, h + 0.16, cz, 2.2, 0.56, -Math.PI / 2);

      addBollard(4.95, 8.75);
      addBollard(9.45, 8.75);
      addBollard(4.95, 12.65);

      addBox('yellow', 9.58, 0.54, 10.4, 0.44, 1.08, 0.42, 'metal', true);
      addBox('slate', 9.58, 1.1, 10.4, 0.48, 0.08, 0.46);
      addBox('red', 9.58, 1.2, 10.4, 0.12, 0.12, 0.12);
      const armLen = 7.4;
      const armAngle = 0.66;
      const segs = 12;
      const segLen = armLen / segs;
      for (let i = 0; i < segs; i++) {
        const dist = (i + 0.5) * segLen;
        const ax = 9.65 + Math.cos(armAngle) * dist;
        const ay = 0.94 + Math.sin(armAngle) * dist;
        batch.add(i % 2 === 0 ? 'red' : 'barrierWhite', unitBox, ax, ay, 10.4, 0, 0, armAngle, segLen, 0.1, 0.07);
      }
      addBox('yellow', 17.5, 0.52, 10.4, 0.16, 1.04, 0.16, 'metal', true);
      addBox('steel', 17.5, 1.08, 10.4, 0.24, 0.1, 0.22);
      addBox('hazard', 13.55, 0.02, 10.4, 7.2, 0.04, 0.42);
    }

    // =========================================================================
    // 2. GATE ROAD MARKINGS
    // =========================================================================
    {
      addDecal('roadYellow', 13.5, 0.012, 7.2, 20.0, 0.16);
      addDecal('roadYellow', 13.5, 0.012, 13.6, 20.0, 0.16);
      for (let rx = 4.0; rx <= 22.0; rx += 3.2) {
        addDecal('roadWhite', rx, 0.012, 10.4, 1.6, 0.14);
      }
    }

    // Flush static batched meshes
    const addMerged = (key: string, mat: THREE.Material, recvShadow: boolean, castShadow: boolean) => {
      const mesh = batch.build(
        key,
        mat,
        recvShadow,
        this.geometries,
        castShadow ? this.shadowCasters : undefined
      );
      if (mesh) this.group.add(mesh);
    };

    addMerged('concrete', concreteMat, true, true);
    addMerged('plasterLight', plasterLightMat, true, true);
    addMerged('slate', slateWallMat, true, true);
    addMerged('steel', this.steelMat, true, true);
    addMerged('chrome', this.chromeMat, false, false);
    addMerged('terrazzo', this.terrazzoMat, true, false);
    addMerged('ceiling', ceilingMat, false, false);
    addMerged('hazard', hazardMat, true, false);
    addMerged('yellow', safetyYellowMat, true, true);
    addMerged('red', accentRedMat, true, true);
    addMerged('blue', accentBlueMat, true, true);
    addMerged('galon', galonBlueMat, false, false);
    addMerged('plasticGreen', plasticGreenMat, true, false);
    addMerged('walnut', walnutMat, true, false);
    addMerged('leather', leatherDarkMat, true, false);
    addMerged('barrierWhite', barrierWhiteMat, true, false);
    addMerged('lamp', this.lampEmissiveMat, false, false);
    addMerged('lightPool', this.lightPoolMat, false, false);
    addMerged('roadWhite', roadMarkMat, false, false);
    addMerged('roadYellow', roadYellowMarkMat, false, false);
    addMerged('paper', paperMat, false, false);
    addMerged('blood', bloodMat, false, false);
    addMerged('brokenGlass', brokenGlassMat, false, false);
    addMerged('wallCrack', wallCrackMat, false, false);
    addMerged('grimeBand', grimeBandMat, false, false);
    addMerged('ceilStain', ceilStainMat, false, false);
    const glassMesh = batch.build('glass', this.glassMat, false, this.geometries);
    if (glassMesh) {
      glassMesh.renderOrder = 2;
      this.group.add(glassMesh);
    }

    for (const p of protos) p.dispose();

    // Minimal instanced debris strictly inside Pos Jaga
    {
      const rand = (seed: number) => {
        const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
        return n - Math.floor(n);
      };
      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();

      const rubbleCount = 8;
      const rubbleGeo = new THREE.DodecahedronGeometry(0.055, 0);
      const rubbleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0.02 }));
      const rubbleMesh = new THREE.InstancedMesh(rubbleGeo, rubbleMat, rubbleCount);
      rubbleMesh.receiveShadow = true;
      rubbleMesh.castShadow = false;
      for (let i = 0; i < rubbleCount; i++) {
        const px = 7.2 + (rand(i * 3.1 + 1) - 0.5) * 1.4;
        const pz = 10.1 + (rand(i * 5.7 + 2) - 0.5) * 1.4;
        const sx = 0.7 + rand(i * 7.3 + 3) * 0.85;
        const sy = 0.45 + rand(i * 9.1 + 4) * 0.5;
        const sz = 0.7 + rand(i * 11.3 + 5) * 0.85;
        dummy.position.set(px, 0.04 + 0.03 * sy, pz);
        dummy.rotation.set(rand(i * 2.1) * 0.6, rand(i * 4.3) * Math.PI * 2, rand(i * 6.7) * 0.6);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        rubbleMesh.setMatrixAt(i, dummy.matrix);
        const shade = 0.44 + rand(i * 13.7) * 0.24;
        tint.setRGB(shade, shade * 0.98, shade * 0.94);
        rubbleMesh.setColorAt(i, tint);
      }
      rubbleMesh.instanceMatrix.needsUpdate = true;
      if (rubbleMesh.instanceColor) rubbleMesh.instanceColor.needsUpdate = true;
      rubbleMesh.computeBoundingSphere();
      this.geometries.push(rubbleGeo);
      this.group.add(rubbleMesh);

      const canColors = [0xdc2626, 0x0284c7, 0x16a34a, 0xf59e0b, 0xe2e8f0, 0x1e293b];
      const canCount = 6;
      const canGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.115, 8);
      const canMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.58 }));
      const canMesh = new THREE.InstancedMesh(canGeo, canMat, canCount);
      canMesh.receiveShadow = true;
      for (let i = 0; i < canCount; i++) {
        const px = 7.2 + (rand(i * 4.9 + 11) - 0.5) * 1.3;
        const pz = 10.4 + (rand(i * 8.3 + 13) - 0.5) * 1.3;
        const upright = rand(i * 2.7 + 17) > 0.72;
        dummy.position.set(px, 0.04 + (upright ? 0.058 : 0.032), pz);
        dummy.rotation.set(upright ? 0 : Math.PI / 2, rand(i * 6.1 + 19) * Math.PI * 2, 0);
        const s = 0.88 + rand(i * 5.3) * 0.24;
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        canMesh.setMatrixAt(i, dummy.matrix);
        tint.setHex(canColors[i % canColors.length]);
        canMesh.setColorAt(i, tint);
      }
      canMesh.instanceMatrix.needsUpdate = true;
      if (canMesh.instanceColor) canMesh.instanceColor.needsUpdate = true;
      canMesh.computeBoundingSphere();
      this.geometries.push(canGeo);
      this.group.add(canMesh);
    }

    scene.add(this.group);
    this.setQualityTier(tier, tier !== 'low');
    this.applyTimeOfDay('sunset');
  }

  private ensureProbeEnv(mode: ParkingTimeOfDay): THREE.Texture {
    const existing = this.probeEnvByTod[mode];
    if (existing) return existing;
    const created = createParkingProbeEnvMap(this.renderer, mode);
    this.probeEnvByTod[mode] = created;
    // Shared cache owned by parkingTextures — do not push to this.textures
    return created;
  }

  public setQualityTier(_tier: QualityTier, shadowsActive: boolean) {
    for (const obj of this.shadowCasters) {
      obj.castShadow = shadowsActive;
    }
  }

  public applyTimeOfDay(mode: ParkingTimeOfDay) {
    const probe = this.ensureProbeEnv(mode);
    for (const mat of this.envBoundMaterials) {
      mat.envMap = probe;
      mat.needsUpdate = true;
    }
    if (mode === 'night') {
      this.lampEmissiveMat.emissiveIntensity = 3.1;
      this.lightPoolMat.opacity = 0.44;
      this.glassMat.envMapIntensity = 1.75;
      this.steelMat.envMapIntensity = 1.62;
      this.chromeMat.envMapIntensity = 1.98;
      this.terrazzoMat.envMapIntensity = 0.65;
      for (const sm of this.signMaterials) sm.emissiveIntensity = 0.85;
    } else if (mode === 'noon' || mode === 'morning') {
      this.lampEmissiveMat.emissiveIntensity = 0.95;
      this.lightPoolMat.opacity = 0.14;
      this.glassMat.envMapIntensity = 1.95;
      this.steelMat.envMapIntensity = 1.5;
      this.chromeMat.envMapIntensity = 1.82;
      this.terrazzoMat.envMapIntensity = 0.52;
      for (const sm of this.signMaterials) sm.emissiveIntensity = 0.22;
    } else {
      this.lampEmissiveMat.emissiveIntensity = 1.95;
      this.lightPoolMat.opacity = 0.28;
      this.glassMat.envMapIntensity = 1.9;
      this.steelMat.envMapIntensity = 1.56;
      this.chromeMat.envMapIntensity = 1.9;
      this.terrazzoMat.envMapIntensity = 0.58;
      for (const sm of this.signMaterials) sm.emissiveIntensity = 0.45;
    }
  }

  public raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): ParkingRaycastResult | null {
    let bestT = maxDist;
    let bestHit: ParkingRaycastResult | null = null;

    for (let i = 0; i < this.hitBoxes.length; i++) {
      const b = this.hitBoxes[i];
      const minX = b.centerX - b.halfW;
      const maxX = b.centerX + b.halfW;
      const minY = b.centerY - b.halfH;
      const maxY = b.centerY + b.halfH;
      const minZ = b.centerZ - b.halfD;
      const maxZ = b.centerZ + b.halfD;

      let tmin = -Infinity;
      let tmax = Infinity;
      let nx = 0;
      let ny = 0;
      let nz = 0;

      if (Math.abs(dir.x) < 1e-6) {
        if (origin.x < minX || origin.x > maxX) continue;
      } else {
        const inv = 1 / dir.x;
        let t1 = (minX - origin.x) * inv;
        let t2 = (maxX - origin.x) * inv;
        let s = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          s = 1;
        }
        if (t1 > tmin) {
          tmin = t1;
          nx = s;
          ny = 0;
          nz = 0;
        }
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }

      if (Math.abs(dir.y) < 1e-6) {
        if (origin.y < minY || origin.y > maxY) continue;
      } else {
        const inv = 1 / dir.y;
        let t1 = (minY - origin.y) * inv;
        let t2 = (maxY - origin.y) * inv;
        let s = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          s = 1;
        }
        if (t1 > tmin) {
          tmin = t1;
          nx = 0;
          ny = s;
          nz = 0;
        }
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }

      if (Math.abs(dir.z) < 1e-6) {
        if (origin.z < minZ || origin.z > maxZ) continue;
      } else {
        const inv = 1 / dir.z;
        let t1 = (minZ - origin.z) * inv;
        let t2 = (maxZ - origin.z) * inv;
        let s = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          s = 1;
        }
        if (t1 > tmin) {
          tmin = t1;
          nx = 0;
          ny = 0;
          nz = s;
        }
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }

      if (tmin >= 0 && tmin < bestT) {
        bestT = tmin;
        bestHit = { t: tmin, normalX: nx, normalY: ny, normalZ: nz, kind: b.kind };
      }
    }
    return bestHit;
  }

  public dispose() {
    for (const t of this.textures) t.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.group.parent?.remove(this.group);
  }
}
