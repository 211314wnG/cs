// weapon.js
// Procedurally-built assault rifle attached to the camera. Handles automatic
// fire, ammo / reload, recoil (both a weapon-model kick and an additive camera
// view-punch), muzzle flash, shell ejection and exposes an `onFire` hook so the
// game can resolve the actual raycast hit against the world.

import * as THREE from 'three';
import { makeMetalTextures, clamp } from './utils.js';

export class Weapon {
  constructor(camera, effects, audio) {
    this.camera = camera;
    this.effects = effects;
    this.audio = audio;

    this.magSize = 30;
    this.ammo = this.magSize;
    this.reserve = 180;
    this.damage = 26;
    this.fireRate = 0.092;       // seconds between rounds (~650 rpm)
    this.reloadTime = 2.1;
    this.range = 300;

    this._cooldown = 0;
    this._reloading = false;
    this._reloadT = 0;
    this.onFire = null;          // (origin, dir, damage) => void

    // recoil state
    this._recoilKick = 0;        // model kick-back amount
    this._viewPitch = 0;         // pending camera punch (radians)
    this._viewYaw = 0;
    this._lastPitch = 0;
    this._lastYaw = 0;
    this._sway = new THREE.Vector2();

    this._buildModel();
  }

  // ---- Model ----------------------------------------------------------
  _buildModel() {
    const group = new THREE.Group();
    const body = makeMetalTextures('#33373d');
    const dark = new THREE.MeshStandardMaterial({
      map: body.map, roughnessMap: body.roughnessMap,
      color: 0x2b2e33, metalness: 0.85, roughness: 0.45,
      envMapIntensity: 1.1,
    });
    const poly = new THREE.MeshStandardMaterial({ color: 0x1d1f23, metalness: 0.2, roughness: 0.7 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x44362a, metalness: 0.3, roughness: 0.6 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x6a7078, metalness: 1, roughness: 0.28, envMapIntensity: 1.4 });

    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      group.add(m);
      return m;
    };

    // receiver / body
    add(new THREE.BoxGeometry(0.09, 0.11, 0.5), dark, 0, 0, 0);
    // upper rail
    const rail = add(new THREE.BoxGeometry(0.07, 0.025, 0.46), poly, 0, 0.07, 0.0);
    for (let i = 0; i < 9; i++) add(new THREE.BoxGeometry(0.075, 0.012, 0.012), poly, 0, 0.086, -0.2 + i * 0.045);
    // handguard with side rails
    add(new THREE.BoxGeometry(0.08, 0.085, 0.34), poly, 0, -0.005, 0.34);
    for (let i = 0; i < 6; i++) {
      add(new THREE.BoxGeometry(0.092, 0.012, 0.02), dark, 0, 0.0, 0.24 + i * 0.05);
    }
    // barrel + muzzle
    add(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 16), steel, 0, 0.0, 0.62, Math.PI / 2, 0, 0);
    const muzzle = add(new THREE.CylinderGeometry(0.032, 0.03, 0.07, 12), steel, 0, 0.0, 0.8, Math.PI / 2, 0, 0);
    // magazine (curved look via slight tilt)
    add(new THREE.BoxGeometry(0.06, 0.22, 0.1), accent, 0, -0.17, 0.06, 0.35, 0, 0);
    // pistol grip
    add(new THREE.BoxGeometry(0.055, 0.16, 0.07), poly, 0, -0.13, -0.16, -0.4, 0, 0);
    // stock
    add(new THREE.BoxGeometry(0.05, 0.09, 0.22), poly, 0, 0.0, -0.32);
    add(new THREE.BoxGeometry(0.05, 0.13, 0.04), poly, 0, -0.03, -0.42);
    // optic / red-dot sight
    add(new THREE.BoxGeometry(0.05, 0.06, 0.09), dark, 0, 0.11, -0.02);
    const dot = add(new THREE.CircleGeometry(0.012, 12), new THREE.MeshBasicMaterial({ color: 0xff3322 }), 0, 0.12, 0.03);
    dot.material.toneMapped = false;
    // charging handle
    add(new THREE.BoxGeometry(0.02, 0.02, 0.06), steel, 0.05, 0.05, -0.18);

    // muzzle anchor (world position for flash / ray origin)
    this.muzzleTip = new THREE.Object3D();
    this.muzzleTip.position.set(0, 0.0, 0.84);
    group.add(this.muzzleTip);

    // place the gun lower-right in view space
    group.position.set(0.16, -0.18, -0.42);
    group.rotation.y = Math.PI; // barrel points forward (-z of camera)
    group.scale.setScalar(1.0);

    this.group = group;
    this._basePos = group.position.clone();
    this.camera.add(group);
  }

  // ---- Actions --------------------------------------------------------
  get isReloading() { return this._reloading; }

  /** Attempt to fire one round. Returns true if a shot was produced. */
  fire() {
    if (this._reloading || this._cooldown > 0) return false;
    if (this.ammo <= 0) {
      this._cooldown = 0.25;   // throttle the empty "click" while holding fire
      this.audio?.ui();
      return false;
    }

    this.ammo--;
    this._cooldown = this.fireRate;

    // muzzle world transform
    const origin = new THREE.Vector3();
    this.muzzleTip.getWorldPosition(origin);
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);

    // tiny spread
    dir.x += (Math.random() - 0.5) * 0.008;
    dir.y += (Math.random() - 0.5) * 0.008;
    dir.normalize();

    this.effects.muzzleFlash(origin, dir, 1);
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    this.effects.ejectShell(origin.clone().addScaledVector(right, -0.05), right);
    this.audio?.gunshot();

    // recoil
    this._recoilKick = Math.min(this._recoilKick + 0.06, 0.14);
    this._viewPitch += 0.012 + Math.random() * 0.006;
    this._viewYaw += (Math.random() - 0.5) * 0.012;

    if (this.onFire) this.onFire(origin, dir, this.damage);
    return true;
  }

  reload() {
    if (this._reloading || this.ammo === this.magSize || this.reserve <= 0) return;
    this._reloading = true;
    this._reloadT = this.reloadTime;
    this.audio?.reload();
  }

  // ---- Per-frame ------------------------------------------------------
  update(dt) {
    if (this._cooldown > 0) this._cooldown -= dt;

    if (this._reloading) {
      this._reloadT -= dt;
      if (this._reloadT <= 0) {
        const need = this.magSize - this.ammo;
        const take = Math.min(need, this.reserve);
        this.ammo += take;
        this.reserve -= take;
        this._reloading = false;
      }
    }

    // weapon-model recoil recovery
    this._recoilKick = THREE.MathUtils.lerp(this._recoilKick, 0, dt * 9);
    const reloadDip = this._reloading ? Math.sin((1 - this._reloadT / this.reloadTime) * Math.PI) : 0;
    this.group.position.z = this._basePos.z + this._recoilKick;
    this.group.position.y = this._basePos.y - this._recoilKick * 0.25 - reloadDip * 0.12;
    this.group.rotation.x = -this._recoilKick * 0.8 - reloadDip * 0.5;
    this.group.rotation.y = Math.PI;

    // idle weapon sway follows look velocity (set by game via addSway)
    this.group.position.x = this._basePos.x + this._sway.x;
    this.group.rotation.z = this._sway.y;
    this._sway.multiplyScalar(Math.max(0, 1 - dt * 6));

    // view-punch recovery handled by consumeViewPunch()
    this._viewPitch = THREE.MathUtils.lerp(this._viewPitch, 0, dt * 6);
    this._viewYaw = THREE.MathUtils.lerp(this._viewYaw, 0, dt * 6);
  }

  /** Mouse look feeds sway so the gun lags behind the view a little. */
  addSway(dx, dy) {
    this._sway.x = clamp(this._sway.x - dx * 0.00025, -0.03, 0.03);
    this._sway.y = clamp(this._sway.y - dx * 0.0004, -0.05, 0.05);
  }

  /**
   * Returns the incremental camera rotation to apply this frame (so recoil
   * composes cleanly with PointerLockControls), then clears the delta.
   */
  consumeViewPunch() {
    const dpitch = this._viewPitch - this._lastPitch;
    const dyaw = this._viewYaw - this._lastYaw;
    this._lastPitch = this._viewPitch;
    this._lastYaw = this._viewYaw;
    return { dpitch, dyaw };
  }

  reset() {
    this.ammo = this.magSize;
    this.reserve = 180;
    this._reloading = false;
    this._cooldown = 0;
  }
}
