import { useEffect, useRef, useState } from 'react';
import { animate, motion, useInView, useReducedMotion } from 'motion/react';

/** A number that counts to its new value when it changes (or when it first scrolls into view). */
export function Count({ value, className = 'figure', duration = 0.6, format = (n) => n.toLocaleString('en-IN'), ...rest }) {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: '-10% 0px' });
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const from = useRef(reduce ? value : 0);
  useEffect(() => {
    if (!inView) return undefined;
    if (reduce) { setShown(value); from.current = value; return undefined; }
    const controls = animate(from.current, value, {
      duration, ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => setShown(Math.round(v)),
    });
    from.current = value;
    return () => controls.stop();
  }, [value, inView, reduce, duration]);
  return <span ref={ref} className={className} {...rest}>{format(shown)}</span>;
}

/** Fades and lifts children in once, as they scroll into view. Use for page sections and list rows. */
export function Reveal({ as = 'div', delay = 0, y = 14, children, ...rest }) {
  const C = motion[as] || motion.div;
  return (
    <C initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-8% 0px' }}
       transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1], delay }} {...rest}>
      {children}
    </C>
  );
}

/** A list whose rows stagger in. Children should be <StaggerItem>. */
export function Stagger({ as = 'div', children, gap = 0.045, ...rest }) {
  const C = motion[as] || motion.div;
  return (
    <C initial="hidden" whileInView="show" viewport={{ once: true, margin: '-5% 0px' }}
       variants={{ hidden: {}, show: { transition: { staggerChildren: gap } } }} {...rest}>
      {children}
    </C>
  );
}
export function StaggerItem({ as = 'div', children, ...rest }) {
  const C = motion[as] || motion.div;
  return (
    <C variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] } } }} {...rest}>
      {children}
    </C>
  );
}

/** A bar segment that grows from the left to its share. */
export function Grow({ pct, className }) {
  return (
    <motion.span className={className} style={{ width: `${pct}%` }} initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }}
      viewport={{ once: true }} transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }} />
  );
}
