// utils.js
// Shared helpers: math utilities, device detection, procedural PBR texture
// generation (via canvas), and a generic object pool used for bullets,
// shells and particles.

import * as THREE from 'three';

/** Clamp a value between min and max. */
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** Linear interpolation. */
export const lerp = (a, b, t) => a + (b - a) * t;

/** Random float in [min, max). */
export const randRange = (min, max) => min + Math.random() * (max - min);

/** Random integer in [min, max]. */
export const randInt = (min, max) => Math.floor(randRange(min, max + 1));

/** Pick a random element from an array. */
export const randPick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/**
 * Detect mobile / low-power devices so the game can drop quality settings.
 */
export function isMobile() {
  const ua = navigator.userAgent || '';
  const touch = 'ontouchstart' in window && navigator.maxTouchPoints > 1;
  return /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua) || touch;
}

/**
 * A generic, allocation-free object pool. `factory` creates new objects,
 * `reset` is called when an object is recycled back into the pool.
 */
export class Pool {
  constructor(factory, reset, initial = 0) {
    this._factory = factory;
    this._reset = reset;
    this._free = [];
    for (let i = 0; i < initial; i++) this._free.push(factory());
  }
  acquire() {
    const obj = this._free.pop() || this._factory();
    return obj;
  }
  release(obj) {
    if (this._reset) this._reset(obj);
    this._free.push(obj);
  }
}

// ---------------------------------------------------------------------------
// Procedural texture generation. Everything is rendered to a <canvas> and
// wrapped in a THREE.CanvasTexture so the project needs zero binary assets.
// ---------------------------------------------------------------------------

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

/** Value-noise helper used by several texture generators. */
function fillNoise(ctx, size, base, variance) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = base + (Math.random() - 0.5) * variance;
    d[i] = d[i + 1] = d[i + 2] = clamp(n, 0, 255);
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Cracked / dusty concrete ground albedo + matching normal & roughness maps.
 * Returns { map, normalMap, roughnessMap }.
 */
export function makeGroundTextures(size = 512, repeat = 24) {
  // --- Albedo ---
  const albedo = makeCanvas(size);
  const a = albedo.getContext('2d');
  a.fillStyle = '#41444a';
  a.fillRect(0, 0, size, size);
  // mottled patches
  for (let i = 0; i < 1400; i++) {
    const r = randRange(2, 26);
    const shade = randInt(48, 86);
    a.fillStyle = `rgba(${shade},${shade + 4},${shade + 8},${randRange(0.04, 0.22)})`;
    a.beginPath();
    a.arc(randRange(0, size), randRange(0, size), r, 0, Math.PI * 2);
    a.fill();
  }
  // cracks
  a.strokeStyle = 'rgba(20,20,24,0.5)';
  for (let i = 0; i < 40; i++) {
    a.lineWidth = randRange(0.5, 2.2);
    a.beginPath();
    let x = randRange(0, size), y = randRange(0, size);
    a.moveTo(x, y);
    const seg = randInt(3, 7);
    for (let s = 0; s < seg; s++) {
      x += randRange(-50, 50); y += randRange(-50, 50);
      a.lineTo(x, y);
    }
    a.stroke();
  }

  // --- Roughness (noisy, mostly rough) ---
  const rough = makeCanvas(size);
  const r = rough.getContext('2d');
  r.fillStyle = '#000';
  r.fillRect(0, 0, size, size);
  fillNoise(r, size, 205, 70);

  // --- Normal map derived from a noise heightfield ---
  const normal = makeNormalFromNoise(size, 2.0);

  const map = new THREE.CanvasTexture(albedo);
  const roughnessMap = new THREE.CanvasTexture(rough);
  const normalMap = new THREE.CanvasTexture(normal);
  for (const t of [map, roughnessMap, normalMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = 8;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, normalMap, roughnessMap };
}

/** Generate a tangent-space normal map from procedural value noise. */
function makeNormalFromNoise(size, strength) {
  const height = new Float32Array(size * size);
  // a few octaves of cheap noise
  for (let o = 0; o < 3; o++) {
    const step = 2 << o;
    const amp = 1 / (o + 1);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (x % step === 0 && y % step === 0) {
          height[y * size + x] += (Math.random() - 0.5) * amp;
        }
      }
    }
  }
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      d[i] = (nx / len * 0.5 + 0.5) * 255;
      d[i + 1] = (ny / len * 0.5 + 0.5) * 255;
      d[i + 2] = (nz / len * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Brushed / worn metal albedo+roughness for the weapon and robots.
 * `tint` is a base hex colour.
 */
export function makeMetalTextures(tint = '#5a5e66', size = 256) {
  const albedo = makeCanvas(size);
  const a = albedo.getContext('2d');
  a.fillStyle = tint;
  a.fillRect(0, 0, size, size);
  // horizontal brushing
  for (let i = 0; i < 2600; i++) {
    const y = randRange(0, size);
    a.strokeStyle = `rgba(255,255,255,${randRange(0.01, 0.05)})`;
    a.lineWidth = randRange(0.4, 1);
    a.beginPath();
    a.moveTo(randRange(0, size), y);
    a.lineTo(randRange(0, size), y + randRange(-1, 1));
    a.stroke();
  }
  // scratches / wear (lighter scuffs)
  for (let i = 0; i < 70; i++) {
    a.strokeStyle = `rgba(${randInt(150, 210)},${randInt(150, 210)},${randInt(150, 210)},${randRange(0.05, 0.3)})`;
    a.lineWidth = randRange(0.5, 1.4);
    a.beginPath();
    let x = randRange(0, size), y = randRange(0, size);
    a.moveTo(x, y);
    a.lineTo(x + randRange(-40, 40), y + randRange(-10, 10));
    a.stroke();
  }

  const rough = makeCanvas(size);
  const r = rough.getContext('2d');
  r.fillStyle = '#5a5a5a';
  r.fillRect(0, 0, size, size);
  fillNoise(r, size, 120, 90);

  const map = new THREE.CanvasTexture(albedo);
  const roughnessMap = new THREE.CanvasTexture(rough);
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, roughnessMap };
}

/** Soft radial sprite used for muzzle flashes, sparks and glow particles. */
export function makeGlowTexture(color = '#ffd27f', size = 128) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
