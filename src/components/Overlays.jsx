// Overlays.jsx — full-screen menus: loading, start, pause and game-over.

export function LoadingOverlay({ progress, text }) {
  return (
    <div className="overlay">
      <div className="panel">
        <div className="title"><span className="c">CS</span> · ROBOT SHOOTER</div>
        <div className="subtitle">Three.js Tactical Defense</div>
        <div className="loadbar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>
        <div className="loadtext">{text} {Math.round(progress * 100)}%</div>
      </div>
    </div>
  );
}

const Controls = ({ mode }) => (
  mode === 'touch' ? (
    <div className="controls">
      <kbd>L-Stick</kbd><span>Move</span>
      <kbd>Drag</kbd><span>Look</span>
      <kbd>FIRE</kbd><span>Shoot (hold for auto)</span>
      <kbd>R</kbd><span>Reload</span>
    </div>
  ) : (
    <div className="controls">
      <kbd>W A S D</kbd><span>Move</span>
      <kbd>Mouse</kbd><span>Look</span>
      <kbd>L-Click</kbd><span>Fire (hold for auto)</span>
      <kbd>R</kbd><span>Reload</span>
      <kbd>Shift</kbd><span>Sprint</span>
      <kbd>Esc</kbd><span>Pause</span>
    </div>
  )
);

const Credits = () => (
  <div className="credits">
    Models: “Ak47” by kursat_sokmen (CC BY 4.0) · “RobotExpressive” (CC0, three.js) · SFX from three-fps (MIT)
  </div>
);

export function StartOverlay({ onStart, mode }) {
  return (
    <div className="overlay">
      <div className="panel">
        <div className="title"><span className="c">CS</span> · ROBOT SHOOTER</div>
        <div className="subtitle">Survive the robot waves</div>
        <Controls mode={mode} />
        <button className="btn" onClick={onStart}>Deploy</button>
        <div className="hint">
          {mode === 'touch'
            ? 'Left stick to move, drag the right side to aim, FIRE to shoot.'
            : 'Click to lock the mouse — press Esc to release it.'}
        </div>
        <Credits />
      </div>
    </div>
  );
}

export function PauseOverlay({ onResume }) {
  return (
    <div className="overlay">
      <div className="panel">
        <div className="title">PAUSED</div>
        <Controls />
        <button className="btn" onClick={onResume}>Resume</button>
      </div>
    </div>
  );
}

export function GameOverOverlay({ stats, onRestart }) {
  return (
    <div className="overlay">
      <div className="panel gameover">
        <div className="title">SYSTEM DOWN</div>
        <div className="subtitle">You were overrun</div>
        <div className="stats-row">
          <div className="stat"><div className="v">{stats.kills}</div><div className="l">Robots Killed</div></div>
          <div className="stat"><div className="v">{stats.wave}</div><div className="l">Waves Survived</div></div>
        </div>
        <button className="btn" onClick={onRestart}>Redeploy</button>
      </div>
    </div>
  );
}
