/**
 * Theme Toggle Functionality
 * Provides dark/light mode switching with persistence
 */

class ThemeToggle {
  constructor() {
    this.currentTheme = this.getStoredTheme() || 'light';
    this.init();
  }

  init() {
    this.applyTheme(this.currentTheme);
    this.createToggleButton();
  }

  getStoredTheme() {
    return localStorage.getItem('Artha Sarvyan-theme');
  }

  storeTheme(theme) {
    localStorage.setItem('Artha Sarvyan-theme', theme);
  }

  applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    this.currentTheme = theme;
    this.storeTheme(theme);
  }

  createToggleButton() {
    // Check if toggle button already exists
    if (document.querySelector('.theme-toggle')) return;

    const navbar = document.querySelector('.navbar');
    if (!navbar) return;

    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'theme-toggle';
    toggleBtn.setAttribute('aria-label', 'Toggle theme');
    toggleBtn.onclick = () => this.toggle();
    
    this.updateToggleButton(toggleBtn);

    // Insert in nav-actions
    const navActions = navbar.querySelector('.nav-actions');
    if (navActions) {
      navActions.insertBefore(toggleBtn, navActions.firstChild);
    } else {
      navbar.appendChild(toggleBtn);
    }
  }

  updateToggleButton(btn = document.querySelector('.theme-toggle')) {
    if (!btn) return;
    
    if (this.currentTheme === 'dark') {
      btn.innerHTML = '☀️ Light';
      btn.setAttribute('aria-label', 'Switch to light mode');
    } else {
      btn.innerHTML = '🌙 Dark';
      btn.setAttribute('aria-label', 'Switch to dark mode');
    }
  }

  toggle() {
    const newTheme = this.currentTheme === 'light' ? 'dark' : 'light';
    this.applyTheme(newTheme);
    this.updateToggleButton();
    
    // Add a subtle animation effect
    document.body.style.transition = 'all 0.3s ease';
    setTimeout(() => {
      document.body.style.transition = '';
    }, 300);
  }

  // Public methods
  setTheme(theme) {
    if (theme === 'light' || theme === 'dark') {
      this.applyTheme(theme);
      this.updateToggleButton();
    }
  }

  getTheme() {
    return this.currentTheme;
  }

  isDark() {
    return this.currentTheme === 'dark';
  }
}

// Auto-initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  window.themeToggle = new ThemeToggle();
});

// Also initialize if script is loaded after DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    if (!window.themeToggle) {
      window.themeToggle = new ThemeToggle();
    }
  });
} else {
  if (!window.themeToggle) {
    window.themeToggle = new ThemeToggle();
  }
}

// Detect system theme preference
if (window.matchMedia && !localStorage.getItem('Artha Sarvyan-theme')) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (prefersDark && window.themeToggle) {
    window.themeToggle.setTheme('dark');
  }
}