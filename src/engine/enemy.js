// enemy.js
// Robot enemies built from a REAL downloaded model: three.js "RobotExpressive"
// (CC0). Each robot is a cloned, skinned, animated mech (Walking / Running /
// Death clips) that steers toward the player with separation + obstacle
// avoidance, stops at range to shoot tracers from an attached rifle, takes
// localised damage via cheap invisible hitboxes (head x2), and plays its Death
// animation before being recycled. Robot instances are pooled across waves.

import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { randRange, randInt, clamp } from './utils.js';
import { ARENA_SIZE } from './scene.js';

const TARGET_HEIGHT = 1.9;  // metres tall

class Robot {
  constructor(gltf) {
    this.group = new THREE.Group();

    // --- model (cloned so skinned meshes are independent) ---
    this.root = cloneSkeleton(gltf.scene);
    this.group.add(this.root);
    this.root.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.frustumCulled = true; } });

    // auto-scale to a consistent height and stand feet on the ground
    let box = new THREE.Box3().setFromObject(this.root);
    const size = box.getSize(new THREE.Vector3());
    const s = TARGET_HEIGHT / size.y;
    this.root.scale.setScalar(s);
    box = new THREE.Box3().setFromObject(this.root);
    this.root.position.y -= box.min.y;
    this.height = TARGET_HEIGHT;

    // --- animations (look up by name with index fallback) ---
    this.mixer = new THREE.AnimationMixer(this.root);
    const byName = (n) => gltf.animations.find((a) => a.name === n);
    const clips = {
      idle: byName('Idle') || gltf.animations[0],
      walk: byName('Walking') || gltf.animations[0],
      run: byName('Running') || byName('Walking'),
      death: byName('Death'),
      punch: byName('Punch'),
    };
    this.actions = {};
    for (const k in clips) if (clips[k]) this.actions[k] = this.mixer.clipAction(clips[k]);
    this._current = null;

    // --- attached rifle (so the robot is visibly armed) ---
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x26282d, metalness: 0.85, roughness: 0.4 });
    const rifle = new THREE.Group();
    const rbody = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.5), gunMat);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.35, 10), gunMat);
    barrel.rotation.x = Math.PI / 2; barrel.position.z = 0.4;
    const rmag = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.08), gunMat);
    rmag.position.set(0, -0.13, 0.05);
    rifle.add(rbody, barrel, rmag);
    rifle.position.set(0.22, this.height * 0.62, 0.18);
    this.group.add(rifle);
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.02, 0.58);
    rifle.add(this.muzzle);

    // --- invisible hitboxes for cheap, reliable raycasting ---
    const hbMat = new THREE.MeshBasicMaterial({ visible: false });
    this.bodyHit = new THREE.Mesh(new THREE.BoxGeometry(0.7, this.height * 0.62, 0.5), hbMat);
    this.bodyHit.position.y = this.height * 0.42;
    this.headHit = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.4, 0.42), hbMat);
    this.headHit.position.y = this.height * 0.88;
    for (const h of [this.bodyHit, this.headHit]) { h.userData.robot = this; this.group.add(h); }
    this.headHit.userData.head = true;
    this.hitMeshes = [this.bodyHit, this.headHit];

    // --- floating health bar ---
    this._barBg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x000000, depthTest: false, transparent: true, opacity: 0.6 }));
    this._barBg.position.set(0, this.height + 0.25, 0);
    this._barBg.scale.set(0.9, 0.1, 1);
    this._barBg.renderOrder = 999;
    this._bar = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xff3b34, depthTest: false }));
    this._bar.position.set(0, this.height + 0.25, 0.001);
    this._bar.scale.set(0.86, 0.07, 1);
    this._bar.renderOrder = 1000;
    this.group.add(this._barBg, this._bar);

    this.reset(2.4, 60, 0.6);
  }

  _play(name, fade = 0.25) {
    const act = this.actions[name];
    if (!act || this._current === act) return;
    act.reset();
    act.enabled = true;
    act.setEffectiveWeight(1);
    if (name === 'death') { act.setLoop(THREE.LoopOnce); act.clampWhenFinished = true; }
    else act.setLoop(THREE.LoopRepeat);
    if (this._current) this._current.crossFadeTo(act, fade, false);
    act.play();
    this._current = act;
  }

  reset(speed, hp, fireRate) {
    this.maxHealth = hp;
    this.health = hp;
    this.speed = speed;
    this.fireRate = fireRate;
    this.state = 'approach';
    this.alive = true;
    this._fireTimer = randRange(0.6, 1.6);
    this._footPhase = 0;
    this._deadT = 0;
    this.attackRange = randRange(12, 18);
    this.group.visible = true;
    this.group.scale.setScalar(1);
    this.bodyHit.userData.dead = false;
    this._current = null;
    for (const k in this.actions) this.actions[k].stop();
    this._play('walk', 0);
  }

  setHealthBar() {
    const ratio = clamp(this.health / this.maxHealth, 0, 1);
    this._bar.scale.x = 0.86 * ratio;
    this._bar.position.x = -(0.86 - this._bar.scale.x) / 2;
    const show = this.alive && ratio < 0.999;
    this._bar.visible = show;
    this._barBg.visible = show;
  }
}

export class EnemyManager {
  constructor(scene, colliders, effects, audio, gltf) {
    this.scene = scene;
    this.colliders = colliders;
    this.effects = effects;
    this.audio = audio;
    this.gltf = gltf;
    this.robots = [];
    this._pool = [];
    this._ray = new THREE.Raycaster();
    this.onPlayerDamage = null;
  }

  get aliveCount() { return this.robots.filter((r) => r.alive).length; }

  _obtain() {
    return this._pool.pop() || new Robot(this.gltf);
  }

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

  raycast(origin, dir, maxDist) {
    this._ray.set(origin, dir);
    this._ray.far = maxDist;
    const meshes = [];
    for (const r of this.robots) if (r.alive) meshes.push(...r.hitMeshes);
    const hits = this._ray.intersectObjects(meshes, false);
    if (!hits.length) return null;
    const h = hits[0];
    return { point: h.point, robot: h.object.userData.robot, head: !!h.object.userData.head, distance: h.distance };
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
    robot._play('death', 0.15);
    const deathDur = robot.actions.death ? robot.actions.death.getClip().duration : 1.0;
    robot._deadT = deathDur + 0.6;
    const pos = robot.group.position.clone();
    pos.y = 1.0;
    this.effects.explosion(pos, 1.0);
  }

  update(dt, playerPos, playerAlive) {
    const sep = new THREE.Vector3();
    const toPlayer = new THREE.Vector3();

    for (let i = this.robots.length - 1; i >= 0; i--) {
      const r = this.robots[i];
      r.mixer.update(dt);
      const g = r.group;

      if (r.state === 'dead') {
        r._deadT -= dt;
        if (r._deadT <= 0) {
          this.scene.remove(g);
          this._pool.push(r);
          this.robots.splice(i, 1);
        } else {
          r.setHealthBar();
        }
        continue;
      }

      toPlayer.set(playerPos.x - g.position.x, 0, playerPos.z - g.position.z);
      const distToPlayer = toPlayer.length();
      toPlayer.normalize();

      // separation from neighbours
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

      let moving = false;
      if (!inRange && playerAlive) {
        const step = r.speed * dt;
        const dirx = toPlayer.x + sep.x * 0.6;
        const dirz = toPlayer.z + sep.z * 0.6;
        const len = Math.hypot(dirx, dirz) || 1;
        const nx = g.position.x + (dirx / len) * step;
        const nz = g.position.z + (dirz / len) * step;
        if (!this._blocked(nx, g.position.z)) g.position.x = nx;
        if (!this._blocked(g.position.x, nz)) g.position.z = nz;
        moving = true;
      } else if (sep.lengthSq() > 0.01) {
        g.position.x += sep.x * dt * 0.5;
        g.position.z += sep.z * dt * 0.5;
      }
      g.position.x = clamp(g.position.x, -ARENA_SIZE + 1, ARENA_SIZE - 1);
      g.position.z = clamp(g.position.z, -ARENA_SIZE + 1, ARENA_SIZE - 1);

      // face the player
      g.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);

      // locomotion animation
      if (moving) {
        r._play(r.speed > 4 ? 'run' : 'walk', 0.2);
        r._footPhase += dt * (r.speed > 4 ? 8 : 6);
        if (r._footPhase > Math.PI) {
          r._footPhase -= Math.PI;
          if (distToPlayer < 22 && Math.random() < 0.5) this.audio?.footstep(distToPlayer);
        }
      } else {
        r._play('idle', 0.25);
      }

      // shooting
      if (r.state === 'attack' && playerAlive) {
        r._fireTimer -= dt;
        if (r._fireTimer <= 0) {
          r._fireTimer = (1 / r.fireRate) * randRange(0.7, 1.3);
          this._robotShoot(r, playerPos, distToPlayer);
        }
      }

      r.setHealthBar();
    }
  }

  _robotShoot(robot, playerPos, dist) {
    const origin = new THREE.Vector3();
    robot.muzzle.getWorldPosition(origin);
    this.effects.muzzleFlash(origin, null, 0.6);

    const target = playerPos.clone();
    target.y -= 0.2;
    target.x += randRange(-1, 1) * (dist * 0.03);
    target.y += randRange(-1, 1) * (dist * 0.02);
    target.z += randRange(-1, 1) * (dist * 0.03);
    this.effects.tracer(origin, target, 0xff6a3a);
    this.audio?.enemyShot(dist);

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
