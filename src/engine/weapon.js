// weapon.js
// First-person weapon driven by a REAL downloaded AK47 glTF model
// (CC BY 4.0, "Ak47" by kursat_sokmen — see CREDITS.md). The model ships with
// three baked animation clips: [0] shoot, [1] idle, [2] reload. On top of those
// we add an additive recoil kick, a camera view-punch, the glTF muzzle-flash
// mesh, a point light, ejected shells and the recorded gunshot sample.

import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;

export class Weapon {
  constructor(camera, effects, audio, assets) {
    this.camera = camera;
    this.effects = effects;
    this.audio = audio;

    this.model = assets.gunScene;        // gltf.scene (with .animations)
    this.clips = assets.gunScene.animations || assets.gunClips || [];
    this.flash = assets.muzzleScene;     // gltf muzzle-flash scene

    this.magSize = 30;
    this.ammo = this.magSize;
    this.reserve = 180;
    this.damage = 26;
    this.fireRate = 0.1;                  // seconds between rounds
    this.range = 300;

    this._cooldown = 0;
    this._reloading = false;
    this._reloadT = 0;
    this.onFire = null;

    this._recoilKick = 0;
    this._viewPitch = 0;
    this._viewYaw = 0;
    this._lastPitch = 0;
    this._lastYaw = 0;
    this._flashLife = 0;

    this._setup();
  }

  _setup() {
    const m = this.model;
    // Transform values taken from the original three-fps project so the rig
    // sits naturally in view.
    m.scale.setScalar(0.05);
    m.position.set(0.04, -0.02, 0);
    m.setRotationFromEuler(new THREE.Euler(deg(5), deg(185), 0));
    m.traverse((c) => {
      if (c.isMesh || c.isSkinnedMesh) {
        c.castShadow = true;
        c.frustumCulled = false;
        if (c.material) c.material.envMapIntensity = 1.2;
      }
    });
    this.camera.add(m);
    this._basePos = m.position.clone();

    // Animations
    this.mixer = new THREE.AnimationMixer(m);
    const clip = (i) => (this.clips[i] ? this.mixer.clipAction(this.clips[i]) : null);
    this.actShoot = clip(0);
    this.actIdle = clip(1);
    this.actReload = clip(2);
    if (this.actShoot) { this.actShoot.setLoop(THREE.LoopOnce); this.actShoot.clampWhenFinished = false; }
    if (this.actReload) { this.actReload.setLoop(THREE.LoopOnce); this.actReload.clampWhenFinished = true; }
    if (this.actIdle) this.actIdle.play();
    this._reloadDuration = this.clips[2] ? this.clips[2].duration : 2.1;

    // Muzzle flash mesh (in model-local space, before the 0.05 scale)
    if (this.flash) {
      this.flash.position.set(-0.3, -0.5, 8.3);
      this.flash.rotateY(Math.PI);
      this.flash.traverse((c) => {
        if (c.isMesh && c.material) {
          c.material.blending = THREE.AdditiveBlending;
          c.material.transparent = true;
          c.material.depthWrite = false;
        }
      });
      this.flash.visible = false;
      m.add(this.flash);
    }
    // Muzzle anchor (world position for tracers / sparks / light)
    this.muzzleAnchor = new THREE.Object3D();
    this.muzzleAnchor.position.set(-0.3, -0.5, 8.3);
    m.add(this.muzzleAnchor);
  }

  get isReloading() { return this._reloading; }

  fire() {
    if (this._reloading || this._cooldown > 0) return false;
    if (this.ammo <= 0) { this._cooldown = 0.2; this.reload(); return false; }

    this.ammo--;
    this._cooldown = this.fireRate;

    // replay the baked shoot animation
    if (this.actShoot) { this.actShoot.reset(); this.actShoot.play(); }

    // muzzle flash mesh
    if (this.flash) {
      this.flash.visible = true;
      this._flashLife = this.fireRate;
      this.flash.rotation.z = Math.random() * Math.PI;
      const s = 0.8 + Math.random() * 0.7;
      this.flash.scale.set(s, 1, 1);
    }

    // world muzzle transform
    const origin = new THREE.Vector3();
    this.muzzleAnchor.getWorldPosition(origin);
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    dir.x += (Math.random() - 0.5) * 0.008;
    dir.y += (Math.random() - 0.5) * 0.008;
    dir.normalize();

    // light + shell + sound
    this.effects.flashLight(origin, 1);
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    this.effects.ejectShell(origin.clone().addScaledVector(right, -0.05), right);
    this.audio?.gunshot();

    // recoil
    this._recoilKick = Math.min(this._recoilKick + 0.05, 0.12);
    this._viewPitch += 0.011 + Math.random() * 0.005;
    this._viewYaw += (Math.random() - 0.5) * 0.01;

    if (this.onFire) this.onFire(origin, dir, this.damage);
    return true;
  }

  reload() {
    if (this._reloading || this.ammo === this.magSize || this.reserve <= 0) return;
    this._reloading = true;
    this._reloadT = this._reloadDuration;
    if (this.actReload) { this.actReload.reset(); this.actReload.play(); }
    this.audio?.reload();
  }

  update(dt) {
    this.mixer.update(dt);
    if (this._cooldown > 0) this._cooldown -= dt;

    if (this._reloading) {
      this._reloadT -= dt;
      if (this._reloadT <= 0) {
        const need = this.magSize - this.ammo;
        const take = Math.min(need, this.reserve);
        this.ammo += take;
        this.reserve -= take;
        this._reloading = false;
        if (this.actReload) this.actReload.stop();
        if (this.actIdle) this.actIdle.reset().play();
      }
    }

    // additive recoil kick on the model root (composes with baked anim)
    this._recoilKick = THREE.MathUtils.lerp(this._recoilKick, 0, dt * 10);
    this.model.position.z = this._basePos.z + this._recoilKick;
    this.model.position.y = this._basePos.y - this._recoilKick * 0.3;

    // muzzle flash fade
    if (this.flash && this.flash.visible) {
      this._flashLife = Math.max(0, this._flashLife - dt);
      const ratio = this._flashLife / this.fireRate;
      this.flash.traverse((c) => { if (c.isMesh && c.material) c.material.opacity = ratio; });
      if (ratio <= 0.01) this.flash.visible = false;
    }

    this._viewPitch = THREE.MathUtils.lerp(this._viewPitch, 0, dt * 6);
    this._viewYaw = THREE.MathUtils.lerp(this._viewYaw, 0, dt * 6);
  }

  /** Incremental camera rotation for recoil (applied on top of look controls). */
  consumeViewPunch() {
    const dpitch = this._viewPitch - this._lastPitch;
    const dyaw = this._viewYaw - this._lastYaw;
    this._lastPitch = this._viewPitch;
    this._lastYaw = this._viewYaw;
    return { dpitch, dyaw };
  }

  // kept for API compatibility (mouse sway is subtle with a real model)
  addSway() {}

  reset() {
    this.ammo = this.magSize;
    this.reserve = 180;
    this._reloading = false;
    this._cooldown = 0;
    if (this.actReload) this.actReload.stop();
    if (this.actShoot) this.actShoot.stop();
    if (this.actIdle) this.actIdle.reset().play();
  }
}
