/**
 * Sidebar Toggle Functionality
 * Provides responsive sidebar collapse/expand with smooth animations
 */

class SidebarToggle {
  constructor() {
    this.isExpanded = false;
    this.isMobile = window.innerWidth <= 768;
    this.init();
  }

  init() {
    this.createToggleButton();
    this.createOverlay();
    this.bindEvents();
    this.handleResize();
  }

  createToggleButton() {
    // Check if toggle button already exists
    if (document.querySelector('.sidebar-toggle')) return;

    const navbar = document.querySelector('.navbar');
    if (!navbar) return;

    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'sidebar-toggle';
    toggleBtn.innerHTML = '☰';
    toggleBtn.setAttribute('aria-label', 'Toggle sidebar');
    toggleBtn.onclick = () => this.toggle();

    // Insert after logo
    const logo = navbar.querySelector('.logo');
    if (logo) {
      logo.parentNode.insertBefore(toggleBtn, logo.nextSibling);
    } else {
      navbar.insertBefore(toggleBtn, navbar.firstChild);
    }
  }

  createOverlay() {
    // Check if overlay already exists
    if (document.querySelector('.sidebar-overlay')) return;

    const overlay = document.createElement('div');
    overlay.className = 'sidebar-overlay';
    overlay.onclick = () => this.collapse();
    
    const pageLayout = document.querySelector('.page-layout');
    if (pageLayout) {
      pageLayout.appendChild(overlay);
    }
  }

  bindEvents() {
    // Handle window resize
    window.addEventListener('resize', () => this.handleResize());
    
    // Handle escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isExpanded && this.isMobile) {
        this.collapse();
      }
    });
  }

  handleResize() {
    const wasMobile = this.isMobile;
    this.isMobile = window.innerWidth <= 768;
    
    // If switching from mobile to desktop, ensure sidebar is visible
    if (wasMobile && !this.isMobile) {
      this.collapse();
    }
  }

  toggle() {
    if (this.isExpanded) {
      this.collapse();
    } else {
      this.expand();
    }
  }

  expand() {
    const pageLayout = document.querySelector('.page-layout');
    if (!pageLayout) return;

    this.isExpanded = true;
    
    if (this.isMobile) {
      pageLayout.classList.add('sidebar-expanded');
    } else {
      pageLayout.classList.remove('sidebar-collapsed');
    }

    // Update toggle button
    const toggleBtn = document.querySelector('.sidebar-toggle');
    if (toggleBtn) {
      toggleBtn.innerHTML = '✕';
      toggleBtn.setAttribute('aria-label', 'Close sidebar');
    }

    // Prevent body scroll on mobile when sidebar is open
    if (this.isMobile) {
      document.body.style.overflow = 'hidden';
    }
  }

  collapse() {
    const pageLayout = document.querySelector('.page-layout');
    if (!pageLayout) return;

    this.isExpanded = false;
    
    if (this.isMobile) {
      pageLayout.classList.remove('sidebar-expanded');
    } else {
      pageLayout.classList.add('sidebar-collapsed');
    }

    // Update toggle button
    const toggleBtn = document.querySelector('.sidebar-toggle');
    if (toggleBtn) {
      toggleBtn.innerHTML = '☰';
      toggleBtn.setAttribute('aria-label', 'Open sidebar');
    }

    // Restore body scroll
    document.body.style.overflow = '';
  }

  // Public methods for external use
  isOpen() {
    return this.isExpanded;
  }

  close() {
    this.collapse();
  }

  open() {
    this.expand();
  }
}

// Auto-initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  window.sidebarToggle = new SidebarToggle();
});

// Also initialize if script is loaded after DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    if (!window.sidebarToggle) {
      window.sidebarToggle = new SidebarToggle();
    }
  });
} else {
  if (!window.sidebarToggle) {
    window.sidebarToggle = new SidebarToggle();
  }
}