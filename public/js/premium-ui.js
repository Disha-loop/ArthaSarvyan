/* ═══════════════════════════════════════════════════════════════
   Artha Sarvyan PREMIUM UI SYSTEM - JAVASCRIPT ENHANCEMENTS
   ═══════════════════════════════════════════════════════════════ */

/**
 * Animated Number Counter
 * Animates numbers from 0 to their final value on page load
 */
function animateCounter(element, finalValue, duration = 1000, prefix = '', suffix = '') {
  const startValue = 0;
  const startTime = performance.now();
  
  // Store the original text content
  const originalText = finalValue.toString();
  
  // Extract numeric value from text (handles currency symbols, percentages, etc.)
  const numericMatch = originalText.match(/[\d,.-]+/);
  if (!numericMatch) {
    // If no number found, just show the original text
    element.textContent = originalText;
    return;
  }
  
  const numericValue = parseFloat(numericMatch[0].replace(/,/g, ''));
  
  if (isNaN(numericValue)) {
    element.textContent = originalText;
    return;
  }
  
  // Detect the format from original text
  const hasRupee = originalText.includes('₹');
  const hasPercent = originalText.includes('%');
  const hasCommas = originalText.includes(',');
  
  function updateCounter(currentTime) {
    const elapsed = currentTime - startTime;
    const progress = Math.min(elapsed / duration, 1);
    
    // Use easing function for smooth animation
    const easeOutQuart = 1 - Math.pow(1 - progress, 4);
    const currentValue = startValue + (numericValue * easeOutQuart);
    
    // Format the number based on original format
    let displayValue;
    if (hasPercent) {
      displayValue = currentValue.toFixed(1) + '%';
    } else if (hasRupee) {
      const formattedNumber = hasCommas ? 
        Math.round(currentValue).toLocaleString('en-IN') : 
        Math.round(currentValue).toString();
      displayValue = '₹' + formattedNumber;
    } else {
      displayValue = hasCommas ? 
        Math.round(currentValue).toLocaleString('en-IN') : 
        Math.round(currentValue).toString();
    }
    
    element.textContent = prefix + displayValue + suffix;
    
    if (progress < 1) {
      requestAnimationFrame(updateCounter);
    } else {
      // Ensure final value is exactly what the backend provided
      element.textContent = originalText;
    }
  }
  
  requestAnimationFrame(updateCounter);
}

/**
 * Initialize all animated counters on the page
 */
function initAnimatedCounters() {
  const counters = document.querySelectorAll('.animate-counter');
  
  counters.forEach((counter, index) => {
    const originalValue = counter.textContent;
    
    // Add staggered delay for multiple counters
    setTimeout(() => {
      animateCounter(counter, originalValue, 1200);
    }, index * 100);
  });
}

/**
 * Staggered Card Animation
 * Animates cards with staggered entrance effects
 */
function initStaggeredAnimations() {
  const animatedElements = document.querySelectorAll('.animate-card');
  
  // Use Intersection Observer for better performance
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.style.opacity = '1';
        entry.target.style.transform = 'translateY(0)';
        observer.unobserve(entry.target);
      }
    });
  }, {
    threshold: 0.1,
    rootMargin: '0px 0px -50px 0px'
  });
  
  animatedElements.forEach(element => {
    // Set initial state
    element.style.opacity = '0';
    element.style.transform = 'translateY(30px)';
    element.style.transition = 'opacity 0.6s ease-out, transform 0.6s ease-out';
    
    observer.observe(element);
  });
}

/**
 * Enhanced Progress Bar Animation
 * Animates progress bars with smooth transitions
 */
function animateProgressBars() {
  const progressBars = document.querySelectorAll('.progress-bar');
  
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const bar = entry.target;
        const width = bar.style.width;
        
        // Reset width and animate
        bar.style.width = '0%';
        bar.style.transition = 'width 1.2s cubic-bezier(0.4, 0, 0.2, 1)';
        
        setTimeout(() => {
          bar.style.width = width;
        }, 100);
        
        observer.unobserve(bar);
      }
    });
  }, {
    threshold: 0.5
  });
  
  progressBars.forEach(bar => observer.observe(bar));
}

/**
 * Enhanced Health Fill Animation
 * Animates health progress indicators
 */
function animateHealthFills() {
  const healthFills = document.querySelectorAll('.health-fill');
  
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const fill = entry.target;
        const width = fill.style.width;
        
        // Reset width and animate
        fill.style.width = '0%';
        fill.style.transition = 'width 1s cubic-bezier(0.4, 0, 0.2, 1)';
        
        setTimeout(() => {
          fill.style.width = width;
        }, 200);
        
        observer.unobserve(fill);
      }
    });
  }, {
    threshold: 0.5
  });
  
  healthFills.forEach(fill => observer.observe(fill));
}

/**
 * Skeleton Loading Screen
 * Shows skeleton placeholders while content loads
 */
function showSkeletonLoading() {
  const cards = document.querySelectorAll('.card');
  
  cards.forEach(card => {
    const originalContent = card.innerHTML;
    
    // Create skeleton content
    const skeletonContent = `
      <div class="skeleton skeleton-title"></div>
      <div class="skeleton skeleton-text"></div>
      <div class="skeleton skeleton-text"></div>
      <div class="skeleton skeleton-value"></div>
    `;
    
    card.innerHTML = skeletonContent;
    card.classList.add('skeleton-loading');
    
    // Restore original content after delay
    setTimeout(() => {
      card.innerHTML = originalContent;
      card.classList.remove('skeleton-loading');
      
      // Re-initialize animations for restored content
      initAnimatedCounters();
    }, 800);
  });
}

/**
 * Enhanced Hover Effects
 * Adds dynamic hover effects to interactive elements
 */
function initHoverEffects() {
  // Enhanced card hover effects
  const cards = document.querySelectorAll('.card');
  
  cards.forEach(card => {
    card.addEventListener('mouseenter', function() {
      this.style.transform = 'translateY(-4px)';
      this.style.boxShadow = '0 20px 40px rgba(11, 31, 58, 0.15)';
    });
    
    card.addEventListener('mouseleave', function() {
      this.style.transform = 'translateY(0)';
      this.style.boxShadow = '';
    });
  });
  
  // Enhanced quick link hover effects
  const quickLinks = document.querySelectorAll('.quick-link');
  
  quickLinks.forEach(link => {
    link.addEventListener('mouseenter', function() {
      const icon = this.querySelector('.quick-link-icon');
      if (icon) {
        icon.style.transform = 'scale(1.1) rotate(5deg)';
      }
    });
    
    link.addEventListener('mouseleave', function() {
      const icon = this.querySelector('.quick-link-icon');
      if (icon) {
        icon.style.transform = 'scale(1) rotate(0deg)';
      }
    });
  });
}

/**
 * Particle System Performance Optimization
 * Pauses particles when not visible to save resources
 */
function optimizeParticles() {
  const particles = document.querySelector('.floating-particles');
  
  if (!particles) return;
  
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        particles.style.animationPlayState = 'running';
      } else {
        particles.style.animationPlayState = 'paused';
      }
    });
  });
  
  observer.observe(particles);
}

/**
 * Respect User's Motion Preferences
 * Disables animations for users who prefer reduced motion
 */
function respectMotionPreferences() {
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  
  function handleMotionPreference(e) {
    if (e.matches) {
      // Disable animations
      document.documentElement.style.setProperty('--animation-duration', '0s');
      document.documentElement.style.setProperty('--transition-duration', '0s');
      
      // Remove animation classes
      document.querySelectorAll('.animate-counter, .animate-card').forEach(el => {
        el.style.animation = 'none';
        el.style.transition = 'none';
      });
    }
  }
  
  prefersReducedMotion.addListener(handleMotionPreference);
  handleMotionPreference(prefersReducedMotion);
}

/**
 * Initialize Premium UI System
 * Main initialization function
 */
function initPremiumUI() {
  // Check if user prefers reduced motion first
  respectMotionPreferences();
  
  // Initialize all premium UI features
  setTimeout(() => {
    initAnimatedCounters();
    initStaggeredAnimations();
    animateProgressBars();
    animateHealthFills();
    initHoverEffects();
    optimizeParticles();
  }, 100);
}

/**
 * Performance Monitoring
 * Monitors and optimizes performance
 */
function monitorPerformance() {
  // Monitor frame rate
  let lastTime = performance.now();
  let frameCount = 0;
  
  function checkFrameRate() {
    const currentTime = performance.now();
    frameCount++;
    
    if (currentTime - lastTime >= 1000) {
      const fps = frameCount;
      frameCount = 0;
      lastTime = currentTime;
      
      // If FPS drops below 30, reduce animations
      if (fps < 30) {
        document.documentElement.style.setProperty('--animation-duration', '0.3s');
        console.warn('Performance: Reduced animations due to low FPS');
      }
    }
    
    requestAnimationFrame(checkFrameRate);
  }
  
  requestAnimationFrame(checkFrameRate);
}

// Initialize when DOM is loaded
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPremiumUI);
} else {
  initPremiumUI();
}

// Start performance monitoring in development
if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
  monitorPerformance();
}

/* ═══════════════════════════════════════════════════════════════
   Artha Sarvyan PREMIUM UI SYSTEM - ADVANCED INTERACTIONS
   ═══════════════════════════════════════════════════════════════ */

/**
 * Advanced Magnetic Hover Effect
 * Elements follow mouse cursor with smooth magnetic attraction
 */
function initMagneticEffects() {
  const magneticElements = document.querySelectorAll('.magnetic');
  
  magneticElements.forEach(element => {
    element.addEventListener('mousemove', function(e) {
      const rect = this.getBoundingClientRect();
      const x = e.clientX - rect.left - rect.width / 2;
      const y = e.clientY - rect.top - rect.height / 2;
      
      // Calculate magnetic strength based on distance
      const distance = Math.sqrt(x * x + y * y);
      const maxDistance = Math.max(rect.width, rect.height) / 2;
      const strength = Math.max(0, 1 - distance / maxDistance);
      
      // Apply magnetic transform
      const magneticX = x * strength * 0.3;
      const magneticY = y * strength * 0.3;
      
      this.style.transform = `translate(${magneticX}px, ${magneticY}px)`;
    });
    
    element.addEventListener('mouseleave', function() {
      this.style.transform = 'translate(0px, 0px)';
    });
  });
}

/**
 * Advanced Parallax Card Effects
 * 3D tilt effect based on mouse position
 */
function initParallaxCards() {
  const parallaxCards = document.querySelectorAll('.parallax-card, .card-3d');
  
  parallaxCards.forEach(card => {
    card.addEventListener('mousemove', function(e) {
      const rect = this.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      
      const rotateX = (y - centerY) / centerY * -10; // Max 10 degrees
      const rotateY = (x - centerX) / centerX * 10;
      
      this.style.transform = `perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateZ(0)`;
    });
    
    card.addEventListener('mouseleave', function() {
      this.style.transform = 'perspective(1000px) rotateX(0deg) rotateY(0deg) translateZ(0)';
    });
  });
}

/**
 * Advanced Neon Glow Intensity
 * Dynamic glow based on mouse proximity
 */
function initDynamicGlow() {
  const glowElements = document.querySelectorAll('.neon-glow');
  
  glowElements.forEach(element => {
    element.addEventListener('mousemove', function(e) {
      const rect = this.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      
      const distance = Math.sqrt(Math.pow(x - centerX, 2) + Math.pow(y - centerY, 2));
      const maxDistance = Math.sqrt(Math.pow(centerX, 2) + Math.pow(centerY, 2));
      const intensity = Math.max(0.3, 1 - distance / maxDistance);
      
      this.style.setProperty('--glow-intensity', intensity);
    });
  });
}

/**
 * Advanced Liquid Progress Animation
 * Smooth wave animation for progress bars
 */
function initLiquidProgress() {
  const liquidBars = document.querySelectorAll('.liquid-fill');
  
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const bar = entry.target;
        const width = bar.style.width || bar.getAttribute('data-width') || '0%';
        
        // Reset and animate
        bar.style.width = '0%';
        bar.style.transition = 'width 2s cubic-bezier(0.4, 0, 0.2, 1)';
        
        setTimeout(() => {
          bar.style.width = width;
        }, 200);
        
        observer.unobserve(bar);
      }
    });
  }, {
    threshold: 0.3
  });
  
  liquidBars.forEach(bar => observer.observe(bar));
}

/**
 * Advanced Holographic Shift Effect
 * Dynamic color shifting based on scroll position
 */
function initHolographicEffects() {
  const holographicElements = document.querySelectorAll('.holographic');
  
  function updateHolographic() {
    const scrollPercent = window.scrollY / (document.documentElement.scrollHeight - window.innerHeight);
    
    holographicElements.forEach(element => {
      const hue = scrollPercent * 360;
      element.style.setProperty('--holographic-hue', `${hue}deg`);
    });
  }
  
  window.addEventListener('scroll', updateHolographic, { passive: true });
}

/**
 * Advanced Micro-Interactions
 * Enhanced feedback for user interactions
 */
function initMicroInteractions() {
  // Enhanced button press feedback
  const buttons = document.querySelectorAll('.btn, .morph-btn, .micro-bounce');
  
  buttons.forEach(button => {
    button.addEventListener('mousedown', function() {
      this.style.transform = 'scale(0.95)';
    });
    
    button.addEventListener('mouseup', function() {
      this.style.transform = '';
    });
    
    button.addEventListener('mouseleave', function() {
      this.style.transform = '';
    });
  });
  
  // Enhanced ripple effect
  const rippleElements = document.querySelectorAll('.ripple');
  
  rippleElements.forEach(element => {
    element.addEventListener('click', function(e) {
      const rect = this.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      const ripple = document.createElement('div');
      ripple.style.position = 'absolute';
      ripple.style.left = x + 'px';
      ripple.style.top = y + 'px';
      ripple.style.width = '0px';
      ripple.style.height = '0px';
      ripple.style.borderRadius = '50%';
      ripple.style.background = 'rgba(255, 255, 255, 0.6)';
      ripple.style.transform = 'translate(-50%, -50%)';
      ripple.style.animation = 'rippleExpand 0.6s ease-out';
      ripple.style.pointerEvents = 'none';
      
      this.appendChild(ripple);
      
      setTimeout(() => {
        ripple.remove();
      }, 600);
    });
  });
}

/**
 * Advanced Performance Monitoring
 * Adaptive quality based on device performance
 */
function initAdaptiveQuality() {
  let frameCount = 0;
  let lastTime = performance.now();
  let lowPerformanceMode = false;
  
  function checkPerformance() {
    const currentTime = performance.now();
    frameCount++;
    
    if (currentTime - lastTime >= 1000) {
      const fps = frameCount;
      frameCount = 0;
      lastTime = currentTime;
      
      // If FPS drops below 45, enable low performance mode
      if (fps < 45 && !lowPerformanceMode) {
        lowPerformanceMode = true;
        document.documentElement.classList.add('low-performance');
        console.log('Performance: Enabled low performance mode');
      } else if (fps > 55 && lowPerformanceMode) {
        lowPerformanceMode = false;
        document.documentElement.classList.remove('low-performance');
        console.log('Performance: Disabled low performance mode');
      }
    }
    
    requestAnimationFrame(checkPerformance);
  }
  
  requestAnimationFrame(checkPerformance);
}

/**
 * Advanced Theme-Aware Effects
 * Adjust effects based on current theme
 */
function initThemeAwareEffects() {
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.type === 'attributes' && mutation.attributeName === 'data-theme') {
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        
        // Adjust particle opacity for theme
        const particles = document.querySelectorAll('.particle');
        particles.forEach(particle => {
          particle.style.opacity = isDark ? '0.08' : '0.06';
        });
        
        // Adjust glow effects for theme
        const glowElements = document.querySelectorAll('.neon-glow');
        glowElements.forEach(element => {
          element.style.setProperty('--glow-base-opacity', isDark ? '0.8' : '0.6');
        });
      }
    });
  });
  
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme']
  });
}

/**
 * Initialize All Advanced Effects
 */
function initAdvancedEffects() {
  // Wait for DOM to be ready
  setTimeout(() => {
    initMagneticEffects();
    initParallaxCards();
    initDynamicGlow();
    initLiquidProgress();
    initHolographicEffects();
    initMicroInteractions();
    initThemeAwareEffects();
    
    // Only start performance monitoring in development
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      initAdaptiveQuality();
    }
  }, 200);
}

// Add CSS for ripple animation
const rippleCSS = `
@keyframes rippleExpand {
  to {
    width: 300px;
    height: 300px;
    opacity: 0;
  }
}

/* Low performance mode styles */
.low-performance .particle,
.low-performance .breathing,
.low-performance .floating,
.low-performance .holographic {
  animation-duration: 0.1s !important;
}

.low-performance .magnetic,
.low-performance .parallax-card,
.low-performance .card-3d {
  transform: none !important;
  transition: none !important;
}
`;

// Inject CSS
const style = document.createElement('style');
style.textContent = rippleCSS;
document.head.appendChild(style);

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAdvancedEffects);
} else {
  initAdvancedEffects();
}

// Export for use in other scripts
window.AdvancedUI = {
  initMagneticEffects,
  initParallaxCards,
  initDynamicGlow,
  initLiquidProgress,
  initHolographicEffects,
  initMicroInteractions
};