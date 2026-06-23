// App.jsx
// React shell that hosts the imperative Three.js engine and renders all UI
// (loading screen, menus, HUD) on top of the game canvas. The engine pushes
// HUD numbers and phase events back through callbacks.

import { useEffect, useRef, useState, useCallback } from 'react';
import { Game } from './engine/Game.js';
import { isMobile } from './engine/utils.js';
import HUD from './components/HUD.jsx';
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
  const mobile = isMobile();

  // 'loading' | 'ready' | 'playing' | 'paused' | 'gameover'
  const [phase, setPhase] = useState('loading');
  const [load, setLoad] = useState({ progress: 0, text: 'Booting…' });
  const [hud, setHud] = useState(EMPTY_HUD);
  const [hitmarker, setHitmarker] = useState({ t: 0, head: false });
  const [hurtKey, setHurtKey] = useState(0);
  const [banner, setBanner] = useState(null);
  const [stats, setStats] = useState({ kills: 0, wave: 0 });

  // Handle engine phase events.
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
    const game = new Game(canvasRef.current, {
      onHud: setHud,
      onPhase,
    });
    gameRef.current = game;
    game.init((progress, text) => setLoad({ progress, text }));
    return () => game.dispose();
  }, [onPhase]);

  const start = useCallback(() => {
    gameRef.current?.requestStart();
    setPhase('playing');
  }, []);

  const restart = useCallback(() => {
    gameRef.current?.restart();
    setPhase('playing');
  }, []);

  // Mobile touch handlers
  const fireDown = () => gameRef.current?.touchFire(true);
  const fireUp = () => gameRef.current?.touchFire(false);
  const reload = () => gameRef.current?.touchReload();

  return (
    <div className="game-root">
      <canvas ref={canvasRef} />

      {phase !== 'loading' && phase !== 'ready' && (
        <HUD hud={hud} hitmarker={hitmarker} hurtKey={hurtKey} banner={banner} />
      )}

      {mobile && phase === 'playing' && (
        <>
          <div className="touch-fire" onTouchStart={fireDown} onTouchEnd={fireUp}>FIRE</div>
          <div className="touch-reload" onTouchStart={reload}>R</div>
        </>
      )}

      {phase === 'loading' && <LoadingOverlay progress={load.progress} text={load.text} />}
      {phase === 'ready' && <StartOverlay onStart={start} />}
      {phase === 'paused' && <PauseOverlay onResume={start} />}
      {phase === 'gameover' && <GameOverOverlay stats={stats} onRestart={restart} />}
    </div>
  );
}
