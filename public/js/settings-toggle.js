/**
 * Settings Panel Toggle
 * Provides a settings panel with various UI toggles
 */

class SettingsToggle {
  constructor() {
    this.isOpen = false;
    this.settings = this.loadSettings();
    this.init();
  }

  init() {
    this.createToggleButton();
    this.createSettingsPanel();
    this.applySettings();
    this.bindEvents();
  }

  loadSettings() {
    const stored = localStorage.getItem('Artha Sarvyan-settings');
    return stored ? JSON.parse(stored) : {
      compactMode: false,
      animations: true,
      autoSave: true,
      notifications: true
    };
  }

  saveSettings() {
    localStorage.setItem('Artha Sarvyan-settings', JSON.stringify(this.settings));
  }

  createToggleButton() {
    if (document.querySelector('.settings-toggle')) return;

    const navbar = document.querySelector('.navbar');
    if (!navbar) return;

    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'settings-toggle';
    toggleBtn.innerHTML = '⚙️';
    toggleBtn.setAttribute('aria-label', 'Open settings');
    toggleBtn.onclick = () => this.toggle();

    const navActions = navbar.querySelector('.nav-actions');
    if (navActions) {
      navActions.insertBefore(toggleBtn, navActions.firstChild);
    }
  }

  createSettingsPanel() {
    if (document.querySelector('.settings-panel')) return;

    const panel = document.createElement('div');
    panel.className = 'settings-panel';
    panel.innerHTML = `
      <h3>⚙️ Settings</h3>
      
      <div class="settings-group">
        <label>Compact Mode</label>
        <div style="display: flex; align-items: center; gap: 0.5rem;">
          <label class="toggle-switch">
            <input type="checkbox" id="compact-toggle" ${this.settings.compactMode ? 'checked' : ''}>
            <span class="toggle-slider"></span>
          </label>
          <span style="font-size: 0.8rem; color: var(--gray-400);">Reduce spacing and padding</span>
        </div>
      </div>

      <div class="settings-group">
        <label>Smooth Animations</label>
        <div style="display: flex; align-items: center; gap: 0.5rem;">
          <label class="toggle-switch">
            <input type="checkbox" id="animations-toggle" ${this.settings.animations ? 'checked' : ''}>
            <span class="toggle-slider"></span>
          </label>
          <span style="font-size: 0.8rem; color: var(--gray-400);">Enable UI transitions</span>
        </div>
      </div>

      <div class="settings-group">
        <label>Auto Save</label>
        <div style="display: flex; align-items: center; gap: 0.5rem;">
          <label class="toggle-switch">
            <input type="checkbox" id="autosave-toggle" ${this.settings.autoSave ? 'checked' : ''}>
            <span class="toggle-slider"></span>
          </label>
          <span style="font-size: 0.8rem; color: var(--gray-400);">Automatically save changes</span>
        </div>
      </div>

      <div class="settings-group">
        <label>Notifications</label>
        <div style="display: flex; align-items: center; gap: 0.5rem;">
          <label class="toggle-switch">
            <input type="checkbox" id="notifications-toggle" ${this.settings.notifications ? 'checked' : ''}>
            <span class="toggle-slider"></span>
          </label>
          <span style="font-size: 0.8rem; color: var(--gray-400);">Show toast notifications</span>
        </div>
      </div>

      <div style="margin-top: 2rem; padding-top: 1rem; border-top: 1px solid var(--gray-200);">
        <button class="btn btn-ghost btn-sm" onclick="settingsToggle.resetSettings()" style="width: 100%;">
          🔄 Reset to Defaults
        </button>
      </div>
    `;

    const overlay = document.createElement('div');
    overlay.className = 'settings-overlay';
    overlay.onclick = () => this.close();

    document.body.appendChild(panel);
    document.body.appendChild(overlay);
  }

  bindEvents() {
    // Bind toggle events
    document.addEventListener('change', (e) => {
      if (e.target.id === 'compact-toggle') {
        this.settings.compactMode = e.target.checked;
        this.applySettings();
        this.saveSettings();
      } else if (e.target.id === 'animations-toggle') {
        this.settings.animations = e.target.checked;
        this.applySettings();
        this.saveSettings();
      } else if (e.target.id === 'autosave-toggle') {
        this.settings.autoSave = e.target.checked;
        this.saveSettings();
      } else if (e.target.id === 'notifications-toggle') {
        this.settings.notifications = e.target.checked;
        this.saveSettings();
      }
    });

    // Close on escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });
  }

  applySettings() {
    // Apply compact mode
    document.documentElement.setAttribute('data-compact', this.settings.compactMode);
    
    // Apply animations setting
    if (!this.settings.animations) {
      document.documentElement.style.setProperty('--transition-duration', '0s');
    } else {
      document.documentElement.style.removeProperty('--transition-duration');
    }
  }

  toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open() {
    const panel = document.querySelector('.settings-panel');
    if (panel) {
      panel.classList.add('open');
      this.isOpen = true;
    }
  }

  close() {
    const panel = document.querySelector('.settings-panel');
    if (panel) {
      panel.classList.remove('open');
      this.isOpen = false;
    }
  }

  resetSettings() {
    this.settings = {
      compactMode: false,
      animations: true,
      autoSave: true,
      notifications: true
    };
    
    // Update UI
    document.getElementById('compact-toggle').checked = false;
    document.getElementById('animations-toggle').checked = true;
    document.getElementById('autosave-toggle').checked = true;
    document.getElementById('notifications-toggle').checked = true;
    
    this.applySettings();
    this.saveSettings();
    
    // Show feedback
    if (typeof showToast === 'function') {
      showToast('Settings reset to defaults', 'success');
    }
  }

  // Public methods
  getSetting(key) {
    return this.settings[key];
  }

  setSetting(key, value) {
    this.settings[key] = value;
    this.applySettings();
    this.saveSettings();
  }
}

// Auto-initialize
document.addEventListener('DOMContentLoaded', () => {
  window.settingsToggle = new SettingsToggle();
});

if (document.readyState !== 'loading') {
  if (!window.settingsToggle) {
    window.settingsToggle = new SettingsToggle();
  }
}