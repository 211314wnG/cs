// HUD.jsx — in-game heads-up display: ammo, health, kills, wave & enemies left.
import { useEffect, useState } from 'react';

export default function HUD({ hud, hitmarker, hurtKey, banner }) {
  const healthPct = Math.max(0, (hud.health / hud.maxHealth) * 100);

  return (
    <div className="hud">
      {/* crosshair */}
      <div className="crosshair"><span className="dot" /></div>
      {hitmarker.t > 0 && (
        <div className="hitmarker" key={hitmarker.t}
             style={{ filter: hitmarker.head ? 'drop-shadow(0 0 4px #ff4040)' : 'none' }}>
          <span className="h" /><span className="v" />
        </div>
      )}

      {/* damage flash */}
      <DamageFlash hurtKey={hurtKey} />

      {/* ammo */}
      <div className="hud-corner hud-bottom-left ammo">
        <div className="hud-label">Ammo</div>
        {hud.reloading
          ? <div className="hud-big reloading">RELOADING</div>
          : <div className="hud-big">
              <span className="cur">{hud.ammo}</span>
              <span className="sep">/</span>
              <span className="res">{hud.reserve}</span>
            </div>}
      </div>

      {/* health */}
      <div className="hud-corner hud-top-left">
        <div className="hud-label">Integrity</div>
        <div className="hud-big">{hud.health}</div>
        <div className="bar"><i style={{ width: `${healthPct}%` }} /></div>
      </div>

      {/* score */}
      <div className="hud-corner hud-top-right">
        <div className="hud-label">Wave</div>
        <div className="wave-num">{hud.wave}</div>
        <div className="hud-label" style={{ marginTop: 8 }}>Kills</div>
        <div className="kills">{hud.kills}</div>
        <div className="hud-label" style={{ marginTop: 8 }}>Hostiles</div>
        <div className="wave-num" style={{ color: '#ff6a5c' }}>{hud.enemies}</div>
      </div>

      {/* wave banner */}
      {banner && (
        <div className="wave-banner" key={banner.key}>
          <div className="big">{banner.title}</div>
          <div className="sub">{banner.sub}</div>
        </div>
      )}
    </div>
  );
}

function DamageFlash({ hurtKey }) {
  const [show, setShow] = useState(0);
  useEffect(() => {
    if (!hurtKey) return;
    setShow(hurtKey);
    const id = setTimeout(() => setShow(0), 400);
    return () => clearTimeout(id);
  }, [hurtKey]);
  return show ? <div className="flash dmg" key={show} /> : null;
}
