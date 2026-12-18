import { useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import './HeroScene.css';

/**
 * A 3D parallax scene for the hero: three layered "paper" cards — a live need, a pledge
 * code and a delivered stamp — floating at different depths over a soft warm glow.
 * The whole scene tilts gently toward the pointer; each card sits on its own Z plane,
 * so they separate in space. Decorative only (aria-hidden); the real live figures live
 * in the hero copy beside it. Flat and still under prefers-reduced-motion.
 */
export default function HeroScene({ sample }) {
  const ref = useRef(null);
  const raf = useRef(0);
  const reduce = useReducedMotion();

  const onMove = (e) => {
    if (reduce) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      el.style.setProperty('--ry', `${px * 14}deg`);
      el.style.setProperty('--rx', `${-py * 12}deg`);
    });
  };
  const reset = () => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
  };

  const need = sample?.what || "Men's jackets, size L";
  const left = sample?.remaining ?? 12;

  return (
    <div className="herosc scene" aria-hidden="true">
      <div className="orbs">
        <span className="orb orb--a" />
        <span className="orb orb--b" />
        <span className="orb orb--c" />
      </div>
      <div
        className="herosc__stage"
        ref={ref}
        onPointerMove={onMove}
        onPointerLeave={reset}
      >
        <div className="herosc__card herosc__card--need float">
          <span className="herosc__label">Still needed</span>
          <span className="herosc__need">{need}</span>
          <span className="herosc__fig figure">{left}</span>
          <span className="herosc__bar"><span style={{ width: '38%' }} /></span>
        </div>

        <div className="herosc__card herosc__card--code float float--slow">
          <span className="herosc__label">Your code</span>
          <span className="herosc__code">WM-2412</span>
        </div>

        <div className="herosc__card herosc__card--done float">
          <span className="herosc__stamp">Delivered</span>
          <span className="herosc__labelsm">confirmed by the home</span>
        </div>
      </div>
    </div>
  );
}
