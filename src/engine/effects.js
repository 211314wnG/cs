// effects.js
// Particle & visual-effect systems: muzzle flash, impact sparks, ejected shell
// casings (pooled rigid bodies), explosion debris, bullet tracers and ambient
// dust. All meshes are reused via pools to avoid per-frame allocation.

import * as THREE from 'three';
import { Pool, makeGlowTexture, randRange } from './utils.js';

export class EffectsManager {
  constructor(scene, audio) {
    this.scene = scene;
    this.audio = audio;
    this.glowTex = makeGlowTexture('#ffcf7a');
    this.sparkTex = makeGlowTexture('#fff2c0');

    this._sparks = [];     // active spark bursts (Points)
    this._shells = [];     // active shell casings
    this._debris = [];     // explosion debris
    this._tracers = [];    // bullet tracer line segments
    this._flashes = [];    // muzzle flash sprites + lights

    this._initPools();
    this._initDust();
  }

  _initPools() {
    // Shell casing geometry (small brass cylinder), shared material.
    const shellGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.07, 6);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xc9a13b, metalness: 1, roughness: 0.35,
    });
    this._shellPool = new Pool(() => {
      const m = new THREE.Mesh(shellGeo, shellMat);
      m.castShadow = false;
      return m;
    }, null, 24);

    // Debris cube for explosions.
    const debrisGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x4a4d52, metalness: 0.8, roughness: 0.5,
    });
    this._debrisPool = new Pool(() => new THREE.Mesh(debrisGeo, debrisMat), null, 40);
  }

  // Slow drifting dust motes for atmosphere.
  _initDust() {
    const COUNT = 220;
    const pos = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = randRange(-60, 60);
      pos[i * 3 + 1] = randRange(0.5, 16);
      pos[i * 3 + 2] = randRange(-60, 60);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.06, map: this.sparkTex, transparent: true,
      opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending,
      color: 0x8a93a0,
    });
    this._dust = new THREE.Points(geo, mat);
    this._dust.frustumCulled = false;
    this.scene.add(this._dust);
  }

  /** Muzzle flash at a world position pointing along `dir`. */
  muzzleFlash(position, dir, scale = 1) {
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, blending: THREE.AdditiveBlending,
      depthWrite: false, transparent: true, color: 0xffd27a,
    }));
    spr.position.copy(position);
    spr.scale.setScalar(randRange(0.5, 0.8) * scale);
    this.scene.add(spr);

    const light = new THREE.PointLight(0xffb24d, 4 * scale, 8, 2);
    light.position.copy(position);
    this.scene.add(light);

    this._flashes.push({ spr, light, life: 0.06, max: 0.06 });
    // a quick spark burst in the fire direction
    this.sparks(position, dir, 6, 0xffe08a, 0.6);
  }

  /** A short-lived point light only (visual flash mesh handled elsewhere). */
  flashLight(position, scale = 1) {
    const light = new THREE.PointLight(0xffb24d, 4 * scale, 9, 2);
    light.position.copy(position);
    this.scene.add(light);
    this._flashes.push({ spr: null, light, life: 0.06, max: 0.06 });
    this.sparks(position, null, 5, 0xffe08a, 0.5);
  }

  /** Impact spark burst. */
  sparks(position, normal, count = 12, color = 0xffd27a, power = 1) {
    const pos = new Float32Array(count * 3);
    const vel = [];
    for (let i = 0; i < count; i++) {
      pos[i * 3] = position.x;
      pos[i * 3 + 1] = position.y;
      pos[i * 3 + 2] = position.z;
      const v = new THREE.Vector3(
        randRange(-1, 1), randRange(-1, 1), randRange(-1, 1)
      ).normalize().multiplyScalar(randRange(2, 6) * power);
      if (normal) v.add(normal.clone().multiplyScalar(3 * power));
      vel.push(v);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.12, map: this.sparkTex, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, color,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this._sparks.push({ pts, vel, life: 0.5, max: 0.5 });
  }

  /** Eject a brass shell casing with a little physics + sound. */
  ejectShell(position, rightDir) {
    const shell = this._shellPool.acquire();
    shell.position.copy(position);
    shell.visible = true;
    this.scene.add(shell);
    const vel = rightDir.clone().multiplyScalar(randRange(1.5, 2.6));
    vel.y = randRange(1.5, 2.5);
    vel.add(new THREE.Vector3(randRange(-0.5, 0.5), 0, randRange(-0.5, 0.5)));
    this._shells.push({
      shell, vel,
      angVel: new THREE.Vector3(randRange(-12, 12), randRange(-12, 12), randRange(-12, 12)),
      life: 2.5, grounded: false,
    });
  }

  /** Bullet tracer line from a -> b that fades quickly. */
  tracer(from, to, color = 0xfff0b0) {
    const geo = new THREE.BufferGeometry().setFromPoints([from.clone(), to.clone()]);
    const mat = new THREE.LineBasicMaterial({
      color, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this._tracers.push({ line, life: 0.08, max: 0.08 });
  }

  /** Explosion: flash light, debris cubes, spark burst. */
  explosion(position, scale = 1) {
    this.sparks(position, null, 26, 0xffb24d, 1.6 * scale);
    const light = new THREE.PointLight(0xff7a2d, 9 * scale, 16, 2);
    light.position.copy(position);
    this.scene.add(light);
    this._flashes.push({ spr: null, light, life: 0.25, max: 0.25 });

    const n = Math.floor(10 * scale);
    for (let i = 0; i < n; i++) {
      const d = this._debrisPool.acquire();
      d.position.copy(position);
      d.visible = true;
      d.scale.setScalar(randRange(0.4, 1.2));
      this.scene.add(d);
      const vel = new THREE.Vector3(
        randRange(-1, 1), randRange(0.4, 1.4), randRange(-1, 1)
      ).normalize().multiplyScalar(randRange(3, 8) * scale);
      this._debris.push({
        d, vel,
        angVel: new THREE.Vector3(randRange(-8, 8), randRange(-8, 8), randRange(-8, 8)),
        life: 1.8,
      });
    }
    if (this.audio) this.audio.explosion(position.distanceTo(this._listenerPos()));
  }

  _listenerPos() {
    // overwritten each frame by the game via setListener()
    return this._listener || new THREE.Vector3();
  }
  setListener(v) { this._listener = v; }

  // -----------------------------------------------------------------------
  update(dt) {
    const G = 9.8;

    // muzzle / explosion flashes
    for (let i = this._flashes.length - 1; i >= 0; i--) {
      const f = this._flashes[i];
      f.life -= dt;
      const k = Math.max(0, f.life / f.max);
      if (f.spr) f.spr.material.opacity = k;
      if (f.light) f.light.intensity = (f.spr ? 4 : 9) * k;
      if (f.life <= 0) {
        if (f.spr) { this.scene.remove(f.spr); f.spr.material.dispose(); }
        if (f.light) this.scene.remove(f.light);
        this._flashes.splice(i, 1);
      }
    }

    // spark bursts
    for (let i = this._sparks.length - 1; i >= 0; i--) {
      const s = this._sparks[i];
      s.life -= dt;
      const arr = s.pts.geometry.attributes.position.array;
      for (let j = 0; j < s.vel.length; j++) {
        s.vel[j].y -= G * dt * 0.6;
        arr[j * 3] += s.vel[j].x * dt;
        arr[j * 3 + 1] += s.vel[j].y * dt;
        arr[j * 3 + 2] += s.vel[j].z * dt;
      }
      s.pts.geometry.attributes.position.needsUpdate = true;
      s.pts.material.opacity = Math.max(0, s.life / s.max);
      if (s.life <= 0) {
        this.scene.remove(s.pts);
        s.pts.geometry.dispose(); s.pts.material.dispose();
        this._sparks.splice(i, 1);
      }
    }

    // shell casings
    for (let i = this._shells.length - 1; i >= 0; i--) {
      const s = this._shells[i];
      s.life -= dt;
      if (!s.grounded) {
        s.vel.y -= G * dt;
        s.shell.position.addScaledVector(s.vel, dt);
        s.shell.rotation.x += s.angVel.x * dt;
        s.shell.rotation.y += s.angVel.y * dt;
        s.shell.rotation.z += s.angVel.z * dt;
        if (s.shell.position.y <= 0.04) {
          s.shell.position.y = 0.04;
          s.grounded = true;
          if (this.audio) this.audio.shellDrop();
        }
      }
      if (s.life <= 0) {
        this.scene.remove(s.shell);
        this._shellPool.release(s.shell);
        this._shells.splice(i, 1);
      }
    }

    // explosion debris
    for (let i = this._debris.length - 1; i >= 0; i--) {
      const d = this._debris[i];
      d.life -= dt;
      d.vel.y -= G * dt;
      d.d.position.addScaledVector(d.vel, dt);
      d.d.rotation.x += d.angVel.x * dt;
      d.d.rotation.y += d.angVel.y * dt;
      if (d.d.position.y <= 0.06) { d.d.position.y = 0.06; d.vel.multiplyScalar(0.4); d.vel.y = Math.abs(d.vel.y) * 0.3; }
      if (d.life <= 0) {
        this.scene.remove(d.d);
        this._debrisPool.release(d.d);
        this._debris.splice(i, 1);
      }
    }

    // tracers
    for (let i = this._tracers.length - 1; i >= 0; i--) {
      const t = this._tracers[i];
      t.life -= dt;
      t.line.material.opacity = Math.max(0, t.life / t.max) * 0.9;
      if (t.life <= 0) {
        this.scene.remove(t.line);
        t.line.geometry.dispose(); t.line.material.dispose();
        this._tracers.splice(i, 1);
      }
    }

    // drifting dust
    const dp = this._dust.geometry.attributes.position.array;
    for (let i = 0; i < dp.length; i += 3) {
      dp[i + 1] += dt * 0.15;
      if (dp[i + 1] > 16) dp[i + 1] = 0.5;
    }
    this._dust.geometry.attributes.position.needsUpdate = true;
  }
}
