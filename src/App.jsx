// App.jsx
// React shell that hosts the imperative Three.js engine and renders all UI
// (loading screen, menus, HUD, touch controls) on top of the game canvas.
//
// Input mode is detected dynamically: using the mouse or keyboard switches to
// "pc" mode (touch buttons hidden, pointer-lock look); tapping the screen
// switches to "touch" mode (joystick + fire button shown, drag to look).

import { useEffect, useRef, useState, useCallback } from 'react';
import { Game } from './engine/Game.js';
import { isMobile } from './engine/utils.js';
import HUD from './components/HUD.jsx';
import Joystick from './components/Joystick.jsx';
import {
  LoadingOverlay, StartOverlay, PauseOverlay, GameOverOverlay,
} from './components/Overlays.jsx';

const EMPTY_HUD = {
  health: 100, maxHealth: 100, ammo: 30, mag: 30, reserve: 180,
  reloading: false, kills: 0, wave: 0, enemies: 0,
};

export default function App() {
  const canvasRef = useRef(null);
  const gameRef = useRef(null);

  const [phase, setPhase] = useState('loading');
  const [load, setLoad] = useState({ progress: 0, text: 'Booting…' });
  const [hud, setHud] = useState(EMPTY_HUD);
  const [hitmarker, setHitmarker] = useState({ t: 0, head: false });
  const [hurtKey, setHurtKey] = useState(0);
  const [banner, setBanner] = useState(null);
  const [stats, setStats] = useState({ kills: 0, wave: 0 });
  const [inputMode, setInputMode] = useState(isMobile() ? 'touch' : 'pc');
  const inputModeRef = useRef(inputMode);
  inputModeRef.current = inputMode;

  const onPhase = useCallback((type, data) => {
    switch (type) {
      case 'ready': setPhase('ready'); break;
      case 'resumed': setPhase('playing'); break;
      case 'paused': setPhase((p) => (p === 'gameover' ? p : 'paused')); break;
      case 'gameover': setStats(data); setPhase('gameover'); break;
      case 'wavestart':
        setBanner({ key: `w${data.wave}-${Date.now()}`, title: `WAVE ${data.wave}`, sub: `${data.count} HOSTILES INCOMING` });
        setTimeout(() => setBanner(null), 2600);
        break;
      case 'wavecleared':
        setBanner({ key: `c${data.wave}-${Date.now()}`, title: 'WAVE CLEARED', sub: 'REGROUP — NEXT WAVE INBOUND' });
        setTimeout(() => setBanner(null), 2600);
        break;
      case 'hitmarker': setHitmarker({ t: Date.now(), head: data.head }); break;
      case 'hurt': setHurtKey(Date.now()); break;
      default: break;
    }
  }, []);

  // Boot the engine once.
  useEffect(() => {
    const game = new Game(canvasRef.current, { onHud: setHud, onPhase });
    gameRef.current = game;
    game.init((progress, text) => setLoad({ progress, text }));
    return () => game.dispose();
  }, [onPhase]);

  // Dynamic input-mode detection (mouse/keyboard -> pc, touch -> touch).
  useEffect(() => {
    const toMode = (mode) => {
      if (inputModeRef.current === mode) return;
      setInputMode(mode);
      gameRef.current?.setMode(mode);
    };
    const onPointer = (e) => toMode(e.pointerType === 'touch' ? 'touch' : 'pc');
    const onKey = (e) => { if (!e.repeat) toMode('pc'); };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const start = useCallback(() => {
    gameRef.current?.requestStart(inputModeRef.current);
    setPhase('playing');
  }, []);

  const restart = useCallback(() => {
    gameRef.current?.restart(inputModeRef.current);
    setPhase('playing');
  }, []);

  const showTouch = inputMode === 'touch' && phase === 'playing';

  return (
    <div className="game-root">
      <canvas ref={canvasRef} />

      {phase !== 'loading' && phase !== 'ready' && (
        <HUD hud={hud} hitmarker={hitmarker} hurtKey={hurtKey} banner={banner} />
      )}

      {showTouch && (
        <>
          <Joystick onMove={(x, y) => gameRef.current?.setTouchMove(x, y)} />
          <div
            className="touch-fire"
            onPointerDown={() => gameRef.current?.touchFire(true)}
            onPointerUp={() => gameRef.current?.touchFire(false)}
            onPointerCancel={() => gameRef.current?.touchFire(false)}
          >FIRE</div>
          <div className="touch-reload" onPointerDown={() => gameRef.current?.touchReload()}>R</div>
        </>
      )}

      {phase === 'loading' && <LoadingOverlay progress={load.progress} text={load.text} />}
      {phase === 'ready' && <StartOverlay onStart={start} mode={inputMode} />}
      {phase === 'paused' && <PauseOverlay onResume={start} />}
      {phase === 'gameover' && <GameOverOverlay stats={stats} onRestart={restart} />}
    </div>
  );
}
