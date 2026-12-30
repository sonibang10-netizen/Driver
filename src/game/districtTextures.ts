import * as THREE from 'three';
import { PBRMapSet } from './parkingTextures';

function hash2(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function finalize(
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

/** Bright ceramic/terrazzo floor tiles for Pos Jaga (albedo + roughness). */
export function createTerrazzoTilePBR(
  aniso: number,
  repX = 5,
  repY = 5
): Pick<PBRMapSet, 'map' | 'roughnessMap'> {
  const size = 256;
  const [ac, actx] = makeCanvas(size, size);
  const [rc, rctx] = makeCanvas(size, size);

  actx.fillStyle = '#dddad2';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#5c5c5c';
  rctx.fillRect(0, 0, size, size);

  const tiles = 4;
  const step = size / tiles;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const checker = (tx + ty) % 2 === 0;
      const shade = checker ? 224 : 210;
      const drift = Math.floor((hash2(tx, ty, 3.1) - 0.5) * 10);
      actx.fillStyle = `rgb(${shade + drift}, ${shade - 2 + drift}, ${shade - 8 + drift})`;
      actx.fillRect(tx * step + 2, ty * step + 2, step - 4, step - 4);

      const rVal = checker ? 78 : 96;
      rctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rctx.fillRect(tx * step + 2, ty * step + 2, step - 4, step - 4);
    }
  }

  for (let i = 0; i < 650; i++) {
    const x = hash2(i, 1.3, 9.2) * size;
    const y = hash2(i, 4.7, 2.8) * size;
    const r = 0.8 + hash2(i, 7.1, 5.4) * 1.6;
    const tone = hash2(i, 2.9, 6.1);
    actx.fillStyle =
      tone < 0.4 ? 'rgba(135,128,118,0.45)' : tone < 0.75 ? 'rgba(175,168,156,0.42)' : 'rgba(95,98,104,0.35)';
    actx.fillRect(x, y, r, r);
  }

  actx.strokeStyle = 'rgba(110,108,104,0.65)';
  actx.lineWidth = 2.2;
  rctx.strokeStyle = 'rgb(220,220,220)';
  rctx.lineWidth = 3;
  for (let t = 0; t <= tiles; t++) {
    const p = t * step;
    actx.beginPath();
    actx.moveTo(p, 0);
    actx.lineTo(p, size);
    actx.moveTo(0, p);
    actx.lineTo(size, p);
    actx.stroke();

    rctx.beginPath();
    rctx.moveTo(p, 0);
    rctx.lineTo(p, size);
    rctx.moveTo(0, p);
    rctx.lineTo(size, p);
    rctx.stroke();
  }

  return {
    map: finalize(ac, true, aniso, repX, repY),
    roughnessMap: finalize(rc, false, aniso, repX, repY),
  };
}

/** Crisp architectural painted plaster / stucco panel cladding. */
export function createPlasterWallTexture(
  aniso: number,
  baseHex: string,
  panelLines = true,
  repX = 3,
  repY = 1
): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 420; i++) {
    const x = hash2(i, 1.5, 3.7) * size;
    const y = hash2(i, 6.2, 8.1) * size;
    const v = hash2(i, 3.4, 2.2) > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
    ctx.fillStyle = v;
    ctx.fillRect(x, y, 2, 2);
  }

  const grime = ctx.createLinearGradient(0, size * 0.62, 0, size);
  grime.addColorStop(0, 'rgba(0,0,0,0)');
  grime.addColorStop(0.6, 'rgba(32,28,24,0.12)');
  grime.addColorStop(1, 'rgba(20,18,15,0.34)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 0, size, size);

  const topLeak = ctx.createLinearGradient(0, 0, 0, size * 0.34);
  topLeak.addColorStop(0, 'rgba(26,28,22,0.22)');
  topLeak.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topLeak;
  ctx.fillRect(0, 0, size, size * 0.34);

  for (let i = 0; i < 16; i++) {
    const px = hash2(i, 4.1, 7.2) * size;
    const py = hash2(i, 9.3, 1.8) * size;
    const pr = 10 + hash2(i, 2.5, 6.4) * 26;
    const rg = ctx.createRadialGradient(px, py, 2, px, py, pr);
    rg.addColorStop(0, i % 3 === 0 ? 'rgba(58,52,44,0.18)' : 'rgba(92,86,76,0.11)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
  }

  for (let i = 0; i < 5; i++) {
    const lx = hash2(i, 7.7, 3.3) * size;
    const lh = 48 + hash2(i, 1.9, 5.1) * 120;
    const lg = ctx.createLinearGradient(lx, 0, lx, lh);
    lg.addColorStop(0, 'rgba(42,40,32,0.26)');
    lg.addColorStop(1, 'rgba(42,40,32,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(lx, 0, 2 + hash2(i, 6.1, 2.9) * 5, lh);
  }

  ctx.strokeStyle = 'rgba(28,24,20,0.34)';
  ctx.lineWidth = 1.1;
  for (let cIdx = 0; cIdx < 3; cIdx++) {
    let cx = hash2(cIdx, 3.1, 8.8) * size;
    let cy = hash2(cIdx, 5.4, 2.1) * size * 0.65;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (hash2(cIdx, s, 4.4) - 0.5) * 18;
      cy += 8 + hash2(s, cIdx, 9.7) * 16;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  if (panelLines) {
    ctx.strokeStyle = 'rgba(0,0,0,0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, 0);
    ctx.lineTo(size * 0.5, size);
    ctx.moveTo(0, size * 0.5);
    ctx.lineTo(size, size * 0.5);
    ctx.stroke();
  }

  return finalize(c, true, aniso, repX, repY);
}

/** High-contrast crisp architectural signboard texture. */
export function createBuildingSignTexture(
  aniso: number,
  title: string,
  subtitle: string,
  bgHex: string,
  fgHex: string,
  accentHex: string
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 128);

  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.09)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 512, 12);
  ctx.fillRect(0, 116, 512, 12);

  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 18, 492, 92);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fgHex;
  ctx.font = '800 48px system-ui, -apple-system, sans-serif';
  ctx.fillText(title, 256, subtitle ? 54 : 66);

  if (subtitle) {
    ctx.fillStyle = accentHex;
    ctx.font = '700 21px system-ui, -apple-system, sans-serif';
    ctx.fillText(subtitle, 256, 94);
  }

  return finalize(c, true, aniso, 1, 1, false);
}

/** Glowing CCTV security monitor quad-view screen for Pos Jaga guard desk. */
export function createCctvMonitorTexture(aniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 144);
  ctx.fillStyle = '#071512';
  ctx.fillRect(0, 0, 256, 144);

  const cams = ['CAM-01 PARKIR', 'CAM-02 GERBANG', 'CAM-03 UTARA', 'CAM-04 BARAT'];
  for (let q = 0; q < 4; q++) {
    const qx = (q % 2) * 128;
    const qy = Math.floor(q / 2) * 72;
    ctx.fillStyle = q % 2 === 0 ? '#0d2621' : '#0a201b';
    ctx.fillRect(qx + 3, qy + 3, 122, 66);

    ctx.fillStyle = 'rgba(52, 211, 153, 0.14)';
    ctx.fillRect(qx + 10, qy + 36, 46, 26);
    ctx.fillRect(qx + 68, qy + 28, 42, 34);
    ctx.fillStyle = 'rgba(167, 243, 208, 0.78)';
    ctx.font = '700 8px monospace';
    ctx.fillText(cams[q], qx + 8, qy + 13);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(qx + 114, qy + 7, 5, 5);
  }

  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 144);
  ctx.moveTo(0, 72);
  ctx.lineTo(256, 72);
  ctx.stroke();

  return finalize(c, true, aniso, 1, 1, false);
}

/** Soft baked radial indoor light pool (zero dynamic lighting cost!). */
export function createIndoorLightPoolTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 250, 236, 0.55)');
  g.addColorStop(0.42, 'rgba(240, 245, 255, 0.24)');
  g.addColorStop(0.75, 'rgba(220, 232, 248, 0.06)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return finalize(c, true, 1, 1, 1, false);
}

/** Guardhouse emergency notice & duty schedule posters. */
export function createIndonesianPosterTexture(
  aniso: number,
  kind: 'darurat' | 'jadwal'
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 320);

  if (kind === 'darurat') {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 256, 320);
    ctx.fillStyle = '#18181b';
    for (let i = 0; i < 10; i++) {
      ctx.fillRect(i * 32 - 8, 0, 16, 22);
      ctx.fillRect(i * 32 - 8, 298, 16, 22);
    }
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(14, 34, 228, 62);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '900 32px system-ui, sans-serif';
    ctx.fillText('DARURAT', 128, 76);
    ctx.fillStyle = '#111827';
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.fillText('WABAH INFEKSI', 128, 138);
    ctx.font = '700 16px system-ui, sans-serif';
    ctx.fillText('AREA KARANTINA', 128, 168);
    ctx.fillText('JANGAN KELUAR TANPA', 128, 206);
    ctx.fillText('PERLINDUNGAN!', 128, 232);
    ctx.fillStyle = '#991b1b';
    ctx.font = '800 14px monospace';
    ctx.fillText('HOTLINE: 112 / BNPB', 128, 276);
  } else {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 320);
    ctx.fillStyle = '#0f2744';
    ctx.fillRect(0, 0, 256, 56);
    ctx.fillStyle = '#facc15';
    ctx.textAlign = 'center';
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.fillText('JADWAL PIKET SATPAM', 128, 34);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    for (let y = 76; y < 290; y += 34) {
      ctx.beginPath();
      ctx.moveTo(16, y);
      ctx.lineTo(240, y);
      ctx.stroke();
      ctx.fillStyle = '#1e293b';
      ctx.textAlign = 'left';
      ctx.font = '700 12px monospace';
      ctx.fillText(`SHIFT ${Math.floor((y - 42) / 34)}  :  POS-01`, 24, y - 10);
    }
    ctx.fillStyle = '#dc2626';
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ABSEN TERAKHIR: 22:14', 128, 304);
  }

  return finalize(c, true, aniso, 1, 1, false);
}

/** Scattered office papers decal on Pos Jaga floor. */
export function createScatteredPaperTexture(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 6; i++) {
    ctx.save();
    const px = 42 + hash2(i, 2.3, 4.1) * 172;
    const py = 42 + hash2(i, 5.7, 1.9) * 172;
    const ang = (hash2(i, 8.1, 3.2) - 0.5) * 2.4;
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.fillStyle = i % 3 === 0 ? '#e8e2d5' : '#f1f5f9';
    ctx.fillRect(-26, -34, 52, 68);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
    ctx.fillRect(-20, -26, 40, 7);
    ctx.fillStyle = 'rgba(51, 65, 85, 0.25)';
    for (let ly = -12; ly < 26; ly += 6) {
      ctx.fillRect(-20, ly, 36 - (ly % 12), 2);
    }
    ctx.restore();
  }
  return finalize(c, true, 1, 1, 1, false);
}

/** Subtle dried dark crimson outbreak stain decal. */
export function createBloodStainDecalTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 54);
  g.addColorStop(0, 'rgba(66, 12, 12, 0.72)');
  g.addColorStop(0.55, 'rgba(84, 16, 16, 0.42)');
  g.addColorStop(1, 'rgba(60, 10, 10, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 14; i++) {
    const a = hash2(i, 1.4, 7.1) * Math.PI * 2;
    const d = 20 + hash2(i, 3.2, 2.8) * 34;
    const r = 2 + hash2(i, 6.5, 4.9) * 5;
    ctx.fillStyle = 'rgba(68, 12, 12, 0.56)';
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalize(c, true, 1, 1, 1, false);
}

/** Shattered glass shards decal. */
export function createBrokenGlassDecalTexture(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 42; i++) {
    const a = hash2(i, 1.7, 5.3) * Math.PI * 2;
    const d = Math.pow(hash2(i, 3.3, 8.9), 0.75) * 108;
    const px = 128 + Math.cos(a) * d;
    const py = 128 + Math.sin(a) * d;
    const r = 4 + hash2(i, 6.2, 2.4) * 13;
    const rot = hash2(i, 9.1, 4.7) * Math.PI * 2;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.4);
    ctx.lineTo(r * 0.85, -r * 0.15);
    ctx.lineTo(r * 0.15, r * 0.75);
    ctx.closePath();
    ctx.fillStyle = i % 3 === 0 ? 'rgba(215, 240, 250, 0.72)' : 'rgba(148, 184, 198, 0.56)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }
  return finalize(c, true, 1, 1, 1, false);
}

/** Vertical wall crack & water-leak dampness stain overlay. */
export function createWallCrackDecalTexture(aniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(192, 256);
  ctx.clearRect(0, 0, 192, 256);

  const leak = ctx.createRadialGradient(96, 26, 8, 96, 68, 92);
  leak.addColorStop(0, 'rgba(34, 30, 24, 0.52)');
  leak.addColorStop(0.55, 'rgba(46, 40, 30, 0.24)');
  leak.addColorStop(1, 'rgba(46, 40, 30, 0)');
  ctx.fillStyle = leak;
  ctx.fillRect(0, 0, 192, 200);

  ctx.fillStyle = 'rgba(64, 62, 58, 0.42)';
  ctx.beginPath();
  ctx.moveTo(68, 118);
  ctx.lineTo(118, 106);
  ctx.lineTo(132, 146);
  ctx.lineTo(84, 162);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(18, 16, 14, 0.82)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(92, 4);
  let cx = 92;
  let cy = 4;
  for (let i = 0; i < 9; i++) {
    cx += (hash2(i, 2.2, 6.6) - 0.48) * 28;
    cy += 24 + hash2(i, 7.1, 3.3) * 8;
    ctx.lineTo(cx, cy);
  }
  ctx.stroke();

  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(22, 19, 16, 0.58)';
  ctx.beginPath();
  ctx.moveTo(96, 94);
  ctx.lineTo(128, 124);
  ctx.lineTo(148, 174);
  ctx.stroke();

  return finalize(c, true, aniso, 1, 1, false);
}

/** Baked ambient-occlusion contact grime band placed along floor-wall seams. */
export function createWallGrimeBandTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(64, 128);
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0.0, 'rgba(12, 11, 9, 0.0)');
  g.addColorStop(0.52, 'rgba(12, 11, 9, 0.14)');
  g.addColorStop(0.85, 'rgba(10, 9, 8, 0.36)');
  g.addColorStop(1.0, 'rgba(8, 7, 6, 0.54)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 128);
  return finalize(c, true, 1, 1, 1, false);
}

/** Ceiling damp ring / mold stain. */
export function createCeilingStainDecalTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(64, 64, 12, 64, 64, 58);
  g.addColorStop(0, 'rgba(56, 48, 36, 0.42)');
  g.addColorStop(0.65, 'rgba(68, 56, 38, 0.34)');
  g.addColorStop(0.88, 'rgba(42, 36, 26, 0.48)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return finalize(c, true, 1, 1, 1, false);
}
