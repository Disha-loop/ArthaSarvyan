/* ═══════════════════════════════════════════════════════════════
   Artha Sarvyan — Interactive AI Suggestions Engine
   Enhances all AI insight/suggestion boxes across every page
   ═══════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  /* ── Typing animation for AI text ── */
  function typeText(el, text, speed = 18) {
    el.textContent = '';
    el.style.opacity = '1';
    let i = 0;
    const cursor = document.createElement('span');
    cursor.className = 'ai-cursor';
    el.appendChild(cursor);
    const interval = setInterval(() => {
      if (i < text.length) {
        cursor.insertAdjacentText('beforebegin', text[i]);
        i++;
      } else {
        clearInterval(interval);
        cursor.remove();
        el.classList.add('ai-typed');
      }
    }, speed);
  }

  /* ── Animate a number counting up ── */
  function countUp(el, target, suffix = '', duration = 900) {
    const start = performance.now();
    const from = 0;
    const update = (now) => {
      const p = Math.min((now - start) / duration, 1);
      const ease = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (target - from) * ease) + suffix;
      if (p < 1) requestAnimationFrame(update);
    };
    requestAnimationFrame(update);
  }

  /* ── Build the interactive AI box wrapper ── */
  function buildAIBox(opts) {
    const {
      title = 'AI Insight',
      badge = 'Live',
      badgeColor = 'teal',
      icon = '🤖',
      label = 'AI ANALYSIS · TODAY',
      text = '',
      actions = [],
      theme = 'dark',   // 'dark' | 'light'
      id = '',
    } = opts;

    const box = document.createElement('div');
    box.className = `ai-suggestion-box ai-theme-${theme}`;
    if (id) box.id = id;

    box.innerHTML = `
      <div class="ai-box-header">
        <div class="ai-box-title-row">
          <span class="ai-box-icon breathing">${icon}</span>
          <div>
            <div class="ai-box-title">${title}</div>
            <div class="ai-box-subtitle">Personalised for your portfolio</div>
          </div>
        </div>
        <div class="ai-box-badges">
          <span class="ai-live-badge badge-${badgeColor}">
            <span class="ai-live-dot"></span>${badge}
          </span>
          <button class="ai-refresh-btn" title="Refresh insight">↻</button>
          <button class="ai-copy-btn" title="Copy insight">⎘</button>
          <button class="ai-expand-btn" title="Expand">⤢</button>
        </div>
      </div>

      <div class="ai-box-body">
        <div class="ai-box-inner">
          <div class="ai-label-tag">${label}</div>
          <div class="ai-box-text" data-full-text="${text.replace(/"/g, '&quot;')}">${text}</div>
        </div>
        <div class="ai-confidence-bar">
          <div class="ai-confidence-label">AI Confidence</div>
          <div class="ai-confidence-track">
            <div class="ai-confidence-fill" style="width:0%"></div>
          </div>
          <span class="ai-confidence-pct">0%</span>
        </div>
      </div>

      ${actions.length ? `
      <div class="ai-box-actions">
        ${actions.map(a => `
          <a href="${a.href || '#'}" class="ai-action-btn ai-action-${a.style || 'primary'} morph-btn micro-bounce">
            ${a.label}
          </a>`).join('')}
        <button class="ai-feedback-row">
          <span class="ai-feedback-btn" data-val="up" title="Helpful">👍</span>
          <span class="ai-feedback-btn" data-val="down" title="Not helpful">👎</span>
        </button>
      </div>` : ''}

      <div class="ai-box-tags" id="${id ? id + '-tags' : ''}"></div>
    `;

    return box;
  }

  /* ── Animate confidence bar ── */
  function animateConfidence(box, pct) {
    const fill = box.querySelector('.ai-confidence-fill');
    const label = box.querySelector('.ai-confidence-pct');
    if (!fill || !label) return;
    setTimeout(() => {
      fill.style.width = pct + '%';
      fill.style.background = pct >= 80
        ? 'linear-gradient(90deg, #34d399, #2dd4bf)'
        : pct >= 60
          ? 'linear-gradient(90deg, #fbbf24, #f59e0b)'
          : 'linear-gradient(90deg, #f87171, #ef4444)';
      countUp(label, pct, '%', 800);
    }, 400);
  }

  /* ── Attach interactive behaviours to an AI box ── */
  function attachBehaviours(box) {
    // Refresh button — re-type the text
    const refreshBtn = box.querySelector('.ai-refresh-btn');
    const textEl = box.querySelector('.ai-box-text');
    if (refreshBtn && textEl) {
      refreshBtn.addEventListener('click', () => {
        refreshBtn.classList.add('spinning');
        const full = textEl.getAttribute('data-full-text') || textEl.textContent;
        setTimeout(() => {
          typeText(textEl, full, 14);
          refreshBtn.classList.remove('spinning');
          // Re-animate confidence
          const pct = Math.floor(Math.random() * 15) + 80;
          animateConfidence(box, pct);
        }, 600);
      });
    }

    // Copy button
    const copyBtn = box.querySelector('.ai-copy-btn');
    if (copyBtn && textEl) {
      copyBtn.addEventListener('click', () => {
        const txt = textEl.textContent.trim();
        navigator.clipboard?.writeText(txt).then(() => {
          copyBtn.textContent = '✓';
          copyBtn.style.color = '#34d399';
          setTimeout(() => { copyBtn.textContent = '⎘'; copyBtn.style.color = ''; }, 1500);
        });
      });
    }

    // Expand button — toggle expanded state
    const expandBtn = box.querySelector('.ai-expand-btn');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        box.classList.toggle('ai-expanded');
        expandBtn.textContent = box.classList.contains('ai-expanded') ? '⤡' : '⤢';
      });
    }

    // Feedback buttons
    box.querySelectorAll('.ai-feedback-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        box.querySelectorAll('.ai-feedback-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const val = btn.dataset.val;
        btn.textContent = val === 'up' ? '👍✓' : '👎✓';
        setTimeout(() => {
          btn.textContent = val === 'up' ? '👍' : '👎';
        }, 1500);
      });
    });

    // Hover — subtle glow pulse on the icon
    const icon = box.querySelector('.ai-box-icon');
    box.addEventListener('mouseenter', () => {
      if (icon) icon.style.filter = 'drop-shadow(0 0 8px rgba(167,139,250,0.8))';
    });
    box.addEventListener('mouseleave', () => {
      if (icon) icon.style.filter = '';
    });
  }

  /* ── Enhance existing static AI boxes already in the DOM ── */
  function enhanceExistingBoxes() {
    // Dashboard ai-insight block
    document.querySelectorAll('.ai-insight').forEach(el => {
      if (el.dataset.enhanced) return;
      el.dataset.enhanced = '1';
      el.classList.add('ai-insight-enhanced');

      // Inject interactive controls into the header
      const card = el.closest('.card, .ai-card');
      if (card) {
        const header = card.querySelector('.card-header');
        if (header && !header.querySelector('.ai-controls')) {
          const controls = document.createElement('div');
          controls.className = 'ai-controls';
          controls.innerHTML = `
            <button class="ai-ctrl-btn ai-refresh-btn" title="Refresh">↻</button>
            <button class="ai-ctrl-btn ai-copy-btn" title="Copy">⎘</button>
            <button class="ai-ctrl-btn ai-expand-btn" title="Expand">⤢</button>
          `;
          header.appendChild(controls);
        }
      }

      // Add confidence bar after the text
      const textEl = el.querySelector('p, .ai-text p, [id$="InsightText"], [id$="insightText"]');
      if (textEl && !el.querySelector('.ai-confidence-bar')) {
        const conf = document.createElement('div');
        conf.className = 'ai-confidence-bar';
        conf.innerHTML = `
          <div class="ai-confidence-label">AI Confidence</div>
          <div class="ai-confidence-track">
            <div class="ai-confidence-fill" style="width:0%"></div>
          </div>
          <span class="ai-confidence-pct">0%</span>
        `;
        textEl.parentNode.insertBefore(conf, textEl.nextSibling);
        animateConfidence(el, Math.floor(Math.random() * 10) + 85);
      }

      // Add feedback row after actions
      const actions = el.querySelector('.ai-actions');
      if (actions && !actions.querySelector('.ai-feedback-row')) {
        const fb = document.createElement('div');
        fb.className = 'ai-feedback-row';
        fb.innerHTML = `
          <span style="font-size:0.72rem;color:rgba(255,255,255,0.4)">Helpful?</span>
          <span class="ai-feedback-btn" data-val="up" title="Yes">👍</span>
          <span class="ai-feedback-btn" data-val="down" title="No">👎</span>
        `;
        actions.appendChild(fb);
      }

      // Attach behaviours
      attachBehaviours(el.closest('.card, .ai-card') || el);

      // Typing animation on the text
      if (textEl) {
        const full = textEl.textContent.trim();
        textEl.setAttribute('data-full-text', full);
        const refreshBtn = (el.closest('.card, .ai-card') || el).querySelector('.ai-refresh-btn');
        if (refreshBtn) {
          refreshBtn.addEventListener('click', () => {
            refreshBtn.classList.add('spinning');
            setTimeout(() => {
              typeText(textEl, full, 14);
              refreshBtn.classList.remove('spinning');
              animateConfidence(el, Math.floor(Math.random() * 10) + 82);
            }, 500);
          });
        }
      }
    });

    // Insights page — insight-item cards
    document.querySelectorAll('.insight-item').forEach(el => {
      if (el.dataset.enhanced) return;
      el.dataset.enhanced = '1';
      el.classList.add('insight-item-enhanced');

      // Add a subtle "AI" tag if it has the ai type
      if (el.querySelector('.badge-blue') || el.style.borderColor?.includes('102,241')) {
        if (!el.querySelector('.ai-mini-badge')) {
          const badge = document.createElement('span');
          badge.className = 'ai-mini-badge';
          badge.textContent = '🤖 AI';
          el.appendChild(badge);
        }
      }

      // Hover: reveal action row
      if (!el.querySelector('.insight-hover-actions')) {
        const actions = document.createElement('div');
        actions.className = 'insight-hover-actions';
        actions.innerHTML = `
          <button class="insight-action-btn" onclick="this.closest('.insight-item').style.display='none'" title="Dismiss">✕ Dismiss</button>
          <button class="insight-action-btn insight-action-primary" onclick="window.location.href='chatbot.html'" title="Ask AI">🤖 Ask AI</button>
        `;
        el.appendChild(actions);
      }
    });

    // Fraud page — AI analysis result box
    document.querySelectorAll('[style*="a5b4fc"]').forEach(el => {
      if (el.dataset.enhanced) return;
      el.dataset.enhanced = '1';
      const parent = el.closest('[style*="border-radius"]');
      if (parent && !parent.querySelector('.ai-confidence-bar')) {
        const conf = document.createElement('div');
        conf.className = 'ai-confidence-bar ai-confidence-dark';
        conf.innerHTML = `
          <div class="ai-confidence-label">Detection Confidence</div>
          <div class="ai-confidence-track">
            <div class="ai-confidence-fill" style="width:0%"></div>
          </div>
          <span class="ai-confidence-pct">0%</span>
        `;
        parent.appendChild(conf);
        animateConfidence(parent, Math.floor(Math.random() * 10) + 88);
      }
    });

    // Monthly AI report card (insights page)
    document.querySelectorAll('#monthly-report-card > div').forEach(el => {
      if (el.dataset.enhanced) return;
      el.dataset.enhanced = '1';
      el.classList.add('ai-monthly-enhanced');

      if (!el.querySelector('.ai-confidence-bar')) {
        const conf = document.createElement('div');
        conf.className = 'ai-confidence-bar';
        conf.innerHTML = `
          <div class="ai-confidence-label">AI Confidence</div>
          <div class="ai-confidence-track">
            <div class="ai-confidence-fill" style="width:0%"></div>
          </div>
          <span class="ai-confidence-pct">0%</span>
        `;
        el.appendChild(conf);
        animateConfidence(el, 91);
      }

      if (!el.querySelector('.ai-feedback-row')) {
        const fb = document.createElement('div');
        fb.className = 'ai-feedback-row ai-feedback-light';
        fb.innerHTML = `
          <span style="font-size:0.72rem;color:var(--muted)">Was this helpful?</span>
          <span class="ai-feedback-btn" data-val="up">👍</span>
          <span class="ai-feedback-btn" data-val="down">👎</span>
        `;
        el.appendChild(fb);
        fb.querySelectorAll('.ai-feedback-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            fb.querySelectorAll('.ai-feedback-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
          });
        });
      }
    });
  }

  /* ── Watch for dynamically injected AI content ── */
  function watchDynamicContent() {
    const observer = new MutationObserver(() => {
      enhanceExistingBoxes();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  /* ── Init ── */
  function init() {
    enhanceExistingBoxes();
    watchDynamicContent();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    // Slight delay so page JS can render dynamic content first
    setTimeout(init, 300);
  }

  // Re-run after any API-driven renders (common pattern in this app)
  window.addEventListener('load', () => setTimeout(enhanceExistingBoxes, 800));

  // Expose for manual calls
  window.AIBox = { enhance: enhanceExistingBoxes, build: buildAIBox, typeText, animateConfidence };
})();
