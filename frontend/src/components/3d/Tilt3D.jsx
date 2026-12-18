import { useRef } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * Pointer-reactive 3D tilt. The card rotates slightly toward the pointer and a soft
 * sheen follows it across the face, giving a sense of a physical card lifted off the page.
 * Pure CSS-variable driven (no per-frame React state), so it stays cheap. Under
 * prefers-reduced-motion it renders as a plain, still surface.
 *
 * Props: max (deg of tilt), as (element/tag), className, children, ...rest.
 */
export default function Tilt3D({ max = 9, as: Tag = 'div', className = '', glare = true, children, ...rest }) {
  const ref = useRef(null);
  const raf = useRef(0);
  const reduce = useReducedMotion();

  const onMove = (e) => {
    if (reduce) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      el.style.setProperty('--ry', `${(px - 0.5) * 2 * max}deg`);
      el.style.setProperty('--rx', `${-(py - 0.5) * 2 * max}deg`);
      el.style.setProperty('--mx', `${px * 100}%`);
      el.style.setProperty('--my', `${py * 100}%`);
    });
  };

  const reset = () => {
    const el = ref.current;
    if (!el) return;
    cancelAnimationFrame(raf.current);
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
  };

  return (
    <Tag
      ref={ref}
      className={`tilt ${className}`.trim()}
      onPointerMove={onMove}
      onPointerLeave={reset}
      {...rest}
    >
      {children}
      {glare && !reduce ? <span className="tilt__sheen" aria-hidden="true" /> : null}
    </Tag>
  );
}
