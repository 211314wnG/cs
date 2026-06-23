// Game.js
// Top-level engine orchestrator. Owns the renderer, post-processing stack,
// world, player, weapon and enemy manager, and drives the main loop, the wave
// progression and the input handling. Communicates with the React UI through
// plain callbacks (onHud / onPhase) — no React imports here.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { buildWorld } from './scene.js';
import { Player } from './player.js';
import { Weapon } from './weapon.js';
import { EnemyManager } from './enemy.js';
import { EffectsManager } from './effects.js';
import { AudioManager } from './audio.js';
import { isMobile, clamp } from './utils.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Game {
  constructor(canvas, { onHud, onPhase } = {}) {
    this.canvas = canvas;
    this.onHud = onHud || (() => {});
    this.onPhase = onPhase || (() => {});
    this.lowSpec = isMobile();
    this.mode = isMobile() ? 'touch' : 'pc';   // control scheme

    this.running = false;
    this.started = false;
    this._raf = 0;
    this._clock = new THREE.Clock();
    this._firing = false;
    this._kills = 0;
    this._wave = 0;
    this._betweenWaves = false;
    this._waveDelay = 0;
    this._hudAccum = 0;
  }

  // ------------------------------------------------------------------
  async init(onProgress = () => {}) {
    const step = async (p, text) => { onProgress(p, text); await sleep(120); };

    await step(0.05, 'Initialising renderer…');
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: !this.lowSpec, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.lowSpec ? 1.3 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;

    await step(0.2, 'Generating environment map…');
    const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 600);
    camera.position.set(0, 1.7, 0);
    this.camera = camera;

    await step(0.45, 'Building arena & PBR textures…');
    const world = buildWorld(renderer, this.lowSpec);
    this.scene = world.scene;
    this.sun = world.sun;
    this.colliders = world.colliders;
    this.scene.add(camera);

    await step(0.5, 'Loading audio engine…');
    this.audio = new AudioManager();
    this.effects = new EffectsManager(this.scene, this.audio);

    // --- Download the real models + recorded gunshot ------------------
    const base = import.meta.env.BASE_URL || './';
    const url = (p) => base + p;
    const loader = new GLTFLoader();
    const loadGLTF = (p) => loader.loadAsync(url(p));

    onProgress(0.55, 'Downloading weapon model (AK47)…');
    const [gunGltf, muzzleGltf, robotGltf] = await Promise.all([
      loadGLTF('models/ak47.glb'),
      loadGLTF('models/muzzle_flash.glb'),
      loadGLTF('models/RobotExpressive.glb'),
      this.audio.preloadSample(url('sounds/ak47_shot.wav'), 'gun'),
    ]);
    gunGltf.scene.animations = gunGltf.animations;

    await step(0.78, 'Assembling weapon…');
    this.player = new Player(camera, this.canvas, this.colliders);
    this.weapon = new Weapon(camera, this.effects, this.audio, {
      gunScene: gunGltf.scene,
      muzzleScene: muzzleGltf.scene,
    });
    this.weapon.onFire = (origin, dir, dmg) => this._resolveShot(origin, dir, dmg);

    await step(0.88, 'Spinning up robot AI…');
    this.enemies = new EnemyManager(this.scene, this.colliders, this.effects, this.audio, robotGltf);
    this.enemies.onPlayerDamage = (amt) => this._onPlayerDamage(amt);

    await step(0.95, 'Compiling shaders & post-processing…');
    this._setupComposer();
    renderer.compile(this.scene, camera);

    this._bindInput();
    window.addEventListener('resize', this._onResize = () => this._resize());

    await step(1.0, 'Ready.');
    this._loop();                 // render the backdrop behind the menu
    this.onPhase('ready');
  }

  _setupComposer() {
    if (this.lowSpec) { this.composer = null; return; }
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.6, 0.7, 0.85
    );
    this.bloom = bloom;
    composer.addPass(bloom);
    composer.addPass(new SMAAPass(window.innerWidth, window.innerHeight));
    composer.addPass(new OutputPass());
    composer.setPixelRatio(this.renderer.getPixelRatio());
    composer.setSize(window.innerWidth, window.innerHeight);
    this.composer = composer;
  }

  // ------------------------------------------------------------------
  // Input
  _bindInput() {
    this._onDown = (e) => {
      if (!this.running || e.button !== 0) return;
      this._firing = true;
    };
    this._onUp = (e) => { if (e.button === 0) this._firing = false; };
    this._onKey = (e) => {
      if (!this.running) return;
      if (e.code === 'KeyR') this.weapon.reload();
    };
    this._onMove = (e) => {
      if (this.player?.isLocked) this.weapon.addSway(e.movementX || 0, e.movementY || 0);
    };
    this._onLockChange = () => {
      if (this.mode !== 'pc') return;   // touch mode ignores pointer lock
      const locked = this.player.isLocked;
      if (this.started && this.player.alive) {
        this.running = locked;
        this.onPhase(locked ? 'resumed' : 'paused');
      }
    };

    this.canvas.addEventListener('mousedown', this._onDown);
    window.addEventListener('mouseup', this._onUp);
    window.addEventListener('keydown', this._onKey);
    document.addEventListener('mousemove', this._onMove);
    document.addEventListener('pointerlockchange', this._onLockChange);
  }

  /**
   * Called from the React "Deploy"/"Resume" buttons (a user gesture).
   * `mode` is 'pc' or 'touch' and decides the control scheme.
   */
  requestStart(mode) {
    if (mode) this.mode = mode;
    this.audio.init();
    this.audio.resume();
    if (!this.started) {
      this.started = true;
      this._kills = 0;
      this._wave = 0;
      this._betweenWaves = true;
      this._waveDelay = 1.2;
    }
    if (this.mode === 'touch') {
      // No pointer lock on touch — run directly; look via drag, move via joystick.
      this._bindTouchLook();
      this.running = true;
      this.onPhase('resumed');
    } else {
      this.player.lock();
    }
  }

  /** Switch control scheme on the fly (React detects mouse/keyboard vs touch). */
  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (!this.started) return;
    if (mode === 'touch') {
      this._bindTouchLook();
      if (this.player.isLocked) this.player.unlock();
      this.running = this.player.alive;
    }
    // switching to 'pc' mid-game keeps running; the user can click to pointer-lock
  }

  // ---- Touch drag-look (movement comes from the DOM joystick) --------
  _bindTouchLook() {
    if (this._touchBound) return;
    this._touchBound = true;
    this._yaw = this.camera.rotation.y; this._pitch = 0;
    this._lookId = null; this._lookPrev = { x: 0, y: 0 };

    const onStart = (e) => {
      if (this._lookId !== null) return;
      const t = e.changedTouches[0];
      this._lookId = t.identifier; this._lookPrev = { x: t.clientX, y: t.clientY };
    };
    const onMove = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== this._lookId) continue;
        this._yaw -= (t.clientX - this._lookPrev.x) * 0.005;
        this._pitch = clamp(this._pitch - (t.clientY - this._lookPrev.y) * 0.005, -1.4, 1.4);
        this._lookPrev = { x: t.clientX, y: t.clientY };
      }
    };
    const onEnd = (e) => {
      for (const t of e.changedTouches) if (t.identifier === this._lookId) this._lookId = null;
    };
    this.canvas.addEventListener('touchstart', onStart, { passive: true });
    this.canvas.addEventListener('touchmove', onMove, { passive: true });
    this.canvas.addEventListener('touchend', onEnd, { passive: true });
    this.canvas.addEventListener('touchcancel', onEnd, { passive: true });
  }

  // touch UI helpers (called by the React joystick / buttons)
  touchFire(down) { this._firing = down; }
  touchReload() { this.weapon?.reload(); }
  setTouchMove(x, y) { if (this.player) { this.player.touchMove.x = x; this.player.touchMove.y = y; } }

  // ------------------------------------------------------------------
  // Combat resolution: raycast the world + robots, apply damage & FX.
  _resolveShot(origin, dir, damage) {
    const hit = this.enemies.raycast(origin, dir, this.weapon.range);
    // also test world colliders so bullets stop at walls
    let wallDist = Infinity;
    const ray = new THREE.Ray(origin, dir);
    const tmp = new THREE.Vector3();
    for (const c of this.colliders) {
      const box = new THREE.Box3(c.min, c.max);
      const p = ray.intersectBox(box, tmp);
      if (p) { const d = origin.distanceTo(p); if (d < wallDist) wallDist = d; }
    }

    if (hit && hit.distance < wallDist) {
      this.enemies.damage(hit.robot, damage, hit.head);
      this.effects.sparks(hit.point, dir.clone().negate(), 10, hit.head ? 0xff5555 : 0xffd27a, 1);
      this.effects.tracer(origin, hit.point, 0xfff0b0);
      this.audio.hit();
      if (!hit.robot.alive) this._kills++;
      this._lastHit = { head: hit.head, t: performance.now() };
      this.onPhase('hitmarker', { head: hit.head, kill: !hit.robot.alive });
    } else {
      const end = isFinite(wallDist)
        ? origin.clone().addScaledVector(dir, wallDist)
        : origin.clone().addScaledVector(dir, 60);
      this.effects.tracer(origin, end, 0xfff0b0);
      if (isFinite(wallDist)) this.effects.sparks(end, dir.clone().negate(), 6, 0xbfc6d0, 0.7);
    }
  }

  _onPlayerDamage(amount) {
    if (!this.player.alive || !this.running) return;
    this.player.damage(amount);
    this.audio.playerHurt();
    this.onPhase('hurt');
    if (!this.player.alive) this._gameOver();
  }

  _gameOver() {
    this.running = false;
    this._firing = false;
    this.player.unlock();
    this.onPhase('gameover', { kills: this._kills, wave: this._wave });
  }

  // ------------------------------------------------------------------
  // Waves
  _updateWaves(dt) {
    if (this._betweenWaves) {
      this._waveDelay -= dt;
      if (this._waveDelay <= 0) this._startNextWave();
      return;
    }
    if (this.enemies.aliveCount === 0) {
      this._betweenWaves = true;
      this._waveDelay = 3.5;
      this.onPhase('wavecleared', { wave: this._wave });
    }
  }

  _startNextWave() {
    this._betweenWaves = false;
    this._wave++;
    const w = this._wave;
    const count = Math.min(4 + Math.floor(w * 1.6), this.lowSpec ? 10 : 22);
    const speed = clamp(2.4 + w * 0.22, 2.4, 6.5);
    const hp = 60 + w * 16;
    const fireRate = clamp(0.45 + w * 0.05, 0.45, 1.4);
    this.enemies.spawn(count, { speed, hp, fireRate });
    this.onPhase('wavestart', { wave: w, count });
  }

  // ------------------------------------------------------------------
  _loop() {
    this._raf = requestAnimationFrame(() => this._loop());
    const dt = Math.min(this._clock.getDelta(), 0.05);

    if (this.running && this.player.alive) {
      // touch look (PC uses PointerLockControls)
      if (this.mode === 'touch' && this._touchBound) {
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y = this._yaw;
        this.camera.rotation.x = this._pitch;
      }
      this.player.update(dt);
      this.weapon.update(dt);

      // automatic fire
      if (this._firing) this.weapon.fire();

      // apply recoil view-punch on top of pointer-lock orientation
      const punch = this.weapon.consumeViewPunch();
      if (punch.dpitch || punch.dyaw) {
        this.camera.rotateX(punch.dpitch);
        this.camera.rotateY(punch.dyaw);
      }

      this.enemies.update(dt, this.camera.position, this.player.alive);
      this._updateWaves(dt);

      // push HUD ~12fps
      this._hudAccum += dt;
      if (this._hudAccum > 0.08) { this._hudAccum = 0; this._emitHud(); }
    } else {
      // idle weapon bob in menus
      this.weapon?.update(dt);
    }

    this.effects.update(dt);
    this.effects.setListener(this.camera.position);

    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  _emitHud() {
    this.onHud({
      health: Math.round(this.player.health),
      maxHealth: this.player.maxHealth,
      ammo: this.weapon.ammo,
      mag: this.weapon.magSize,
      reserve: this.weapon.reserve,
      reloading: this.weapon.isReloading,
      kills: this._kills,
      wave: this._wave,
      enemies: this.enemies.aliveCount,
    });
  }

  restart(mode) {
    if (mode) this.mode = mode;
    this.enemies.clear();
    this.player.reset();
    this.weapon.reset();
    this._kills = 0;
    this._wave = 0;
    this._betweenWaves = true;
    this._waveDelay = 1.0;
    this.started = true;
    this._emitHud();
    if (this.mode === 'touch') {
      this._bindTouchLook();
      this.running = true;
      this.onPhase('resumed');
    } else {
      this.running = true;
      this.player.lock();
    }
  }

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('mousedown', this._onDown);
    window.removeEventListener('mouseup', this._onUp);
    window.removeEventListener('keydown', this._onKey);
    document.removeEventListener('mousemove', this._onMove);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    this.player?.dispose();
    this.renderer?.dispose();
  }
}
