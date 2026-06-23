// Joystick.jsx — a draggable virtual movement stick for touch play.
// Reports a normalised vector (x: strafe, y: forward) via onMove.
import { useRef, useState, useCallback } from 'react';

const RADIUS = 56;   // px the thumb can travel

export default function Joystick({ onMove }) {
  const baseRef = useRef(null);
  const pointerId = useRef(null);
  const [thumb, setThumb] = useState({ x: 0, y: 0 });

  const update = useCallback((clientX, clientY) => {
    const base = baseRef.current;
    if (!base) return;
    const r = base.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const len = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(len, RADIUS);
    dx = (dx / len) * clamped;
    dy = (dy / len) * clamped;
    setThumb({ x: dx, y: dy });
    // y up = forward (negative screen y)
    onMove(dx / RADIUS, -dy / RADIUS);
  }, [onMove]);

  const start = (e) => {
    pointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    update(e.clientX, e.clientY);
  };
  const move = (e) => {
    if (pointerId.current !== e.pointerId) return;
    update(e.clientX, e.clientY);
  };
  const end = (e) => {
    if (pointerId.current !== e.pointerId) return;
    pointerId.current = null;
    setThumb({ x: 0, y: 0 });
    onMove(0, 0);
  };

  return (
    <div
      ref={baseRef}
      className="joystick"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div className="joystick-thumb" style={{ transform: `translate(${thumb.x}px, ${thumb.y}px)` }} />
    </div>
  );
}
