// enemy.js
// Robot enemies + their manager. Each robot is a procedurally-built tactical
// mech that steers toward the player (with separation & obstacle avoidance),
// stops at range to shoot tracers, takes localised damage (head x2), and
// explodes on death. Robot bodies are pooled and recycled between waves.

import * as THREE from 'three';
import { makeMetalTextures, randRange, randInt, clamp } from './utils.js';
import { ARENA_SIZE } from './scene.js';

const UP = new THREE.Vector3(0, 1, 0);

// Shared materials / geometry (built once) so spawning is cheap.
let SHARED = null;
function shared() {
  if (SHARED) return SHARED;
  const armor = makeMetalTextures('#454b54');
  SHARED = {
    body: new THREE.MeshStandardMaterial({
      map: armor.map, roughnessMap: armor.roughnessMap,
      color: 0x565d68, metalness: 0.9, roughness: 0.4, envMapIntensity: 1.1,
    }),
    dark: new THREE.MeshStandardMaterial({ color: 0x23262b, metalness: 0.7, roughness: 0.5 }),
    joint: new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.5, roughness: 0.7 }),
    eye: new THREE.MeshBasicMaterial({ color: 0xff3b2f, toneMapped: false }),
    gun: new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.85, roughness: 0.4 }),
  };
  return SHARED;
}

class Robot {
  constructor() {
    this.group = new THREE.Group();
    this.hitMeshes = [];
    this._build();
    this.reset(0, 1, 1);
  }

  _build() {
    const S = shared();
    const g = this.group;
    const mk = (geo, mat, x, y, z, head = false) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.userData.robot = this;
      m.userData.head = head;
      this.hitMeshes.push(m);
      return m;
    };

    // torso
    const torso = mk(new THREE.BoxGeometry(0.62, 0.7, 0.36), S.body, 0, 1.15, 0);
    g.add(torso);
    // chest core (glowing)
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.07, 16), S.eye);
    core.position.set(0, 1.2, 0.19);
    g.add(core);
    // pelvis
    g.add(mk(new THREE.BoxGeometry(0.5, 0.28, 0.3), S.dark, 0, 0.78, 0));
    // head
    const head = mk(new THREE.BoxGeometry(0.3, 0.3, 0.32), S.body, 0, 1.66, 0, true);
    g.add(head);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.02), S.eye);
    visor.position.set(0, 1.68, 0.17);
    g.add(visor);
    // shoulders
    g.add(mk(new THREE.SphereGeometry(0.14, 10, 10), S.joint, -0.4, 1.42, 0));
    g.add(mk(new THREE.SphereGeometry(0.14, 10, 10), S.joint, 0.4, 1.42, 0));

    // left arm (free)
    this.armL = new THREE.Group();
    this.armL.position.set(-0.4, 1.42, 0);
    const upperL = mk(new THREE.BoxGeometry(0.14, 0.4, 0.14), S.body, 0, -0.2, 0);
    this.armL.add(upperL);
    this.armL.add(mk(new THREE.BoxGeometry(0.12, 0.34, 0.12), S.dark, 0, -0.5, 0.04));
    g.add(this.armL);

    // right arm holds the rifle
    this.armR = new THREE.Group();
    this.armR.position.set(0.4, 1.42, 0);
    this.armR.add(mk(new THREE.BoxGeometry(0.14, 0.4, 0.14), S.body, 0, -0.2, 0.05));
    const rifle = new THREE.Group();
    rifle.position.set(0, -0.38, 0.18);
    rifle.add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.5), S.gun));
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.3, 10), S.gun);
    barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.02, 0.34);
    rifle.add(barrel);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.07), S.dark);
    mag.position.set(0, -0.1, 0.02);
    rifle.add(mag);
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.02, 0.5);
    rifle.add(this.muzzle);
    this.armR.add(rifle);
    g.add(this.armR);

    // legs (pivot at hip)
    this.legL = new THREE.Group();
    this.legL.position.set(-0.16, 0.78, 0);
    this.legL.add(mk(new THREE.BoxGeometry(0.18, 0.42, 0.18), S.body, 0, -0.22, 0));
    this.legL.add(mk(new THREE.BoxGeometry(0.16, 0.4, 0.16), S.dark, 0, -0.6, 0.02));
    this.legL.add(mk(new THREE.BoxGeometry(0.2, 0.1, 0.3), S.dark, 0, -0.82, 0.05));
    g.add(this.legL);

    this.legR = new THREE.Group();
    this.legR.position.set(0.16, 0.78, 0);
    this.legR.add(mk(new THREE.BoxGeometry(0.18, 0.42, 0.18), S.body, 0, -0.22, 0));
    this.legR.add(mk(new THREE.BoxGeometry(0.16, 0.4, 0.16), S.dark, 0, -0.6, 0.02));
    this.legR.add(mk(new THREE.BoxGeometry(0.2, 0.1, 0.3), S.dark, 0, -0.82, 0.05));
    g.add(this.legR);

    // hold the right arm forward in a shooting pose
    this.armR.rotation.x = -1.3;
    this.armL.rotation.x = -0.9;

    // floating health bar
    this._barBg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x000000, depthTest: false, transparent: true, opacity: 0.6 }));
    this._barBg.position.set(0, 2.1, 0);
    this._barBg.scale.set(0.9, 0.1, 1);
    this._barBg.renderOrder = 999;
    g.add(this._barBg);
    this._bar = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xff3b34, depthTest: false }));
    this._bar.position.set(0, 2.1, 0.001);
    this._bar.scale.set(0.86, 0.07, 1);
    this._bar.renderOrder = 1000;
    g.add(this._bar);
  }

  reset(speed, hp, fireRate) {
    this.maxHealth = hp;
    this.health = hp;
    this.speed = speed;
    this.fireRate = fireRate;       // shots per second base
    this.state = 'approach';        // approach | attack | dead
    this.alive = true;
    this._fireTimer = randRange(0.5, 1.5);
    this._walk = randRange(0, Math.PI * 2);
    this._footPhase = 0;
    this._deadT = 0;
    this.attackRange = randRange(12, 18);
    this.group.visible = true;
    this.group.scale.setScalar(1);
    this.group.rotation.z = 0;
  }

  setHealthBarFacing(camera) {
    const ratio = clamp(this.health / this.maxHealth, 0, 1);
    this._bar.scale.x = 0.86 * ratio;
    // sprites always face camera automatically; shift fill to left-align
    this._bar.position.x = -(0.86 - this._bar.scale.x) / 2;
    const show = this.alive && ratio < 0.999;
    this._bar.visible = show;
    this._barBg.visible = show;
  }
}

export class EnemyManager {
  constructor(scene, colliders, effects, audio) {
    this.scene = scene;
    this.colliders = colliders;
    this.effects = effects;
    this.audio = audio;
    this.robots = [];
    this._pool = [];
    this._ray = new THREE.Raycaster();
    this.onPlayerDamage = null;     // (amount) => void
  }

  get aliveCount() { return this.robots.filter(r => r.alive).length; }
  get count() { return this.robots.length; }

  _obtain() {
    let r = this._pool.pop();
    if (!r) r = new Robot();
    return r;
  }

  /** Spawn `n` robots around the arena edge with given stats. */
  spawn(n, { speed, hp, fireRate }) {
    for (let i = 0; i < n; i++) {
      const r = this._obtain();
      r.reset(speed * randRange(0.85, 1.15), hp, fireRate);
      const ang = randRange(0, Math.PI * 2);
      const dist = randRange(ARENA_SIZE * 0.55, ARENA_SIZE * 0.85);
      r.group.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
      this.scene.add(r.group);
      this.robots.push(r);
    }
  }

  /** Raycast for the player's weapon. Returns nearest {point, robot, head, distance}. */
  raycast(origin, dir, maxDist) {
    this._ray.set(origin, dir);
    this._ray.far = maxDist;
    const meshes = [];
    for (const r of this.robots) if (r.alive) meshes.push(...r.hitMeshes);
    const hits = this._ray.intersectObjects(meshes, false);
    if (!hits.length) return null;
    const h = hits[0];
    return { point: h.point, robot: h.object.userData.robot, head: h.object.userData.head, distance: h.distance };
  }

  damage(robot, amount, head) {
    if (!robot.alive) return;
    robot.health -= amount * (head ? 2 : 1);
    if (robot.health <= 0) this._kill(robot);
  }

  _kill(robot) {
    robot.alive = false;
    robot.state = 'dead';
    robot.health = 0;
    robot._deadT = 1.2;
    const pos = robot.group.position.clone();
    pos.y = 1.1;
    this.effects.explosion(pos, 1.1);
  }

  update(dt, playerPos, playerAlive) {
    const sep = new THREE.Vector3();
    const toPlayer = new THREE.Vector3();

    for (let i = this.robots.length - 1; i >= 0; i--) {
      const r = this.robots[i];
      const g = r.group;

      if (r.state === 'dead') {
        // sink & shrink, then recycle
        r._deadT -= dt;
        g.position.y -= dt * 0.8;
        g.scale.multiplyScalar(Math.max(0, 1 - dt * 1.6));
        g.rotation.z += dt * 1.5;
        if (r._deadT <= 0) {
          this.scene.remove(g);
          this._pool.push(r);
          this.robots.splice(i, 1);
        }
        continue;
      }

      toPlayer.copy(playerPos).setY(0).sub(new THREE.Vector3(g.position.x, 0, g.position.z));
      const distToPlayer = toPlayer.length();
      toPlayer.normalize();

      // separation from nearby robots
      sep.set(0, 0, 0);
      for (const o of this.robots) {
        if (o === r || !o.alive) continue;
        const dx = g.position.x - o.group.position.x;
        const dz = g.position.z - o.group.position.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0 && d2 < 4) {
          const inv = 1 / Math.sqrt(d2);
          sep.x += dx * inv; sep.z += dz * inv;
        }
      }

      const inRange = distToPlayer <= r.attackRange;
      r.state = inRange ? 'attack' : 'approach';

      // movement
      let moved = false;
      if (!inRange && playerAlive) {
        const step = r.speed * dt;
        const dirx = toPlayer.x + sep.x * 0.6;
        const dirz = toPlayer.z + sep.z * 0.6;
        const len = Math.hypot(dirx, dirz) || 1;
        const nx = g.position.x + (dirx / len) * step;
        const nz = g.position.z + (dirz / len) * step;
        if (!this._blocked(nx, g.position.z)) g.position.x = nx;
        if (!this._blocked(g.position.x, nz)) g.position.z = nz;
        moved = true;
      } else if (sep.lengthSq() > 0.01) {
        // shuffle apart while attacking so they don't stack
        g.position.x += sep.x * dt * 0.6;
        g.position.z += sep.z * dt * 0.6;
      }
      g.position.x = clamp(g.position.x, -ARENA_SIZE + 1, ARENA_SIZE - 1);
      g.position.z = clamp(g.position.z, -ARENA_SIZE + 1, ARENA_SIZE - 1);

      // face the player (yaw)
      const yaw = Math.atan2(toPlayer.x, toPlayer.z);
      g.rotation.y = yaw;

      // walk animation
      if (moved) {
        r._walk += dt * 7 * (r.speed / 3);
        const sw = Math.sin(r._walk) * 0.5;
        r.legL.rotation.x = sw;
        r.legR.rotation.x = -sw;
        r.armL.rotation.x = -0.9 - Math.cos(r._walk) * 0.2;
        // footstep audio (throttled, near only)
        r._footPhase += dt * 7 * (r.speed / 3);
        if (r._footPhase > Math.PI) {
          r._footPhase -= Math.PI;
          if (distToPlayer < 22 && Math.random() < 0.5) this.audio?.footstep(distToPlayer);
        }
      } else {
        r.legL.rotation.x *= 0.85;
        r.legR.rotation.x *= 0.85;
      }

      // shooting
      if (r.state === 'attack' && playerAlive) {
        r._fireTimer -= dt;
        if (r._fireTimer <= 0) {
          r._fireTimer = (1 / r.fireRate) * randRange(0.7, 1.3);
          this._robotShoot(r, playerPos, distToPlayer);
        }
      }

      r.setHealthBarFacing();
    }
  }

  _robotShoot(robot, playerPos, dist) {
    const origin = new THREE.Vector3();
    robot.muzzle.getWorldPosition(origin);
    this.effects.muzzleFlash(origin, null, 0.6);

    // tracer toward the player's chest with some spread
    const target = playerPos.clone();
    target.y -= 0.2;
    target.x += randRange(-1, 1) * (dist * 0.03);
    target.y += randRange(-1, 1) * (dist * 0.02);
    target.z += randRange(-1, 1) * (dist * 0.03);
    this.effects.tracer(origin, target, 0xff6a3a);
    this.audio?.enemyShot(dist);

    // hit chance falls off with distance
    const hitChance = clamp(0.55 - dist * 0.012, 0.08, 0.5);
    if (Math.random() < hitChance && this.onPlayerDamage) {
      this.onPlayerDamage(randInt(5, 11));
    }
  }

  _blocked(x, z) {
    const R = 0.5;
    for (const c of this.colliders) {
      if (x > c.cx - c.hw - R && x < c.cx + c.hw + R &&
          z > c.cz - c.hd - R && z < c.cz + c.hd + R) return true;
    }
    return false;
  }

  clear() {
    for (const r of this.robots) { this.scene.remove(r.group); this._pool.push(r); }
    this.robots.length = 0;
  }
}
