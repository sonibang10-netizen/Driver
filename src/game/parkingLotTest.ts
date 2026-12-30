import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QualityTier } from './aaaEnvironment';
import {
  createBakedBayLightPoolTexture,
  createCastConcretePBR,
  createClearanceSignTexture,
  createCorrugatedMetalPBR,
  createElectricalPanelTexture,
  createHazardStripeTexture,
  createParkingDeckPBR,
  createParkingProbeEnvMap,
  createStructuralSteelPBR,
  ParkingTimeOfDay,
  PBRMapSet,
} from './parkingTextures';
import { ObstacleBox } from './zombieSystem';

export interface ParkingBulletHitBox {
  centerX: number;
  centerY: number;
  centerZ: number;
  halfW: number;
  halfH: number;
  halfD: number;
  kind: 'metal' | 'concrete';
}

export interface ParkingRaycastResult {
  t: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  kind: 'metal' | 'concrete';
}

/** Normalize geometry attributes so `mergeGeometries` succeeds cleanly with zero mismatches. */
function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Keep strictly position, normal, uv for clean uniform merging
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
 * High-detail, ultra-optimized Industrial Steel & Concrete Parking Pavilion ("Parkiran Tes Grafik"):
 * - Static geometry merged per material (~11 draw calls total instead of ~75+!)
 * - Dedicated local Reflection Probe (PMREM cubemap) with overhead LED softboxes & column silhouettes
 * - Full procedural PBR maps (sRGB Albedo, Sobel Normal, Roughness contrast)
 * - Rainwater puddles ONLY on the parking concrete deck reflecting LEDs & sky
 * - Complete solid ObstacleBox coverage on ALL 6 pillars, full-span rear guardrails, right steel wall & bollards
 * - Zero-cost single-canvas baked floor light pools + smart 1-light dusk/night budget
 */
export class ParkingLotTest {
  public readonly group = new THREE.Group();
  public readonly obstacles: ObstacleBox[] = [];
  private readonly hitBoxes: ParkingBulletHitBox[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly probeEnvByTod: Partial<Record<ParkingTimeOfDay, THREE.Texture>> = {};
  private readonly envBoundMaterials: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> = [];
  private readonly shadowCasters: THREE.Object3D[] = [];

  private readonly bakedPoolMat: THREE.MeshBasicMaterial;
  private readonly lampDiffuserMat: THREE.MeshStandardMaterial;
  private readonly floorDeckMat: THREE.MeshStandardMaterial;
  private readonly structuralSteelMat: THREE.MeshStandardMaterial;
  private readonly corrugatedMat: THREE.MeshStandardMaterial;
  private readonly chromeMat: THREE.MeshStandardMaterial;
  private readonly mirrorMat: THREE.MeshStandardMaterial;
  private readonly concreteMat: THREE.MeshStandardMaterial;
  private readonly bayLight: THREE.PointLight;

  private readonly renderer: THREE.WebGLRenderer;
  private timeOfDay: ParkingTimeOfDay = 'sunset';
  private qualityTier: QualityTier = 'medium';

  // Pavilion footprint (right side of range, facing spawn at (0,0,6), clear of shooting boards & zombie spawn band)
  private readonly centerX = 12.6;
  private readonly centerZ = -2.2;
  private readonly deckW = 15.6;
  private readonly deckD = 8.8;
  private readonly roofH = 4.35;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    tier: QualityTier,
    maxAniso: number
  ) {
    this.renderer = renderer;
    this.qualityTier = tier;
    const aniso = Math.max(1, Math.min(tier === 'low' ? 1 : 4, maxAniso));

    const colXs = [this.centerX - 6.8, this.centerX, this.centerX + 6.8];
    const colZs = [this.centerZ - 3.6, this.centerZ + 3.6];
    const lampXs = [this.centerX - 4.2, this.centerX, this.centerX + 4.2];
    const lampZs = [this.centerZ - 1.65, this.centerZ + 1.65];

    const pillarUVs: Array<{ u: number; v: number }> = [];
    for (const cx of colXs) {
      for (const cz of colZs) {
        pillarUVs.push({
          u: (cx - (this.centerX - this.deckW * 0.5)) / this.deckW,
          v: (cz - (this.centerZ - this.deckD * 0.5)) / this.deckD,
        });
      }
    }
    const lampUVs: Array<{ u: number; v: number }> = [];
    for (const lx of lampXs) {
      for (const lz of lampZs) {
        lampUVs.push({
          u: (lx - (this.centerX - this.deckW * 0.5)) / this.deckW,
          v: (lz - (this.centerZ - this.deckD * 0.5)) / this.deckD,
        });
      }
    }

    // 1. Local Reflection Probe (PMREM cubemap)
    const initialProbe = this.ensureProbeEnv('sunset');

    // 2. Procedural PBR Textures
    const steelMaps: PBRMapSet = createStructuralSteelPBR(aniso);
    const corrugatedMaps: PBRMapSet = createCorrugatedMetalPBR(aniso, 5, 2);
    const roofMaps: PBRMapSet = createCorrugatedMetalPBR(aniso, 8, 4);
    const concreteMaps: PBRMapSet = createCastConcretePBR(aniso);
    const deckMaps: PBRMapSet = createParkingDeckPBR(aniso, pillarUVs);
    const hazardTex = createHazardStripeTexture(aniso);
    const bakedPoolTex = createBakedBayLightPoolTexture(lampUVs);
    const clearanceTex = createClearanceSignTexture(aniso);
    const panelTex = createElectricalPanelTexture(aniso);

    this.textures.push(
      steelMaps.map,
      steelMaps.normalMap,
      steelMaps.roughnessMap,
      corrugatedMaps.map,
      corrugatedMaps.normalMap,
      corrugatedMaps.roughnessMap,
      roofMaps.map,
      roofMaps.normalMap,
      roofMaps.roughnessMap,
      concreteMaps.map,
      concreteMaps.normalMap,
      concreteMaps.roughnessMap,
      deckMaps.map,
      deckMaps.normalMap,
      deckMaps.roughnessMap,
      hazardTex,
      bakedPoolTex,
      clearanceTex,
      panelTex
    );

    // 3. Shared PBR Materials
    this.structuralSteelMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: steelMaps.map,
      normalMap: steelMaps.normalMap,
      normalScale: new THREE.Vector2(1.18, 1.18),
      roughnessMap: steelMaps.roughnessMap,
      roughness: 0.92,
      metalness: 0.91,
      envMap: initialProbe,
      envMapIntensity: 1.62,
    });
    this.corrugatedMat = new THREE.MeshStandardMaterial({
      color: 0xe8eff6,
      map: corrugatedMaps.map,
      normalMap: corrugatedMaps.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: corrugatedMaps.roughnessMap,
      roughness: 0.95,
      metalness: 0.87,
      envMap: initialProbe,
      envMapIntensity: 1.52,
    });
    const roofMetalMat = new THREE.MeshStandardMaterial({
      color: 0xc6d0da,
      map: roofMaps.map,
      normalMap: roofMaps.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: roofMaps.roughnessMap,
      roughness: 0.95,
      metalness: 0.84,
      envMap: initialProbe,
      envMapIntensity: 1.38,
      side: THREE.DoubleSide,
    });
    this.chromeMat = new THREE.MeshStandardMaterial({
      color: 0xf2f6fb,
      metalness: 0.98,
      roughness: 0.13,
      envMap: initialProbe,
      envMapIntensity: 1.92,
    });
    this.mirrorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 1.0,
      roughness: 0.04,
      envMap: initialProbe,
      envMapIntensity: 2.1,
    });
    this.concreteMat = new THREE.MeshStandardMaterial({
      color: 0xeae8e3,
      map: concreteMaps.map,
      normalMap: concreteMaps.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: concreteMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      envMap: initialProbe,
      envMapIntensity: 0.44,
    });
    this.floorDeckMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: deckMaps.map,
      normalMap: deckMaps.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: deckMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.16,
      envMap: initialProbe,
      envMapIntensity: 1.48,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: hazardTex,
      roughness: 0.42,
      metalness: 0.24,
      envMap: initialProbe,
      envMapIntensity: 0.62,
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x1d1f24,
      roughness: 0.88,
      metalness: 0.05,
    });
    const lampBodyMat = new THREE.MeshStandardMaterial({
      color: 0x2c333c,
      metalness: 0.86,
      roughness: 0.34,
      envMap: initialProbe,
      envMapIntensity: 1.3,
    });
    this.lampDiffuserMat = new THREE.MeshStandardMaterial({
      color: 0xf4f9ff,
      emissive: new THREE.Color(0xdceeff),
      emissiveIntensity: 2.0,
      roughness: 0.22,
      metalness: 0.0,
    });
    const clearanceMat = new THREE.MeshStandardMaterial({
      map: clearanceTex,
      roughness: 0.40,
      metalness: 0.32,
      envMap: initialProbe,
      envMapIntensity: 0.72,
    });
    const panelDoorMat = new THREE.MeshStandardMaterial({
      map: panelTex,
      roughness: 0.36,
      metalness: 0.68,
      envMap: initialProbe,
      envMapIntensity: 1.15,
    });
    this.bakedPoolMat = new THREE.MeshBasicMaterial({
      map: bakedPoolTex,
      color: 0xd6ebff,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    this.envBoundMaterials.push(
      this.structuralSteelMat,
      this.corrugatedMat,
      roofMetalMat,
      this.chromeMat,
      this.mirrorMat,
      this.concreteMat,
      this.floorDeckMat,
      hazardMat,
      lampBodyMat,
      clearanceMat,
      panelDoorMat
    );
    this.materials.push(
      ...this.envBoundMaterials,
      rubberMat,
      this.lampDiffuserMat,
      this.bakedPoolMat
    );

    // Reusable prototype geometries for static batching (disposed immediately after merge!)
    const protos: THREE.BufferGeometry[] = [];
    const trackProto = <T extends THREE.BufferGeometry>(g: T): T => {
      protos.push(g);
      return g;
    };
    const batch = new StaticBatchBuilder();

    // 4. Parking Deck Concrete Slab (1 mesh, puddles & painted bays P-01..P-04!)
    const deckGeo = new THREE.BoxGeometry(this.deckW, 0.08, this.deckD);
    this.geometries.push(deckGeo);
    const deckMesh = new THREE.Mesh(deckGeo, this.floorDeckMat);
    deckMesh.position.set(this.centerX, -0.015, this.centerZ); // top surface y = +0.025
    deckMesh.receiveShadow = true;
    deckMesh.matrixAutoUpdate = false;
    deckMesh.updateMatrix();
    this.group.add(deckMesh);

    // Single non-overlapping baked LED floor light-pool overlay (replaces 6 overlapping planes!)
    const poolGeo = new THREE.PlaneGeometry(this.deckW, this.deckD);
    poolGeo.rotateX(-Math.PI / 2);
    this.geometries.push(poolGeo);
    const poolMesh = new THREE.Mesh(poolGeo, this.bakedPoolMat);
    poolMesh.position.set(this.centerX, 0.032, this.centerZ);
    poolMesh.matrixAutoUpdate = false;
    poolMesh.updateMatrix();
    this.group.add(poolMesh);

    // Concrete rear continuous safety curb + chamfered top edge
    batch.add('concrete', trackProto(new THREE.BoxGeometry(this.deckW, 0.16, 0.36)), this.centerX, 0.095, this.centerZ - this.deckD * 0.5 + 0.22);
    batch.add('concrete', trackProto(new THREE.BoxGeometry(this.deckW, 0.04, 0.28)), this.centerX, 0.185, this.centerZ - this.deckD * 0.5 + 0.22);

    // 5. Six Composite Concrete + Steel I-Beam H-Columns (with gusset plates, web stiffeners & bolted base flanges!)
    const plinthGeo = trackProto(new THREE.BoxGeometry(0.68, 0.38, 0.68));
    const plinthCapGeo = trackProto(new THREE.BoxGeometry(0.58, 0.06, 0.58));
    const guardGeo = trackProto(new THREE.BoxGeometry(0.54, 0.48, 0.54));
    const concShaftGeo = trackProto(new THREE.BoxGeometry(0.46, 0.96, 0.46));
    const flangePlateGeo = trackProto(new THREE.BoxGeometry(0.52, 0.065, 0.52));
    const webGeo = trackProto(new THREE.BoxGeometry(0.055, 2.52, 0.32));
    const iFlangeGeo = trackProto(new THREE.BoxGeometry(0.32, 2.52, 0.055));
    const stiffenerGeo = trackProto(new THREE.BoxGeometry(0.29, 0.035, 0.28));
    const gussetGeo = trackProto(new THREE.BoxGeometry(0.04, 0.24, 0.14));
    const capPlateGeo = trackProto(new THREE.BoxGeometry(0.54, 0.08, 0.54));
    const boltGeo = trackProto(new THREE.CylinderGeometry(0.022, 0.022, 0.048, 6));

    for (const cx of colXs) {
      for (const cz of colZs) {
        const y0 = 0.025;
        batch.add('concrete', plinthGeo, cx, y0 + 0.19, cz);
        batch.add('concrete', plinthCapGeo, cx, y0 + 0.41, cz);
        batch.add('hazard', guardGeo, cx, y0 + 0.68, cz);
        batch.add('concrete', concShaftGeo, cx, y0 + 1.40, cz);
        batch.add('steel', flangePlateGeo, cx, y0 + 1.91, cz);

        // Exposed structural steel I-beam upper column
        batch.add('steel', webGeo, cx, y0 + 3.19, cz);
        batch.add('steel', iFlangeGeo, cx, y0 + 3.19, cz - 0.145);
        batch.add('steel', iFlangeGeo, cx, y0 + 3.19, cz + 0.145);

        // Horizontal web stiffener plates (authentic industrial column detail!)
        for (const sy of [2.45, 3.22, 3.95]) {
          batch.add('steel', stiffenerGeo, cx, y0 + sy, cz);
        }
        // Triangular-style steel gusset brackets anchoring flange plate to column web
        for (const gz of [-0.15, 0.15]) {
          batch.add('steel', gussetGeo, cx, y0 + 2.04, cz + gz, gz > 0 ? -0.35 : 0.35, 0, 0);
        }
        batch.add('steel', capPlateGeo, cx, y0 + 4.46, cz);

        // 4 gleaming chrome hex anchor bolts per column flange
        for (const bx of [-0.20, 0.20]) {
          for (const bz of [-0.20, 0.20]) {
            batch.add('chrome', boltGeo, cx + bx, y0 + 1.96, cz + bz);
          }
        }

        // Solid collision & bullet hit boxes per pillar
        this.obstacles.push({
          centerX: cx,
          centerZ: cz,
          halfW: 0.36,
          halfD: 0.36,
        });
        this.hitBoxes.push(
          {
            centerX: cx,
            centerY: 0.94,
            centerZ: cz,
            halfW: 0.33,
            halfH: 0.94,
            halfD: 0.33,
            kind: 'concrete',
          },
          {
            centerX: cx,
            centerY: 3.19,
            centerZ: cz,
            halfW: 0.18,
            halfH: 1.28,
            halfD: 0.18,
            kind: 'metal',
          }
        );
      }
    }

    // 6. Overhead Structural Steel I-Beam Truss, Splice Plates & Corrugated Canopy Roof
    const mainWebGeo = trackProto(new THREE.BoxGeometry(this.deckW + 0.5, 0.30, 0.07));
    const mainFlangeGeo = trackProto(new THREE.BoxGeometry(this.deckW + 0.5, 0.055, 0.28));
    const splicePlateGeo = trackProto(new THREE.BoxGeometry(0.46, 0.24, 0.11));
    const crossBeamGeo = trackProto(new THREE.BoxGeometry(0.16, 0.26, this.deckD + 0.6));
    const purlinGeo = trackProto(new THREE.BoxGeometry(this.deckW + 0.5, 0.09, 0.09));
    const braceGeo = trackProto(new THREE.BoxGeometry(0.08, 0.08, 1.38));
    const fasciaGeo = trackProto(new THREE.BoxGeometry(this.deckW + 0.96, 0.26, 0.08));
    const fasciaSideGeo = trackProto(new THREE.BoxGeometry(0.08, 0.26, this.deckD + 1.06));

    for (const bz of colZs) {
      batch.add('steel', mainWebGeo, this.centerX, this.roofH + 0.25, bz);
      batch.add('steel', mainFlangeGeo, this.centerX, this.roofH + 0.11, bz);
      batch.add('steel', mainFlangeGeo, this.centerX, this.roofH + 0.40, bz);
      // Mid-span bolted steel splice plates
      for (const sx of [this.centerX - 3.4, this.centerX + 3.4]) {
        batch.add('steel', splicePlateGeo, sx, this.roofH + 0.25, bz);
      }
    }
    const rafterXs = [
      colXs[0],
      (colXs[0] + colXs[1]) * 0.5,
      colXs[1],
      (colXs[1] + colXs[2]) * 0.5,
      colXs[2],
    ];
    for (const rx of rafterXs) {
      batch.add('steel', crossBeamGeo, rx, this.roofH + 0.48, this.centerZ);
    }
    for (const pzOffset of [-2.4, 0, 2.4]) {
      batch.add('steel', purlinGeo, this.centerX, this.roofH + 0.58, this.centerZ + pzOffset);
    }
    for (const cx of colXs) {
      for (const cz of colZs) {
        const dir = cz < this.centerZ ? 1 : -1;
        batch.add('steel', braceGeo, cx, this.roofH - 0.16, cz + dir * 0.52, dir * 0.72, 0, 0);
      }
    }
    for (const fz of [this.centerZ - (this.deckD + 1.0) * 0.5, this.centerZ + (this.deckD + 1.0) * 0.5]) {
      batch.add('steel', fasciaGeo, this.centerX, this.roofH + 0.62, fz);
    }
    for (const fx of [this.centerX - (this.deckW + 0.9) * 0.5, this.centerX + (this.deckW + 0.9) * 0.5]) {
      batch.add('steel', fasciaSideGeo, fx, this.roofH + 0.62, this.centerZ);
    }

    // Corrugated roof sheet (separate mesh so UV scale stays crisp!)
    const roofGeo = new THREE.BoxGeometry(this.deckW + 0.9, 0.07, this.deckD + 1.0);
    this.geometries.push(roofGeo);
    const roofMesh = new THREE.Mesh(roofGeo, roofMetalMat);
    roofMesh.position.set(this.centerX, this.roofH + 0.67, this.centerZ);
    roofMesh.receiveShadow = true;
    roofMesh.matrixAutoUpdate = false;
    roofMesh.updateMatrix();
    this.shadowCasters.push(roofMesh);
    this.group.add(roofMesh);

    // 7. Overhead Height-Clearance Parking Bar (`PARKIRAN • MAX 2.4M`) suspended at the front entry!
    const hangerGeo = trackProto(new THREE.CylinderGeometry(0.018, 0.018, 0.92, 8));
    const frontBeamZ = colZs[1] + 0.28;
    for (const hx of [this.centerX - 4.2, this.centerX + 4.2]) {
      batch.add('chrome', hangerGeo, hx, this.roofH - 0.36, frontBeamZ);
    }
    const signGeo = new THREE.BoxGeometry(9.2, 0.52, 0.08);
    this.geometries.push(signGeo);
    const signMesh = new THREE.Mesh(signGeo, clearanceMat);
    signMesh.position.set(this.centerX, this.roofH - 0.96, frontBeamZ);
    signMesh.matrixAutoUpdate = false;
    signMesh.updateMatrix();
    this.group.add(signMesh);

    // 8. Far-Right Corrugated Building Steel Wall + Framed Steel Roller Shutter Door + Electrical Panel + Bent Conduit
    const wallX = this.centerX + this.deckW * 0.5 - 0.25;
    const wallGeo = new THREE.BoxGeometry(0.14, 3.8, this.deckD - 0.9);
    this.geometries.push(wallGeo);
    const steelWall = new THREE.Mesh(wallGeo, this.corrugatedMat);
    steelWall.position.set(wallX, 2.02, this.centerZ);
    steelWall.receiveShadow = true;
    steelWall.matrixAutoUpdate = false;
    steelWall.updateMatrix();
    this.shadowCasters.push(steelWall);
    this.group.add(steelWall);

    batch.add('concrete', trackProto(new THREE.BoxGeometry(0.30, 0.34, this.deckD - 0.8)), wallX, 0.19, this.centerZ);
    batch.add('steel', trackProto(new THREE.BoxGeometry(0.24, 0.14, this.deckD - 0.8)), wallX, 3.96, this.centerZ);
    // Horizontal structural steel wall girt rails & corner posts framing the corrugated wall
    batch.add('steel', trackProto(new THREE.BoxGeometry(0.20, 0.10, this.deckD - 0.8)), wallX - 0.04, 1.95, this.centerZ);
    // Recessed roller shutter door frame & guide tracks centered on the inner face of the wall
    batch.add('steel', trackProto(new THREE.BoxGeometry(0.18, 0.28, 3.2)), wallX - 0.10, 3.12, this.centerZ + 1.15);
    batch.add('steel', trackProto(new THREE.BoxGeometry(0.12, 2.86, 0.12)), wallX - 0.09, 1.66, this.centerZ - 0.42);
    batch.add('steel', trackProto(new THREE.BoxGeometry(0.12, 2.86, 0.12)), wallX - 0.09, 1.66, this.centerZ + 2.72);
    batch.add('chrome', trackProto(new THREE.CylinderGeometry(0.018, 0.018, 0.56, 8)), wallX - 0.15, 0.86, this.centerZ + 1.15, Math.PI / 2, 0, 0);

    // Detailed Electrical Fuse Box with warning decal door + latch + curved chrome conduit pipe (`TubeGeometry`!)
    batch.add('steel', trackProto(new THREE.BoxGeometry(0.22, 0.92, 0.64)), wallX - 0.19, 1.56, this.centerZ - 1.55);
    const doorGeo = new THREE.PlaneGeometry(0.62, 0.90);
    doorGeo.rotateY(-Math.PI / 2);
    this.geometries.push(doorGeo);
    const doorMesh = new THREE.Mesh(doorGeo, panelDoorMat);
    doorMesh.position.set(wallX - 0.305, 1.56, this.centerZ - 1.55);
    doorMesh.matrixAutoUpdate = false;
    doorMesh.updateMatrix();
    this.group.add(doorMesh);
    batch.add('chrome', trackProto(new THREE.BoxGeometry(0.03, 0.14, 0.035)), wallX - 0.315, 1.56, this.centerZ - 1.32);

    const conduitCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(wallX - 0.16, 2.02, this.centerZ - 1.55),
      new THREE.Vector3(wallX - 0.16, 3.85, this.centerZ - 1.55),
      new THREE.Vector3(wallX - 0.24, 4.18, this.centerZ - 1.55),
      new THREE.Vector3(wallX - 0.65, 4.26, this.centerZ - 1.55),
    ]);
    batch.add('chrome', trackProto(new THREE.TubeGeometry(conduitCurve, 14, 0.024, 8, false)), 0, 0, 0);

    // Galvanized rain gutter downspout pipe along rear-right corner
    batch.add('chrome', trackProto(new THREE.CylinderGeometry(0.065, 0.065, this.roofH + 0.35, 10)), wallX - 0.12, (this.roofH + 0.35) * 0.5 + 0.02, colZs[0] + 0.34);

    // Wall collision & bullet hit box
    this.obstacles.push({
      centerX: wallX,
      centerZ: this.centerZ,
      halfW: 0.26,
      halfD: (this.deckD - 0.7) * 0.5,
    });
    this.hitBoxes.push({
      centerX: wallX,
      centerY: 2.02,
      centerZ: this.centerZ,
      halfW: 0.16,
      halfH: 1.92,
      halfD: (this.deckD - 0.8) * 0.5,
      kind: 'metal',
    });

    // 9. Realistic Brushed Stainless Chrome Perimeter Guardrails (with curved bent elbows, bolted footplates & SOLID ObstacleBoxes!)
    const railZ = colZs[0];
    const railPostGeo = trackProto(new THREE.CylinderGeometry(0.036, 0.036, 1.00, 12));
    const railFootGeo = trackProto(new THREE.BoxGeometry(0.18, 0.028, 0.18));
    const railCollarGeo = trackProto(new THREE.CylinderGeometry(0.046, 0.046, 0.06, 10));
    const railBandGeo = trackProto(new THREE.CylinderGeometry(0.033, 0.033, 0.55, 10));
    railBandGeo.rotateZ(Math.PI / 2);

    const baySegments: Array<[number, number]> = [
      [colXs[0] + 0.26, colXs[1] - 0.26],
      [colXs[1] + 0.26, colXs[2] - 0.26],
    ];
    for (const [xStart, xEnd] of baySegments) {
      const span = xEnd - xStart;
      const midX = (xStart + xEnd) * 0.5;
      const rElbow = 0.14;
      const topY = 1.04;

      // Precision factory-straight top horizontal pipe + vertical end legs + crisp 90-degree bent elbows (NO spline overshoot!)
      const topBarLen = Math.max(0.2, span - rElbow * 2);
      const topBar = trackProto(new THREE.CylinderGeometry(0.030, 0.030, topBarLen, 10));
      topBar.rotateZ(Math.PI / 2);
      batch.add('chrome', topBar, midX, topY, railZ);

      const endLegLen = topY - rElbow - 0.04;
      const endLeg = trackProto(new THREE.CylinderGeometry(0.030, 0.030, endLegLen, 10));
      batch.add('chrome', endLeg, xStart, 0.04 + endLegLen * 0.5, railZ);
      batch.add('chrome', endLeg, xEnd, 0.04 + endLegLen * 0.5, railZ);

      const elbowGeo = trackProto(new THREE.TorusGeometry(rElbow, 0.030, 8, 10, Math.PI * 0.5));
      // Left elbow curves from -X/+Y up to +X/top
      batch.add('chrome', elbowGeo, xStart + rElbow, topY - rElbow, railZ, 0, 0, Math.PI * 0.5);
      // Right elbow curves from top to +X/down
      batch.add('chrome', elbowGeo, xEnd - rElbow, topY - rElbow, railZ, 0, 0, 0);

      // Bolted footplates at end legs
      batch.add('steel', railFootGeo, xStart, 0.04, railZ);
      batch.add('steel', railFootGeo, xEnd, 0.04, railZ);

      // Lower mid-rail bar + yellow reflective warning sleeves
      const midBar = trackProto(new THREE.CylinderGeometry(0.026, 0.026, span, 10));
      midBar.rotateZ(Math.PI / 2);
      batch.add('chrome', midBar, midX, 0.56, railZ);
      batch.add('hazard', railBandGeo, midX - span * 0.24, 0.56, railZ);
      batch.add('hazard', railBandGeo, midX + span * 0.24, 0.56, railZ);

      // Intermediate vertical posts with steel footplates, anchor bolts & joint collars
      for (let i = 1; i <= 2; i++) {
        const px = THREE.MathUtils.lerp(xStart, xEnd, i / 3);
        batch.add('chrome', railPostGeo, px, 0.54, railZ);
        batch.add('steel', railFootGeo, px, 0.04, railZ);
        batch.add('steel', railCollarGeo, px, 0.56, railZ);
        batch.add('steel', railCollarGeo, px, 1.04, railZ);
        for (const bx of [-0.06, 0.06]) {
          for (const bz of [-0.06, 0.06]) {
            batch.add('chrome', boltGeo, px + bx, 0.055, railZ + bz, 0, 0, 0, 0.65, 0.65, 0.65);
          }
        }
      }

      // SOLID FULL-SPAN OBSTACLE BOX so zombies & player can NEVER clip through the guardrail!
      this.obstacles.push({
        centerX: midX,
        centerZ: railZ,
        halfW: span * 0.5 + 0.12,
        halfD: 0.18,
      });
      this.hitBoxes.push({
        centerX: midX,
        centerY: 0.56,
        centerZ: railZ,
        halfW: span * 0.5,
        halfH: 0.52,
        halfD: 0.08,
        kind: 'metal',
      });
    }

    // 10. Convex Chrome Safety Parking Mirror mounted on the Front-Left Column (curved bracket!)
    const mirrorX = colXs[0] + 0.34;
    const mirrorY = 2.75;
    const mirrorZ = colZs[1] - 0.32;
    const mirrorGroup = new THREE.Group();
    mirrorGroup.position.set(mirrorX, mirrorY, mirrorZ);
    mirrorGroup.rotation.y = Math.PI * 0.24;

    const mirrorHoodGeo = new THREE.CylinderGeometry(0.41, 0.41, 0.14, 20);
    mirrorHoodGeo.rotateX(Math.PI / 2);
    const mirrorLensGeo = new THREE.SphereGeometry(0.45, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.32);
    mirrorLensGeo.rotateX(Math.PI / 2);
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.38, -0.06, -0.08),
      new THREE.Vector3(-0.22, 0.0, -0.05),
      new THREE.Vector3(0.0, 0.0, -0.04),
    ]);
    const mirrorArmGeo = new THREE.TubeGeometry(armCurve, 10, 0.026, 8, false);
    this.geometries.push(mirrorHoodGeo, mirrorLensGeo, mirrorArmGeo);

    mirrorGroup.add(new THREE.Mesh(mirrorHoodGeo, hazardMat));
    const mirrorLens = new THREE.Mesh(mirrorLensGeo, this.mirrorMat);
    mirrorLens.position.z = -0.35;
    mirrorGroup.add(mirrorLens);
    mirrorGroup.add(new THREE.Mesh(mirrorArmGeo, this.chromeMat));
    mirrorGroup.matrixAutoUpdate = false;
    mirrorGroup.updateMatrix();
    this.group.add(mirrorGroup);

    // 11. Realistic Safety Bollards (bolted base plate + hazard cylinder + chrome dome + SOLID ObstacleBox!) & Wheel Stops
    const bollardBaseGeo = trackProto(new THREE.CylinderGeometry(0.16, 0.16, 0.028, 12));
    const bollardCylGeo = trackProto(new THREE.CylinderGeometry(0.088, 0.092, 0.88, 12));
    const bollardCapGeo = trackProto(new THREE.SphereGeometry(0.091, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55));
    const bollardRingGeo = trackProto(new THREE.CylinderGeometry(0.094, 0.094, 0.05, 12));
    const wheelStopGeo = trackProto(new THREE.BoxGeometry(1.75, 0.13, 0.19));
    const stopStripeGeo = trackProto(new THREE.BoxGeometry(0.32, 0.135, 0.20));

    const bollardCoords: Array<[number, number]> = [
      [colXs[0] - 0.55, colZs[1] + 0.18],
      [colXs[0] + 0.55, colZs[1] + 0.18],
      [colXs[1] - 0.55, colZs[1] + 0.18],
      [colXs[1] + 0.55, colZs[1] + 0.18],
      [colXs[2] - 0.55, colZs[1] + 0.18],
    ];
    for (const [bx, bz] of bollardCoords) {
      batch.add('steel', bollardBaseGeo, bx, 0.038, bz);
      batch.add('hazard', bollardCylGeo, bx, 0.48, bz);
      batch.add('chrome', bollardRingGeo, bx, 0.78, bz);
      batch.add('chrome', bollardCapGeo, bx, 0.91, bz);

      this.obstacles.push({
        centerX: bx,
        centerZ: bz,
        halfW: 0.16,
        halfD: 0.16,
      });
      this.hitBoxes.push({
        centerX: bx,
        centerY: 0.48,
        centerZ: bz,
        halfW: 0.11,
        halfH: 0.46,
        halfD: 0.11,
        kind: 'metal',
      });
    }

    const innerPadW = this.deckW - 1.58;
    for (let b = 0; b < 4; b++) {
      const bx = this.centerX - this.deckW * 0.5 + 0.79 + ((b + 0.5) / 4) * innerPadW;
      const bz = this.centerZ - this.deckD * 0.5 + 1.55;
      batch.add('rubber', wheelStopGeo, bx, 0.09, bz);
      batch.add('hazard', stopStripeGeo, bx - 0.52, 0.092, bz);
      batch.add('hazard', stopStripeGeo, bx + 0.52, 0.092, bz);
    }

    // 12. Suspended Industrial Twin-Tube LED Fixtures hung on thin drop rods from roof rafters!
    const lampHousingGeo = trackProto(new THREE.BoxGeometry(1.78, 0.08, 0.28));
    const lampTubeGeo = trackProto(new THREE.CylinderGeometry(0.022, 0.022, 1.62, 8));
    lampTubeGeo.rotateZ(Math.PI / 2);
    const dropRodGeo = trackProto(new THREE.CylinderGeometry(0.012, 0.012, 0.54, 6));

    for (const lx of lampXs) {
      for (const lz of lampZs) {
        const ly = this.roofH - 0.06;
        batch.add('lampBody', lampHousingGeo, lx, ly + 0.04, lz);
        batch.add('lampTube', lampTubeGeo, lx, ly - 0.01, lz - 0.06);
        batch.add('lampTube', lampTubeGeo, lx, ly - 0.01, lz + 0.06);
        batch.add('chrome', dropRodGeo, lx - 0.65, ly + 0.34, lz);
        batch.add('chrome', dropRodGeo, lx + 0.65, ly + 0.34, lz);
      }
    }

    // Flush merged static meshes (cuts ~75 draw calls down to 7!)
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
    addMerged('concrete', this.concreteMat, true, true);
    addMerged('steel', this.structuralSteelMat, true, true);
    addMerged('chrome', this.chromeMat, false, false);
    addMerged('hazard', hazardMat, true, true);
    addMerged('rubber', rubberMat, true, false);
    addMerged('lampBody', lampBodyMat, false, false);
    addMerged('lampTube', this.lampDiffuserMat, false, false);

    // Clean up temporary prototype geometries
    for (const p of protos) p.dispose();

    // 13. Single smart dynamic PointLight (active ONLY on Medium/High during Sunset/Night -> huge FPS win across the whole scene!)
    this.bayLight = new THREE.PointLight(0xdceeff, 16, 20, 2);
    this.bayLight.position.set(this.centerX, this.roofH - 0.45, this.centerZ);
    this.group.add(this.bayLight);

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

  public setQualityTier(tier: QualityTier, shadowsActive: boolean) {
    this.qualityTier = tier;
    for (const obj of this.shadowCasters) {
      obj.castShadow = shadowsActive;
    }
    this.updateBayLight();
  }

  public applyTimeOfDay(mode: ParkingTimeOfDay) {
    this.timeOfDay = mode;
    const probe = this.ensureProbeEnv(mode);
    for (const mat of this.envBoundMaterials) {
      mat.envMap = probe;
      mat.needsUpdate = true;
    }

    if (mode === 'night') {
      this.lampDiffuserMat.emissiveIntensity = 3.2;
      this.structuralSteelMat.envMapIntensity = 1.68;
      this.corrugatedMat.envMapIntensity = 1.56;
      this.chromeMat.envMapIntensity = 2.08;
      this.mirrorMat.envMapIntensity = 2.28;
      this.floorDeckMat.envMapIntensity = 1.65;
      this.concreteMat.envMapIntensity = 0.40;
      this.bakedPoolMat.opacity = 0.42;
      this.bakedPoolMat.color.setHex(0xcbe4ff);
    } else if (mode === 'noon') {
      this.lampDiffuserMat.emissiveIntensity = 0.9;
      this.structuralSteelMat.envMapIntensity = 1.62;
      this.corrugatedMat.envMapIntensity = 1.52;
      this.chromeMat.envMapIntensity = 1.92;
      this.mirrorMat.envMapIntensity = 2.15;
      this.floorDeckMat.envMapIntensity = 1.38;
      this.concreteMat.envMapIntensity = 0.48;
      this.bakedPoolMat.opacity = 0.14;
      this.bakedPoolMat.color.setHex(0xeaf4ff);
    } else if (mode === 'morning') {
      this.lampDiffuserMat.emissiveIntensity = 1.05;
      this.structuralSteelMat.envMapIntensity = 1.60;
      this.corrugatedMat.envMapIntensity = 1.52;
      this.chromeMat.envMapIntensity = 1.94;
      this.mirrorMat.envMapIntensity = 2.15;
      this.floorDeckMat.envMapIntensity = 1.42;
      this.concreteMat.envMapIntensity = 0.46;
      this.bakedPoolMat.opacity = 0.18;
      this.bakedPoolMat.color.setHex(0xedf5ff);
    } else {
      this.lampDiffuserMat.emissiveIntensity = 2.05;
      this.structuralSteelMat.envMapIntensity = 1.72;
      this.corrugatedMat.envMapIntensity = 1.60;
      this.chromeMat.envMapIntensity = 2.0;
      this.mirrorMat.envMapIntensity = 2.22;
      this.floorDeckMat.envMapIntensity = 1.55;
      this.concreteMat.envMapIntensity = 0.45;
      this.bakedPoolMat.opacity = 0.28;
      this.bakedPoolMat.color.setHex(0xd6ebff);
    }
    this.updateBayLight();
  }

  private updateBayLight() {
    const isNight = this.timeOfDay === 'night';
    const isSunset = this.timeOfDay === 'sunset';
    // Keep visible=true permanently so Three.js never recompiles shaders on lighting/quality switch
    this.bayLight.visible = true;
    if (this.qualityTier === 'low' || (!isNight && !isSunset)) {
      this.bayLight.intensity = 0;
    } else {
      this.bayLight.intensity = isNight ? 28 : 16;
    }
  }

  /** Zero-GC ray vs AABB slab test so bullets spark off steel beams/bollards/guardrails/wall & dust off concrete pillars. */
  public raycast(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number
  ): ParkingRaycastResult | null {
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
