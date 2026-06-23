// scene.js
// Builds the playable world: PBR ground, procedural sky/fog, lighting, an
// environment map (for metal reflections) and a set of cover obstacles. The
// obstacles double as collision colliders (AABBs) returned to the engine.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeGroundTextures, makeMetalTextures, randRange, randInt } from './utils.js';

export const ARENA_SIZE = 70; // half-extent of the square arena

export function buildWorld(renderer, lowSpec) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e1219);
  scene.fog = new THREE.FogExp2(0x10151c, 0.011);

  // Environment map for realistic PBR reflections on weapon & robots.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  // ---- Lighting -------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0x9fb4d0, 0x2a2620, 0.55);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
  sun.position.set(40, 60, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(lowSpec ? 1024 : 2048, lowSpec ? 1024 : 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 220;
  const s = 90;
  sun.shadow.camera.left = -s; sun.shadow.camera.right = s;
  sun.shadow.camera.top = s; sun.shadow.camera.bottom = -s;
  sun.shadow.bias = -0.0004;
  scene.add(sun);

  // warm fill from the opposite side
  const fill = new THREE.DirectionalLight(0x4a5a7a, 0.5);
  fill.position.set(-30, 20, -40);
  scene.add(fill);

  // ---- Sky dome (procedural gradient) --------------------------------
  const skyGeo = new THREE.SphereGeometry(400, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      top: { value: new THREE.Color(0x1b2a40) },
      bottom: { value: new THREE.Color(0x0a0d12) },
    },
    vertexShader: `varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
    fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 bottom;
      void main(){ float h = clamp(normalize(vP).y*0.5+0.5,0.0,1.0); gl_FragColor=vec4(mix(bottom,top,pow(h,0.6)),1.0);} `,
  });
  scene.add(new THREE.Mesh(skyGeo, skyMat));

  // ---- Ground (PBR with normal + roughness) --------------------------
  const gt = makeGroundTextures(512, ARENA_SIZE);
  const groundMat = new THREE.MeshStandardMaterial({
    map: gt.map, normalMap: gt.normalMap, roughnessMap: gt.roughnessMap,
    roughness: 1, metalness: 0.05, color: 0x6a6f78,
    normalScale: new THREE.Vector2(1.1, 1.1),
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_SIZE * 2, ARENA_SIZE * 2), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // grid accent for a "training ground" feel
  const grid = new THREE.GridHelper(ARENA_SIZE * 2, 40, 0x2a3850, 0x1b2230);
  grid.material.transparent = true;
  grid.material.opacity = 0.25;
  grid.position.y = 0.02;
  scene.add(grid);

  // ---- Boundary walls -------------------------------------------------
  const colliders = [];
  const wallMetal = makeMetalTextures('#3a3f47');
  const wallMat = new THREE.MeshStandardMaterial({
    map: wallMetal.map, roughnessMap: wallMetal.roughnessMap,
    color: 0x4b5159, metalness: 0.7, roughness: 0.6,
  });
  const wallH = 6, t = 2;
  const wallDefs = [
    [0, wallH / 2, -ARENA_SIZE, ARENA_SIZE * 2, wallH, t],
    [0, wallH / 2, ARENA_SIZE, ARENA_SIZE * 2, wallH, t],
    [-ARENA_SIZE, wallH / 2, 0, t, wallH, ARENA_SIZE * 2],
    [ARENA_SIZE, wallH / 2, 0, t, wallH, ARENA_SIZE * 2],
  ];
  for (const [x, y, z, w, h, d] of wallDefs) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    addCollider(colliders, m, w, h, d);
  }

  // ---- Cover crates / barriers / pillars ------------------------------
  const crateTex = makeMetalTextures('#6b5a3a');
  const crateMat = new THREE.MeshStandardMaterial({
    map: crateTex.map, roughnessMap: crateTex.roughnessMap,
    color: 0x8a7a52, metalness: 0.3, roughness: 0.8,
  });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x60656d, metalness: 0.1, roughness: 0.95 });
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x7a3b2e, metalness: 0.6, roughness: 0.5 });

  const obstacles = new THREE.Group();
  scene.add(obstacles);

  const placed = [];
  const tooClose = (x, z, r) => placed.some(p => (x - p.x) ** 2 + (z - p.z) ** 2 < (r + p.r) ** 2)
    || (x * x + z * z) < 64; // keep spawn center clear

  for (let i = 0; i < 26; i++) {
    let x, z, tries = 0;
    const r = randRange(1.4, 3.2);
    do { x = randRange(-ARENA_SIZE + 6, ARENA_SIZE - 6); z = randRange(-ARENA_SIZE + 6, ARENA_SIZE - 6); tries++; }
    while (tooClose(x, z, r) && tries < 20);
    if (tries >= 20) continue;
    placed.push({ x, z, r });

    const kind = randInt(0, 2);
    let mesh;
    if (kind === 0) {
      const h = randRange(1.2, 2.4), w = randRange(1.4, 2.6);
      mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), crateMat);
      mesh.position.set(x, h / 2, z);
      mesh.rotation.y = randRange(0, Math.PI);
      addCollider(colliders, mesh, w, h, w);
    } else if (kind === 1) {
      const w = randRange(3, 6), h = randRange(1.6, 2.6), d = randRange(0.5, 0.9);
      mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), concreteMat);
      mesh.position.set(x, h / 2, z);
      mesh.rotation.y = randRange(0, Math.PI);
      addCollider(colliders, mesh, Math.max(w, d), h, Math.max(w, d));
    } else {
      const rad = randRange(0.5, 0.8), h = randRange(1.1, 1.5);
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, h, 14), barrelMat);
      mesh.position.set(x, h / 2, z);
      addCollider(colliders, mesh, rad * 2, h, rad * 2);
    }
    mesh.castShadow = mesh.receiveShadow = true;
    obstacles.add(mesh);
  }

  return { scene, sun, colliders, obstacles, ground };
}

// Store an axis-aligned bounding box collider with a little padding.
function addCollider(list, mesh, w, h, d) {
  list.push({
    mesh,
    min: new THREE.Vector3(mesh.position.x - w / 2, 0, mesh.position.z - d / 2),
    max: new THREE.Vector3(mesh.position.x + w / 2, h, mesh.position.z + d / 2),
    cx: mesh.position.x, cz: mesh.position.z,
    hw: w / 2, hd: d / 2,
  });
}
