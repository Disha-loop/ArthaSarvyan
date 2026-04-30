/* ═══════════════════════════════════════════════════════════════
   Artha Sarvyan — UI Enhancement Scripts
   Counter animations, progress rings, skeleton helpers
   ═══════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  /* ── 1. ANIMATED NUMBER COUNTER ── */
  // Call animateCounter(el, targetValue, prefix, suffix, duration)
  // Or use data-count="12345" data-prefix="₹" data-suffix="%" on any element
  function animateCounter(el, target, prefix, suffix, duration) {
    prefix  = prefix  || '';
    suffix  = suffix  || '';
    duration = duration || 1200;
    const start     = 0;
    const startTime = performance.now();
    const isDecimal = String(target).includes('.');
    const decimals  = isDecimal ? (String(target).split('.')[1] || '').length : 0;

    function easeOutQuart(t) {
      return 1 - Math.pow(1 - t, 4);
    }

    function step(now) {
      const elapsed  = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased    = easeOutQuart(progress);
      const current  = start + (target - start) * eased;
      const formatted = isDecimal
        ? current.toFixed(decimals)
        : Math.round(current).toLocaleString('en-IN');
      el.textContent = prefix + formatted + suffix;
      if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  // Auto-run on elements with data-count attribute
  function initCounters() {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting && !entry.target._counted) {
          entry.target._counted = true;
          const el      = entry.target;
          const target  = parseFloat(el.dataset.count);
          const prefix  = el.dataset.prefix  || '';
          const suffix  = el.dataset.suffix  || '';
          const duration= parseInt(el.dataset.duration) || 1200;
          if (!isNaN(target)) animateCounter(el, target, prefix, suffix, duration);
        }
      });
    }, { threshold: 0.3 });

    document.querySelectorAll('[data-count]').forEach(el => observer.observe(el));
  }

  /* ── 2. PROGRESS RING BUILDER ── */
  // Usage: <div class="progress-ring-wrap" data-ring="75" data-ring-color="teal" data-ring-label="Score"></div>
  function buildProgressRings() {
    document.querySelectorAll('[data-ring]').forEach(wrap => {
      if (wrap._ringBuilt) return;
      wrap._ringBuilt = true;

      const pct   = Math.min(100, Math.max(0, parseFloat(wrap.dataset.ring) || 0));
      const color = wrap.dataset.ringColor || 'navy';
      const label = wrap.dataset.ringLabel || '';
      const size  = parseInt(wrap.dataset.ringSize) || 90;
      const r     = (size / 2) - 8;
      const circ  = 2 * Math.PI * r;
      const offset= circ - (pct / 100) * circ;

      wrap.innerHTML = `
        <svg class="progress-ring-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
          <circle class="progress-ring-track" cx="${size/2}" cy="${size/2}" r="${r}" stroke-width="8"/>
          <circle class="progress-ring-fill ${color}" cx="${size/2}" cy="${size/2}" r="${r}"
            stroke-dasharray="${circ.toFixed(2)}"
            stroke-dashoffset="${circ.toFixed(2)}"
            data-offset="${offset.toFixed(2)}"
            stroke-width="8"/>
        </svg>
        <div class="progress-ring-label">
          <span class="progress-ring-value">${Math.round(pct)}</span>
          ${label ? `<span class="progress-ring-sub">${label}</span>` : ''}
        </div>`;

      // Animate on intersection
      const fill = wrap.querySelector('.progress-ring-fill');
      const obs  = new IntersectionObserver((entries) => {
        entries.forEach(e => {
          if (e.isIntersecting) {
            fill.style.strokeDashoffset = fill.dataset.offset;
            obs.disconnect();
          }
        });
      }, { threshold: 0.3 });
      obs.observe(wrap);
    });
  }

  /* ── 3. SKELETON SCREEN HELPERS ── */
  // showSkeleton(containerId, rows) — fills container with skeleton rows
  window.showSkeleton = function(containerId, rows) {
    rows = rows || 3;
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = Array.from({ length: rows }, () => `
      <div class="skeleton-card" style="margin-bottom:1rem">
        <div style="display:flex;align-items:center;gap:0.75rem;margin-bottom:1rem">
          <div class="skeleton skeleton-avatar"></div>
          <div style="flex:1">
            <div class="skeleton skeleton-title"></div>
            <div class="skeleton skeleton-text" style="width:40%"></div>
          </div>
        </div>
        <div class="skeleton skeleton-full" style="margin-bottom:0.5rem"></div>
        <div class="skeleton skeleton-half"></div>
      </div>`).join('');
  };

  // showStatSkeleton(containerId, count) — fills with stat card skeletons
  window.showStatSkeleton = function(containerId, count) {
    count = count || 4;
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = `<div class="stats-grid">${
      Array.from({ length: count }, () => `
        <div class="skeleton-card">
          <div class="skeleton skeleton-text" style="width:60%;margin-bottom:0.75rem"></div>
          <div class="skeleton skeleton-value"></div>
          <div class="skeleton skeleton-text" style="width:40%;margin-top:0.5rem"></div>
        </div>`).join('')
    }</div>`;
  };

  /* ── 4. STAGGERED LIST ANIMATION ── */
  // Call staggerList(parentEl) to animate children in sequence
  window.staggerList = function(parentEl, delay) {
    delay = delay || 80;
    if (!parentEl) return;
    Array.from(parentEl.children).forEach((child, i) => {
      child.style.opacity = '0';
      child.style.transform = 'translateY(14px)';
      child.style.transition = `opacity 0.3s ease ${i * delay}ms, transform 0.3s ease ${i * delay}ms`;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          child.style.opacity = '1';
          child.style.transform = 'translateY(0)';
        });
      });
    });
  };

  /* ── 5. GRADIENT BORDER GLOW — auto-assign by card content ── */
  function assignCardGlow() {
    document.querySelectorAll('.stat-card').forEach(card => {
      if (card.classList.contains('teal'))   card.classList.add('card-glow-teal');
      if (card.classList.contains('gold'))   card.classList.add('card-glow-gold');
      if (card.classList.contains('danger')) card.classList.add('card-glow-danger');
      if (card.classList.contains('navy'))   card.classList.add('card-glow-navy');
    });
  }

  /* ── 6. SMOOTH SCROLL FOR ANCHOR LINKS ── */
  document.addEventListener('click', function(e) {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const target = document.querySelector(a.getAttribute('href'));
    if (target) {
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  /* ── 7. INIT ON DOM READY ── */
  function init() {
    initCounters();
    buildProgressRings();
    assignCardGlow();

    // Re-run on dynamic content (MutationObserver)
    const mo = new MutationObserver(() => {
      initCounters();
      buildProgressRings();
      assignCardGlow();
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Expose animateCounter globally for manual use
  window.animateCounter = animateCounter;

})();
