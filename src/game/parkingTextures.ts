import * as THREE from 'three';

export type ParkingTimeOfDay = 'morning' | 'noon' | 'sunset' | 'night';

export interface PBRMapSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/** Deterministic fast hash noise (0..1) for crisp repeatable procedural textures. */
function hash2(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** Smooth tileable value noise (wraps cleanly modulo `period`). */
function tileableNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Convert a heightfield buffer [0..1] into a crisp tangent-space Normal Map canvas. */
function buildNormalFromHeight(
  height: Float32Array,
  size: number,
  strength: number,
  wrap = true
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sample = (x: number, y: number): number => {
    const sx = wrap ? ((x % size) + size) % size : Math.max(0, Math.min(size - 1, x));
    const sy = wrap ? ((y % size) + size) % size : Math.max(0, Math.min(size - 1, y));
    return height[sy * size + sx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Sobel 3x3 gradient for razor-sharp rivets, ribs, brush strokes & concrete pores
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  aniso: number,
  repeatX = 1,
  repeatY = 1,
  wrap = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.max(1, aniso);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1. Structural Brushed/Weathered Dark Building Steel (I-beams, trusses, plates)
 * Key realism trick: dramatic roughness breakup (bare worn edges = glossy 0.18,
 * dust/oxide patches = matte 0.62) + crisp riveted seams in the Normal Map.
 */
export function createStructuralSteelPBR(aniso: number): PBRMapSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    // Vertical brushed grain factor
    const streakBase = tileableNoise(0.5, ny * 64, 64, 11);
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const brush = tileableNoise(nx * 160, ny * 18, 160, 3) * 0.55 + streakBase * 0.45;
      const wear = tileableNoise(nx * 6, ny * 6, 6, 21);
      const grime = tileableNoise(nx * 14, ny * 14, 14, 47);

      // Subtle vertical steel plate weld line down the middle & horizontal stiffener seam
      const seamX = Math.abs(x - size / 2) < 3 ? 1 - Math.abs(x - size / 2) / 3 : 0;
      const seamY = y < 4 || y > size - 4 ? 1 : 0;
      const edgeWear = seamX * 0.7 + seamY * 0.5;

      // Crisp rivet grid near seams
      let rivet = 0;
      const nearSeamX = Math.abs(x - (size / 2 - 22)) < 9 || Math.abs(x - (size / 2 + 22)) < 9;
      if (nearSeamX) {
        const ry = ((y + 16) % 64) - 32;
        const rx = x < size / 2 ? x - (size / 2 - 22) : x - (size / 2 + 22);
        const dist = Math.sqrt(rx * rx + ry * ry);
        if (dist < 6.5) {
          rivet = Math.sqrt(Math.max(0, 1 - (dist / 6.5) * (dist / 6.5)));
        }
      }

      // Base industrial gunmetal steel (#3a424d) with subtle warm rust specks near dust
      const rustMask = Math.max(0, (grime - 0.74) * 3.0) * (1 - rivet * 0.8);
      const baseLum = 56 + brush * 18 + (wear > 0.62 ? (wear - 0.62) * 58 : 0) + rivet * 28;
      let r = baseLum * 0.90 + rustMask * 56;
      let g = baseLum * 0.96 + rustMask * 20;
      let b = baseLum * 1.07 - rustMask * 16;

      // Darken inside seam crevice for fake-baked AO depth
      const ao = 1 - seamX * 0.34 - (1 - Math.min(1, grime * 1.45)) * 0.14;
      r *= ao;
      g *= ao;
      b *= ao;
      // Subtle shiny silver chamfer on scratched edges
      if (edgeWear > 0.35 && wear > 0.45) {
        r += 24;
        g += 26;
        b += 28;
      }

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(r)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      cImg.data[p + 3] = 255;

      // Roughness: polished bare steel = 0.20 (51), dust/rust = 0.66 (168)
      const roughVal = Math.max(
        0.16,
        Math.min(
          0.74,
          0.34 - (wear > 0.58 ? (wear - 0.58) * 0.42 : 0) - rivet * 0.12 + rustMask * 0.36 + (0.5 - brush) * 0.10
        )
      );
      const rv = Math.round(roughVal * 255);
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = 0.5 + brush * 0.08 + rivet * 0.42 - seamX * 0.28 + grime * 0.06;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalFromHeight(height, size, 3.2, true);

  return {
    map: finalizeTexture(colorCanvas, true, aniso, 1, 2, true),
    normalMap: finalizeTexture(normalCanvas, false, aniso, 1, 2, true),
    roughnessMap: finalizeTexture(roughCanvas, false, aniso, 1, 2, true),
  };
}

/**
 * 2. Corrugated Galvanized Metal Sheet (roof soffit & right utility shutter wall)
 * Deep crisp metallic ribs that catch sunlight & overhead LED strips dramatically.
 */
export function createCorrugatedMetalPBR(aniso: number, repeatX = 4, repeatY = 2): PBRMapSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);
  const ribs = 12;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      // Crisp trapezoidal industrial sheet rib profile
      const wave = Math.sin(nx * Math.PI * 2 * ribs);
      const trap = Math.max(-1, Math.min(1, wave * 1.45));
      const ribH = trap * 0.5 + 0.5;

      // Galvanized zinc spangle & faint weathering
      const grain = tileableNoise(nx * 96, ny * 96, 96, 7);
      const streak = tileableNoise(nx * 24, ny * 6, 24, 33);
      const dirtBottom = Math.pow(ny, 2.2) * 0.35; // baked subtle bottom dirt gradient

      // AO darkening in rib valleys
      const ao = 0.72 + ribH * 0.28 - dirtBottom * 0.38;
      const base = (132 + grain * 22 + streak * 16) * ao;

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(base * 0.94)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(base * 0.98)));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(base * 1.04)));
      cImg.data[p + 3] = 255;

      // Peaks catch bright gleaming reflections (0.20), valleys slightly rougher (0.48)
      const roughVal = Math.max(0.18, Math.min(0.72, 0.44 - ribH * 0.20 + dirtBottom * 0.36 + (grain - 0.5) * 0.14));
      const rv = Math.round(roughVal * 255);
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = ribH * 0.85 + grain * 0.08 + streak * 0.05;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalFromHeight(height, size, 4.8, true);

  return {
    map: finalizeTexture(colorCanvas, true, aniso, repeatX, repeatY, true),
    normalMap: finalizeTexture(normalCanvas, false, aniso, repeatX, repeatY, true),
    roughnessMap: finalizeTexture(roughCanvas, false, aniso, repeatX, repeatY, true),
  };
}

/**
 * 3. Architectural Cast Concrete (pillars, curbs, plinths) with baked bottom damp AO.
 */
export function createCastConcretePBR(aniso: number): PBRMapSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    // Baked bottom damp & dirt ambient occlusion (bottom of canvas = floor edge)
    const damp = Math.pow(ny, 3.0);
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const coarse = tileableNoise(nx * 10, ny * 10, 10, 5);
      const mid = tileableNoise(nx * 28, ny * 28, 28, 17);
      const fine = hash2(x, y, 91);

      // Subtle architectural formwork seam & tie-rod dimples
      const seamY = Math.abs((y % 170) - 2) < 2 ? 1 : 0;
      let tieHole = 0;
      const tx = ((x + 64) % 256) - 128;
      const ty = ((y + 85) % 170) - 85;
      const td = Math.sqrt(tx * tx + ty * ty);
      if (td < 5.5) tieHole = 1 - td / 5.5;

      const lum = (132 + (coarse - 0.5) * 32 + (mid - 0.5) * 20 + (fine - 0.5) * 14) * (1 - damp * 0.34 - seamY * 0.22 - tieHole * 0.45);
      cImg.data[p] = Math.max(0, Math.min(255, Math.round(lum * 1.00)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(lum * 0.985)));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(lum * 0.955)));
      cImg.data[p + 3] = 255;

      // Matte concrete (0.86) except damp lower edge (0.48) which catches subtle sky sheen
      const roughVal = Math.max(0.42, Math.min(0.96, 0.88 - damp * 0.38 + (coarse - 0.5) * 0.10 + (fine - 0.5) * 0.08));
      const rv = Math.round(roughVal * 255);
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = 0.5 + coarse * 0.22 + mid * 0.14 + fine * 0.08 - seamY * 0.25 - tieHole * 0.45;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = buildNormalFromHeight(height, size, 2.8, true);

  return {
    map: finalizeTexture(colorCanvas, true, aniso, 1, 1, true),
    normalMap: finalizeTexture(normalCanvas, false, aniso, 1, 1, true),
    roughnessMap: finalizeTexture(roughCanvas, false, aniso, 1, 1, true),
  };
}

/**
 * 4. High-res Parking Deck Slab (1024x1024) with baked AO around pillars/curbs,
 * crisp yellow/white painted stripes, bay labels (P-01..P-04), tire tracks & glossy damp patches!
 */
export function createParkingDeckPBR(
  aniso: number,
  pillarLocalPositions: Array<{ u: number; v: number }>
): PBRMapSet {
  const size = 1024;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const height = new Float32Array(size * size);

  // Base worn asphalt / troweled concrete with unmistakable realistic rainwater puddles ONLY on the parking slab!
  const cImg = ctx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  // Explicit hero puddle pools placed across the bays & driveway so reflections pop immediately!
  const puddles: Array<{ cx: number; cy: number; rx: number; ry: number; seed: number }> = [
    { cx: 0.24, cy: 0.72, rx: 0.14, ry: 0.11, seed: 3.1 },
    { cx: 0.62, cy: 0.68, rx: 0.16, ry: 0.12, seed: 7.4 },
    { cx: 0.44, cy: 0.38, rx: 0.12, ry: 0.09, seed: 11.2 },
    { cx: 0.81, cy: 0.42, rx: 0.09, ry: 0.08, seed: 15.8 },
  ];

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const macro = tileableNoise(nx * 8, ny * 8, 8, 12);
      const warp = tileableNoise(nx * 10, ny * 10, 10, 44) - 0.5;
      const fine = hash2(x, y, 71);
      const grain = (macro - 0.5) * 18 + (fine - 0.5) * 15;

      // Compute organic puddle mask + darkened damp rim
      let pField = 0;
      for (let i = 0; i < puddles.length; i++) {
        const pd = puddles[i];
        const dx = (nx - pd.cx) / pd.rx;
        const dy = (ny - pd.cy) / pd.ry;
        const wob = tileableNoise(nx * 7 + pd.seed, ny * 7, 7, 29 + i) * 0.34 - 0.17;
        const dist = Math.sqrt(dx * dx + dy * dy) + wob + warp * 0.12;
        const val = 1.0 - Math.max(0, Math.min(1, (dist - 0.62) / 0.38));
        if (val > pField) pField = val;
      }
      const isWetCore = Math.max(0, Math.min(1, (pField - 0.38) / 0.24));
      const isDampRim = Math.max(0, Math.min(1, pField * 1.4)) * (1 - isWetCore * 0.35);

      const base = (86 + grain) * (1 - isDampRim * 0.32 - isWetCore * 0.18);

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(base * 0.96)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(base * 0.985)));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(base * 1.04)));
      cImg.data[p + 3] = 255;

      // Matte dry concrete (0.86) vs damp darkened ring (0.36) vs glass-smooth rainwater puddle (0.06)!
      const roughVal = Math.max(
        0.05,
        Math.min(0.94, 0.86 - isDampRim * 0.42 - isWetCore * 0.56 + (macro - 0.5) * 0.10 + (fine - 0.5) * 0.06)
      );
      const rv = Math.round(roughVal * 255);
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      // Mirror-flat inside puddles so LED strip & horizon cubemap reflections stay razor-sharp!
      height[idx] = 0.5 + ((macro - 0.5) * 0.18 + (fine - 0.5) * 0.16) * (1 - isWetCore * 0.96);
    }
  }
  ctx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Subtle concrete expansion joint grid lines
  ctx.strokeStyle = 'rgba(20, 22, 26, 0.55)';
  ctx.lineWidth = 3;
  for (let i = 1; i < 4; i++) {
    const gx = (i / 4) * size;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, size);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, size * 0.56);
  ctx.lineTo(size, size * 0.56);
  ctx.stroke();

  // Tire scuff streaks leading into the 4 parking bays
  const bays = 4;
  for (let b = 0; b < bays; b++) {
    const cx = ((b + 0.5) / bays) * size;
    for (const dx of [-46, 46]) {
      const grad = ctx.createLinearGradient(cx + dx, size * 0.25, cx + dx, size * 0.92);
      grad.addColorStop(0.0, 'rgba(18, 19, 22, 0.0)');
      grad.addColorStop(0.3, 'rgba(18, 19, 22, 0.24)');
      grad.addColorStop(0.85, 'rgba(18, 19, 22, 0.18)');
      grad.addColorStop(1.0, 'rgba(18, 19, 22, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx + dx - 16, size * 0.24, 32, size * 0.68);
    }
  }

  // Sharp painted yellow safety parking bay stripes (also slightly glossy in roughness map!)
  const paintLine = (x1: number, y1: number, x2: number, y2: number, width: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    rCtx.strokeStyle = 'rgb(96, 96, 96)';
    rCtx.lineWidth = width;
    rCtx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    rCtx.stroke();
  };

  const padX = 52;
  const padTop = 96;
  const bayEnd = size * 0.72;
  const innerW = size - padX * 2;
  for (let i = 0; i <= bays; i++) {
    const x = padX + (i / bays) * innerW;
    paintLine(x, padTop, x, bayEnd, 14, '#e6b432');
  }
  paintLine(padX - 7, padTop, size - padX + 7, padTop, 14, '#e6b432');

  ctx.setLineDash([42, 28]);
  paintLine(padX, size * 0.88, size - padX, size * 0.88, 10, '#e4e7ec');
  ctx.setLineDash([]);

  // Crisp stenciled bay numbers P-01 .. P-04
  ctx.font = 'bold 52px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let b = 0; b < bays; b++) {
    const cx = padX + ((b + 0.5) / bays) * innerW;
    ctx.fillStyle = 'rgba(232, 236, 240, 0.86)';
    ctx.fillText(`P-0${b + 1}`, cx, size * 0.54);
    rCtx.font = 'bold 52px ui-sans-serif, system-ui, sans-serif';
    rCtx.textAlign = 'center';
    rCtx.textBaseline = 'middle';
    rCtx.fillStyle = 'rgb(104, 104, 104)';
    rCtx.fillText(`P-0${b + 1}`, cx, size * 0.54);
  }

  // Right-side diagonal yellow hazard hatched no-parking zone near the utility wall
  ctx.save();
  ctx.strokeStyle = 'rgba(228, 174, 42, 0.70)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.rect(size - 48, padTop, 36, bayEnd - padTop);
  ctx.clip();
  for (let y = padTop - 40; y < bayEnd + 60; y += 34) {
    ctx.beginPath();
    ctx.moveTo(size - 60, y);
    ctx.lineTo(size, y - 34);
    ctx.stroke();
  }
  ctx.restore();

  // Baked Ambient Occlusion darkening around every structural pillar base & back edge!
  const edgeGrad = ctx.createLinearGradient(0, 0, 0, 96);
  edgeGrad.addColorStop(0.0, 'rgba(8, 10, 14, 0.58)');
  edgeGrad.addColorStop(1.0, 'rgba(8, 10, 14, 0.0)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, size, 96);

  const rightGrad = ctx.createLinearGradient(size, 0, size - 88, 0);
  rightGrad.addColorStop(0.0, 'rgba(8, 10, 14, 0.62)');
  rightGrad.addColorStop(1.0, 'rgba(8, 10, 14, 0.0)');
  ctx.fillStyle = rightGrad;
  ctx.fillRect(size - 88, 0, 88, size);

  for (const pos of pillarLocalPositions) {
    const px = pos.u * size;
    const py = pos.v * size;
    const ao = ctx.createRadialGradient(px, py, 14, px, py, 86);
    ao.addColorStop(0.0, 'rgba(6, 7, 10, 0.78)');
    ao.addColorStop(0.45, 'rgba(6, 7, 10, 0.36)');
    ao.addColorStop(1.0, 'rgba(6, 7, 10, 0.0)');
    ctx.fillStyle = ao;
    ctx.fillRect(px - 90, py - 90, 180, 180);
  }

  const normalCanvas = buildNormalFromHeight(height, size, 2.2, false);

  return {
    map: finalizeTexture(colorCanvas, true, aniso, 1, 1, false),
    normalMap: finalizeTexture(normalCanvas, false, aniso, 1, 1, false),
    roughnessMap: finalizeTexture(roughCanvas, false, aniso, 1, 1, false),
  };
}

/**
 * 5. Weathered Yellow/Black Hazard Stripes for pillar bumper guards & bollards.
 */
export function createHazardStripeTexture(aniso: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e6ad1e';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#181b20';
  const step = 48;
  for (let i = -size; i < size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + step * 0.5, 0);
    ctx.lineTo(i + step * 0.5 - size, size);
    ctx.lineTo(i - size, size);
    ctx.closePath();
    ctx.fill();
  }

  for (let i = 0; i < 65; i++) {
    const sx = hash2(i, 1, 8) * size;
    const sy = hash2(i, 2, 9) * size;
    ctx.fillStyle = `rgba(38, 36, 34, ${0.12 + hash2(i, 3, 10) * 0.22})`;
    ctx.fillRect(sx, sy, 6 + hash2(i, 4, 11) * 20, 2 + hash2(i, 5, 12) * 5);
  }

  return finalizeTexture(canvas, true, aniso, 1, 1, true);
}

/**
 * 6. SINGLE baked 512x512 LED floor light-pool overlay (1 draw call instead of 6 overlapping planes!).
 */
export function createBakedBayLightPoolTexture(
  lampUVs: Array<{ u: number; v: number }>
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  for (const pos of lampUVs) {
    const px = pos.u * size;
    const py = pos.v * size;
    const g = ctx.createRadialGradient(px, py, 6, px, py, size * 0.24);
    g.addColorStop(0.0, 'rgba(225, 240, 255, 0.72)');
    g.addColorStop(0.35, 'rgba(205, 228, 255, 0.32)');
    g.addColorStop(0.75, 'rgba(180, 210, 245, 0.08)');
    g.addColorStop(1.0, 'rgba(180, 210, 245, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - size * 0.25, py - size * 0.25, size * 0.5, size * 0.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** 7. Crisp industrial overhead height-clearance parking bar texture (`PARKIRAN • MAX 2.4M`). */
export function createClearanceSignTexture(aniso: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e5b226';
  ctx.fillRect(0, 0, w, h);

  // Outer black hazard chevrons on left & right ends
  ctx.fillStyle = '#181a1f';
  for (const baseX of [0, w - 180]) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(baseX, 0, 180, h);
    ctx.clip();
    for (let i = -h; i < 260; i += 48) {
      ctx.beginPath();
      ctx.moveTo(baseX + i, 0);
      ctx.lineTo(baseX + i + 24, 0);
      ctx.lineTo(baseX + i + 24 - h * 0.65, h);
      ctx.lineTo(baseX + i - h * 0.65, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Dark center signboard strip
  ctx.fillStyle = '#161b22';
  ctx.fillRect(192, 12, w - 384, h - 24);
  ctx.strokeStyle = '#f2f5f8';
  ctx.lineWidth = 4;
  ctx.strokeRect(196, 16, w - 392, h - 32);

  // Crisp stenciled text
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 50px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PARKIRAN  •  MAX 2.4M', w * 0.5, h * 0.5 + 2);

  return finalizeTexture(canvas, true, aniso, 1, 1, false);
}

/** 8. Detailed steel electrical junction box front panel with warning label & handle outline. */
export function createElectricalPanelTexture(aniso: number): THREE.CanvasTexture {
  const w = 256;
  const h = 384;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#6c7682';
  ctx.fillRect(0, 0, w, h);

  // Recessed hinged door seam
  ctx.strokeStyle = '#2a3038';
  ctx.lineWidth = 5;
  ctx.strokeRect(16, 16, w - 32, h - 32);

  // Ventilation louvers near bottom
  for (let y = h - 98; y <= h - 42; y += 14) {
    ctx.fillStyle = '#232830';
    ctx.fillRect(48, y, w - 96, 6);
    ctx.fillStyle = '#8b96a3';
    ctx.fillRect(48, y + 6, w - 96, 2);
  }

  // Yellow high-voltage warning triangle decal
  ctx.fillStyle = '#f2bc24';
  ctx.beginPath();
  ctx.moveTo(w * 0.5, 86);
  ctx.lineTo(w * 0.5 - 42, 160);
  ctx.lineTo(w * 0.5 + 42, 160);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#181a1f';
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.fillStyle = '#181a1f';
  ctx.beginPath();
  ctx.moveTo(w * 0.5 + 4, 108);
  ctx.lineTo(w * 0.5 - 10, 134);
  ctx.lineTo(w * 0.5 + 2, 134);
  ctx.lineTo(w * 0.5 - 6, 152);
  ctx.lineTo(w * 0.5 + 12, 126);
  ctx.lineTo(w * 0.5, 126);
  ctx.closePath();
  ctx.fill();

  return finalizeTexture(canvas, true, aniso, 1, 1, false);
}

/**
 * 9. Dedicated Local Reflection Probe (PMREM Cubemap) for the Parking Pavilion!
 * Unlike a pure sky dome envMap, this encodes:
 * - Overhead linear industrial LED tube light strips (crisp stretched highlights on steel I-beams!)
 * - Dark structural ceiling soffit between tubes
 * - Warm/cool outdoor horizon peeking between open columns
 * - Grounded concrete floor bounce below
 * Gives Unreal/Unity-like metallic reflections at ZERO per-frame rendering cost!
 */
const _sharedProbeCache: Partial<Record<ParkingTimeOfDay, THREE.Texture>> = {};

export function createParkingProbeEnvMap(
  renderer: THREE.WebGLRenderer,
  mood: ParkingTimeOfDay
): THREE.Texture {
  const cached = _sharedProbeCache[mood];
  if (cached) return cached;

  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (mood === 'night') {
    grad.addColorStop(0.0, '#10151e'); // dark steel roof soffit
    grad.addColorStop(0.28, '#172030');
    grad.addColorStop(0.45, '#2b4266'); // cool night sky opening
    grad.addColorStop(0.51, '#394f70');
    grad.addColorStop(0.55, '#191d24'); // concrete floor bounce
    grad.addColorStop(1.0, '#0a0d12');
  } else if (mood === 'noon') {
    grad.addColorStop(0.0, '#2a3038'); // shaded soffit under bright sky
    grad.addColorStop(0.24, '#46505c');
    grad.addColorStop(0.42, '#b6d8f6'); // crisp blue sky horizon opening
    grad.addColorStop(0.50, '#eef4fa'); // bright sunlit ground bounce
    grad.addColorStop(0.58, '#585c60');
    grad.addColorStop(1.0, '#232629');
  } else if (mood === 'morning') {
    grad.addColorStop(0.0, '#242b34');
    grad.addColorStop(0.26, '#465260');
    grad.addColorStop(0.43, '#b8d7f0');
    grad.addColorStop(0.50, '#fcf0d8'); // warm morning sun horizon
    grad.addColorStop(0.58, '#5e564a');
    grad.addColorStop(1.0, '#24201c');
  } else {
    // Sunset / golden dusk
    grad.addColorStop(0.0, '#1e2026');
    grad.addColorStop(0.24, '#363640');
    grad.addColorStop(0.42, '#d89b6e'); // golden sunset slit through open bay
    grad.addColorStop(0.50, '#f4be84');
    grad.addColorStop(0.57, '#4c3a2e');
    grad.addColorStop(1.0, '#181412');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Dark vertical steel column silhouettes across the horizon band
  ctx.fillStyle = 'rgba(18, 20, 24, 0.72)';
  for (const cx of [0.06, 0.28, 0.52, 0.76, 0.94]) {
    ctx.fillRect(cx * w - 5, h * 0.16, 10, h * 0.44);
  }

  // Overhead linear industrial LED tube softbox strips
  const ledAlpha = mood === 'night' ? 1.0 : mood === 'sunset' ? 0.92 : 0.72;
  const ledColor = mood === 'night' ? '220, 238, 255' : '240, 248, 255';
  const strips = [
    [0.08, 0.10, 0.18, 0.045],
    [0.34, 0.10, 0.20, 0.045],
    [0.64, 0.10, 0.20, 0.045],
    [0.16, 0.21, 0.16, 0.036],
    [0.48, 0.21, 0.18, 0.036],
    [0.78, 0.21, 0.16, 0.036],
  ];
  for (const [sx, sy, sw, sh] of strips) {
    const halo = ctx.createRadialGradient(
      (sx + sw * 0.5) * w,
      (sy + sh * 0.5) * h,
      1,
      (sx + sw * 0.5) * w,
      (sy + sh * 0.5) * h,
      sw * w * 0.7
    );
    halo.addColorStop(0.0, `rgba(${ledColor}, ${ledAlpha * 0.58})`);
    halo.addColorStop(1.0, `rgba(${ledColor}, 0)`);
    ctx.fillStyle = halo;
    ctx.fillRect(sx * w - 12, sy * h - 9, sw * w + 24, sh * h + 18);

    ctx.fillStyle = `rgba(255, 255, 255, ${ledAlpha})`;
    ctx.fillRect(sx * w, sy * h, sw * w, sh * h);
  }

  // Primary outdoor sun/moon key specular lobe
  const sunX = mood === 'night' ? w * 0.26 : w * 0.70;
  const sunY = mood === 'noon' ? h * 0.34 : h * 0.44;
  const sunR = mood === 'night' ? 16 : 24;
  const sun = ctx.createRadialGradient(sunX, sunY, 1, sunX, sunY, sunR);
  if (mood === 'night') {
    sun.addColorStop(0.0, 'rgba(205, 228, 255, 0.90)');
    sun.addColorStop(1.0, 'rgba(110, 150, 220, 0)');
  } else if (mood === 'sunset') {
    sun.addColorStop(0.0, 'rgba(255, 244, 214, 1.0)');
    sun.addColorStop(0.35, 'rgba(255, 184, 112, 0.62)');
    sun.addColorStop(1.0, 'rgba(255, 140, 80, 0)');
  } else {
    sun.addColorStop(0.0, 'rgba(255, 255, 250, 1.0)');
    sun.addColorStop(0.35, 'rgba(220, 238, 255, 0.58)');
    sun.addColorStop(1.0, 'rgba(190, 220, 255, 0)');
  }
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.mapping = THREE.EquirectangularReflectionMapping;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTex = pmrem.fromEquirectangular(equirect).texture;
  equirect.dispose();
  pmrem.dispose();
  _sharedProbeCache[mood] = envTex;
  return envTex;
}

/**
 * 10. Seamless, lightweight, bright architectural concrete paving texture for the ENTIRE arena floor.
 * Replaces the heavy dark dirt JPG -> faster load, higher FPS, razor-sharp crisp concrete slabs!
 */
export function createWorldConcretePavingTexture(aniso: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const p = (y * size + x) * 4;

      const macro = tileableNoise(nx * 6, ny * 6, 6, 19);
      const mid = tileableNoise(nx * 20, ny * 20, 20, 41);
      const fine = hash2(x, y, 83);

      // Subtle architectural concrete expansion joints (2x2 slabs per tile)
      const seamX = Math.min(x, size - x, Math.abs(x - size * 0.5));
      const seamY = Math.min(y, size - y, Math.abs(y - size * 0.5));
      const joint = seamX < 2 || seamY < 2 ? 0.72 : seamX < 4 || seamY < 4 ? 0.88 : 1.0;

      // Subtle per-slab tonal variation so tiles read crisply without looking noisy
      const slabId = (x >= size * 0.5 ? 1 : 0) + (y >= size * 0.5 ? 2 : 0);
      const slabShift = (slabId === 0 ? 4 : slabId === 1 ? -3 : slabId === 2 ? -2 : 3);

      // Clean bright neutral-warm concrete grey (#b8b9b6) — bright, realistic, zero dark mud!
      const lum = (176 + slabShift + (macro - 0.5) * 20 + (mid - 0.5) * 14 + (fine - 0.5) * 14) * joint;
      d[p] = Math.max(0, Math.min(255, Math.round(lum * 1.005)));
      d[p + 1] = Math.max(0, Math.min(255, Math.round(lum * 1.00)));
      d[p + 2] = Math.max(0, Math.min(255, Math.round(lum * 0.985)));
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return finalizeTexture(canvas, true, aniso, 1, 1, true);
}
