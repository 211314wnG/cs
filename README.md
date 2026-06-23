# CS · Robot Shooter

A first-person wave shooter built with **Three.js + React + Vite**. Defend the
arena against waves of armed tactical robots that march toward you and open
fire. Every asset — weapon, robots, textures, sky and **all sound effects** —
is generated **procedurally at runtime**, so the project ships with zero binary
assets and is trivial to host as a static site.

## Features

- **First-person controls** — WASD move, mouse look (pointer lock), sprint, head-bob.
- **Automatic rifle** — 30-round mag, `R` to reload, real recoil (weapon kick +
  camera view-punch), muzzle flash, ejected brass shells, raycast hits with
  headshot (×2) damage.
- **Robot AI** — procedural mechs spawn around the arena edge, steer toward you
  with separation + obstacle avoidance, stop in range to fire tracers, take
  localised damage and explode on death. Bodies are pooled across waves.
- **Wave progression** — each cleared wave raises enemy count, speed, HP and
  fire-rate. Game over screen shows kills and waves survived.
- **Rendering** — PCF soft shadows, ACES tone-mapping, `RoomEnvironment` PBR
  reflections, procedural gradient sky, post-processing (UnrealBloom + SMAA),
  particle systems (sparks, shells, debris, drifting dust).
- **Procedural audio** — Web Audio synthesised gunshots (with reverb tail),
  enemy fire / footsteps / explosions attenuated by distance.
- **Adaptive quality** — mobile devices auto-drop post-processing & shadow res
  and switch to on-screen joystick + drag-look touch controls.

## Controls

| Input | Action |
| --- | --- |
| `W A S D` | Move |
| Mouse | Look |
| Left click (hold) | Auto fire |
| `R` | Reload |
| `Shift` | Sprint |
| `Esc` | Pause / release mouse |

## Develop

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # outputs to dist/
npm run preview  # preview the production build
```

## Deploy

Pushing to the tracked branch triggers `.github/workflows/deploy.yml`, which
builds with Vite and publishes `dist/` to **GitHub Pages**. Enable Pages in the
repo settings with **Source: GitHub Actions**. The Vite `base` is relative
(`./`) so it works from any sub-path (e.g. `https://<user>.github.io/cs/`).

## Project structure

```
index.html
src/
  main.jsx              React entry
  App.jsx               UI shell + engine host
  index.css             HUD / menu styles
  components/
    HUD.jsx             ammo / health / score / crosshair
    Overlays.jsx        loading / start / pause / game-over
  engine/
    Game.js             orchestrator: renderer, post-fx, loop, waves, input
    scene.js            arena, lighting, PBR ground, cover, colliders
    player.js           FPS controller + collision + health
    weapon.js           procedural rifle, recoil, reload, fire
    enemy.js            robot model, AI, pooling, raycast damage
    effects.js          particles: muzzle, sparks, shells, debris, dust
    audio.js            Web Audio synthesised SFX
    utils.js            math, device detection, procedural textures, pool
```
