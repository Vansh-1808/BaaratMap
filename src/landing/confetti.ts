import { prefersReducedMotion } from './motion';

const COLORS = ['#7b2335', '#e0a72e', '#f28c28', '#e86a92', '#f4e2b8', '#2f7d5b', '#c9a24c'];

/**
 * A short confetti burst from an element. Lives on <body>, so it keeps playing while
 * the app moves on to the planner. Removes itself after ~1.6 s; skipped for reduced motion.
 */
export function celebrate(from?: Element | null) {
  if (prefersReducedMotion() || typeof document === 'undefined') return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const c = document.createElement('canvas');
  c.setAttribute('aria-hidden', 'true');
  c.className = 'confetti-layer';
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  if (!ctx) return c.remove();
  ctx.scale(dpr, dpr);
  const r = from?.getBoundingClientRect();
  const ox = r ? r.left + r.width / 2 : innerWidth / 2;
  const oy = r ? r.top + r.height / 2 : innerHeight / 3;
  const parts = Array.from({ length: 130 }, () => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
    const sp = 6 + Math.random() * 9;
    return {
      x: ox, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      w: 5 + Math.random() * 6, h: 8 + Math.random() * 8, rot: Math.random() * 6.3, vr: (Math.random() - 0.5) * 0.35,
      col: COLORS[(Math.random() * COLORS.length) | 0], petal: Math.random() < 0.35,
    };
  });
  const t0 = performance.now();
  const tick = (t: number) => {
    const el = t - t0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const fade = Math.max(0, 1 - Math.max(0, el - 1000) / 600);
    for (const p of parts) {
      p.vy += 0.32; p.vx *= 0.985; p.vy *= 0.985;
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.globalAlpha = fade; ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.col;
      if (p.petal) { ctx.beginPath(); ctx.ellipse(0, 0, p.w * 0.6, p.h * 0.7, 0, 0, Math.PI * 2); ctx.fill(); }
      else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (el < 1600) requestAnimationFrame(tick);
    else c.remove();
  };
  requestAnimationFrame(tick);
}
