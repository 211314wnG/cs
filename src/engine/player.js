// player.js
// First-person controller: pointer-lock look, WASD movement with acceleration,
// AABB collision against world colliders, head-bob, sprint and health.

import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { ARENA_SIZE } from './scene.js';
import { clamp } from './utils.js';

const PLAYER_RADIUS = 0.45;
const EYE_HEIGHT = 1.7;

export class Player {
  constructor(camera, domElement, colliders) {
    this.camera = camera;
    this.colliders = colliders;
    this.controls = new PointerLockControls(camera, domElement);

    this.maxHealth = 100;
    this.health = 100;
    this.velocity = new THREE.Vector3();
    this.position = new THREE.Vector3(0, EYE_HEIGHT, 0);
    this.alive = true;

    this.keys = { f: false, b: false, l: false, r: false, sprint: false };
    this.touchMove = { x: 0, y: 0 };   // analog joystick: y forward, x strafe
    this._bob = 0;
    this._bobActive = 0;

    this._bindKeys();
    camera.position.copy(this.position);
  }

  get object() { return this.controls.object || this.controls.getObject?.(); }

  lock() { this.controls.lock(); }
  unlock() { this.controls.unlock(); }
  get isLocked() { return this.controls.isLocked; }

  _bindKeys() {
    this._onDown = (e) => {
      switch (e.code) {
        case 'KeyW': case 'ArrowUp': this.keys.f = true; break;
        case 'KeyS': case 'ArrowDown': this.keys.b = true; break;
        case 'KeyA': case 'ArrowLeft': this.keys.l = true; break;
        case 'KeyD': case 'ArrowRight': this.keys.r = true; break;
        case 'ShiftLeft': case 'ShiftRight': this.keys.sprint = true; break;
      }
    };
    this._onUp = (e) => {
      switch (e.code) {
        case 'KeyW': case 'ArrowUp': this.keys.f = false; break;
        case 'KeyS': case 'ArrowDown': this.keys.b = false; break;
        case 'KeyA': case 'ArrowLeft': this.keys.l = false; break;
        case 'KeyD': case 'ArrowRight': this.keys.r = false; break;
        case 'ShiftLeft': case 'ShiftRight': this.keys.sprint = false; break;
      }
    };
    document.addEventListener('keydown', this._onDown);
    document.addEventListener('keyup', this._onUp);
  }

  dispose() {
    document.removeEventListener('keydown', this._onDown);
    document.removeEventListener('keyup', this._onUp);
    this.controls.dispose();
  }

  damage(amount) {
    if (!this.alive) return;
    this.health = clamp(this.health - amount, 0, this.maxHealth);
    if (this.health <= 0) { this.health = 0; this.alive = false; }
  }

  reset() {
    this.health = this.maxHealth;
    this.alive = true;
    this.velocity.set(0, 0, 0);
    this.position.set(0, EYE_HEIGHT, 0);
    this.camera.position.copy(this.position);
  }

  update(dt) {
    if (!this.alive) return;
    const speed = this.keys.sprint ? 9.5 : 6.0;
    const accel = 60, friction = 10;

    // desired direction in camera space (keyboard OR analog joystick)
    const forward = clamp((this.keys.f ? 1 : 0) - (this.keys.b ? 1 : 0) + this.touchMove.y, -1, 1);
    const strafe = clamp((this.keys.r ? 1 : 0) - (this.keys.l ? 1 : 0) + this.touchMove.x, -1, 1);

    const dir = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    dir.addScaledVector(fwd, forward).addScaledVector(right, strafe);
    if (dir.lengthSq() > 0) dir.normalize();

    // accelerate / apply friction
    this.velocity.x += dir.x * accel * dt;
    this.velocity.z += dir.z * accel * dt;
    const damp = Math.max(0, 1 - friction * dt);
    this.velocity.x *= damp;
    this.velocity.z *= damp;

    const vlen = Math.hypot(this.velocity.x, this.velocity.z);
    if (vlen > speed) {
      this.velocity.x = this.velocity.x / vlen * speed;
      this.velocity.z = this.velocity.z / vlen * speed;
    }

    // integrate with axis-separated collision resolution
    this._moveAxis('x', this.velocity.x * dt);
    this._moveAxis('z', this.velocity.z * dt);

    // arena bounds
    const lim = ARENA_SIZE - 1.2;
    this.position.x = clamp(this.position.x, -lim, lim);
    this.position.z = clamp(this.position.z, -lim, lim);

    // head-bob while moving
    const moving = vlen > 0.5;
    this._bobActive = THREE.MathUtils.lerp(this._bobActive, moving ? 1 : 0, dt * 8);
    this._bob += dt * (this.keys.sprint ? 14 : 10) * (moving ? 1 : 0);
    const bobY = Math.sin(this._bob) * 0.045 * this._bobActive;
    const bobX = Math.cos(this._bob * 0.5) * 0.03 * this._bobActive;

    this.camera.position.set(
      this.position.x + right.x * bobX,
      this.position.y + bobY,
      this.position.z + right.z * bobX
    );

    return moving;
  }

  _moveAxis(axis, delta) {
    const next = this.position[axis] + delta;
    const px = axis === 'x' ? next : this.position.x;
    const pz = axis === 'z' ? next : this.position.z;
    if (!this._collides(px, pz)) this.position[axis] = next;
  }

  _collides(px, pz) {
    for (const c of this.colliders) {
      if (px > c.cx - c.hw - PLAYER_RADIUS && px < c.cx + c.hw + PLAYER_RADIUS &&
          pz > c.cz - c.hd - PLAYER_RADIUS && pz < c.cz + c.hd + PLAYER_RADIUS) {
        return true;
      }
    }
    return false;
  }
}
