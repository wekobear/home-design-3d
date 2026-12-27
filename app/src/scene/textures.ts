import * as THREE from 'three';

export const TILE_SIZE_WOOD = 1.2; // 1.2m × 1.2m，8 列人字拼
export const TILE_SIZE_TILE = 1.2; // 1.2m × 1.2m，2×2 哑光地砖

function hash21(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy), b = hash21(ix + 1, iy), c = hash21(ix, iy + 1), d = hash21(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export class NoiseLattice {
  private data: Float64Array;
  private stride: number;
  constructor(xMax: number, yMax: number) {
    this.stride = yMax + 2;
    this.data = new Float64Array((xMax + 2) * this.stride);
    for (let ix = 0; ix <= xMax + 1; ix++) {
      for (let iy = 0; iy <= yMax + 1; iy++) this.data[ix * this.stride + iy] = hash21(ix, iy);
    }
  }
  sample(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const base = ix * this.stride + iy;
    const a = this.data[base], b = this.data[base + this.stride];
    const c = this.data[base + 1], d = this.data[base + this.stride + 1];
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
}

const TEX_SIZE = 256; // 256×256：像素数仅为 1024 的 1/16，单张生成 < 3ms
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0);

function buildTexture(fillPixel: (x: number, y: number, data: Uint8ClampedArray, idx: number) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(TEX_SIZE, TEX_SIZE);
  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) fillPixel(x, y, image.data, (y * TEX_SIZE + x) * 4);
  }
  ctx.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

export function generateParquetTextures() {
  const colW = TEX_SIZE / 8, plankH = TEX_SIZE / 16, groutW = 0.72;
  const grainN = new NoiseLattice(24, 3), fiberN = new NoiseLattice(240, 14);
  const hA = new Float64Array(8 * 19), hB = new Float64Array(8 * 19);
  for (let c = 0; c < 8; c++) {
    for (let r = 0; r < 19; r++) {
      const pid = (c * 92837 + r * 19283) & 0xffff;
      hA[c * 19 + r] = hash21(pid, 1.23);
      hB[c * 19 + r] = hash21(pid, 4.56);
    }
  }
  return buildTexture((x, y, cData, idx) => {
    const col = (x / colW) | 0, lx = x - col * colW;
    const sy = (col & 1) === 0 ? y + lx : y + (colW - lx);
    const row = (sy / plankH) | 0, inRow = sy - row * plankH;
    const p1 = hA[col * 19 + row], p2 = hB[col * 19 + row];
    const lo = (p1 - 0.5) * 14, wo = (p2 - 0.5) * 8;
    const fg = Math.sin((sy * 1.4 + lx * 0.2) * 1.8 + grainN.sample(sy * 0.08, lx * 0.08) * 5) * 4;
    const fb = (fiberN.sample(sy * 0.8, lx * 0.4) - 0.5) * 5.5;
    let r = 207 + lo + wo + fg + fb, g = 181 + lo + (fg + fb) * 0.75, b = 151 + lo - wo * 0.5 + (fg + fb) * 0.5;
    const de = Math.min(lx, colW - lx, inRow, plankH - inRow);
    if (de < groutW) {
      const t = de / groutW;
      r = 179 + t * 16; g = 148 + t * 16; b = 120 + t * 15;
    } else if (de < groutW + 2) {
      const t = (de - groutW) / 2, sf = 0.96 + 0.04 * t;
      r *= sf; g *= sf; b *= sf;
    }
    cData[idx] = clamp(r); cData[idx + 1] = clamp(g); cData[idx + 2] = clamp(b); cData[idx + 3] = 255;
  });
}

export function generateTileTextures() {
  const half = TEX_SIZE / 2, groutW = 1.2;
  const macroN = new NoiseLattice(16, 16), microN = new NoiseLattice(32, 32);
  return buildTexture((x, y, cData, idx) => {
    const tx = x < half ? 0 : 1, ty = y < half ? 0 : 1;
    const lx = x - tx * half, ly = y - ty * half;
    const th = (hash21(tx * 17 + ty * 31, 9.1) - 0.5) * 6;
    const cloud = (macroN.sample(x * 0.05, y * 0.05) - 0.5) * 10 + (microN.sample(x * 0.12, y * 0.12) - 0.5) * 5;
    let r = 218 + th + cloud, g = 216 + th + cloud * 0.96, b = 211 + th + cloud * 0.92;
    const de = Math.min(lx, half - lx, ly, half - ly);
    if (de < groutW) {
      r = 193; g = 192; b = 189;
    } else if (de < groutW + 1.5) {
      const s = 0.92 + 0.08 * ((de - groutW) / 1.5);
      r *= s; g *= s; b *= s;
    }
    cData[idx] = clamp(r); cData[idx + 1] = clamp(g); cData[idx + 2] = clamp(b); cData[idx + 3] = 255;
  });
}

// Reuse the same shader when the detailed floor textures arrive.
export function createFloorMaterials(maxAnisotropy = 8, onTexturesReady?: () => void) {
  const solid = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  solid.needsUpdate = true;
  const woodMaterial = new THREE.MeshBasicMaterial({ color: 0xcfb597, map: solid });
  const tileMaterial = new THREE.MeshBasicMaterial({ color: 0xd8d7d8, map: solid });
  setTimeout(() => {
    const aniso = Math.min(maxAnisotropy, 4);
    woodMaterial.map = generateParquetTextures();
    tileMaterial.map = generateTileTextures();
    woodMaterial.map.anisotropy = tileMaterial.map.anisotropy = aniso;
    woodMaterial.color.setHex(0xffffff);
    tileMaterial.color.setHex(0xffffff);
    solid.dispose();
    onTexturesReady?.();
  }, 0);
  return { woodMaterial, tileMaterial };
}
