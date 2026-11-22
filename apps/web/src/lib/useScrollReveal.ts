'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Fades matching elements in as they scroll into view, staggering siblings.
 * Content is fully visible in server HTML and without JavaScript: only elements that start below the fold
 * are hidden, after hydration, so nothing already on screen flashes. Reduced-motion users and browsers
 * without IntersectionObserver get the static page.
 */
export function useScrollReveal(root: RefObject<HTMLElement | null>, selector = '[data-reveal]') {
  useEffect(() => {
    const container = root.current;
    if (!container || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timers: number[] = [];
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = entry.target as HTMLElement;
        target.setAttribute('data-revealed', '');
        observer.unobserve(target);
        // Once faded in, drop the reveal transition so hover effects respond immediately.
        const delay = parseInt(target.style.getPropertyValue('--reveal-delay'), 10) || 0;
        timers.push(window.setTimeout(() => target.removeAttribute('data-reveal-pending'), delay + 750));
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    for (const element of Array.from(container.querySelectorAll<HTMLElement>(selector))) {
      if (element.getBoundingClientRect().top < window.innerHeight * 0.92) continue;
      const siblings = element.parentElement ? Array.from(element.parentElement.children).filter(child => child.matches(selector)) : [];
      element.style.setProperty('--reveal-delay', `${Math.min(Math.max(siblings.indexOf(element), 0), 6) * 90}ms`);
      element.setAttribute('data-reveal-pending', '');
      observer.observe(element);
    }
    return () => { observer.disconnect(); timers.forEach(clearTimeout); };
  }, [root, selector]);
}
