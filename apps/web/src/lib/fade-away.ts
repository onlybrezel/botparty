/**
 * Lets something that was closed fade out instead of vanishing. Use it as `ref` of the element.
 * React removes the element at once. It is put back for a moment, out of reach for clicks, keys and screen readers.
 */
export function fadeAway(node: HTMLElement | null) {
  if (!node) return undefined;
  const parent = node.parentNode;
  return () => {
    const next = node.nextSibling;
    queueMicrotask(() => {
      if (node.isConnected || !parent?.isConnected || typeof node.animate !== 'function') return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      node.inert = true;
      node.setAttribute('aria-hidden', 'true');
      for (const element of [node, ...node.querySelectorAll('[id], [role]')]) {
        element.removeAttribute('id');
        element.removeAttribute('role');
      }
      // Otherwise the opening animations would start again.
      for (const element of [node, ...node.querySelectorAll<HTMLElement>('[class*="animate-"]')]) element.style.animation = 'none';
      node.style.pointerEvents = 'none';
      parent.insertBefore(node, next?.parentNode === parent ? next : null);
      const remove = () => node.remove();
      node.animate({ opacity: [1, 0] }, { duration: 140, easing: 'ease-out', fill: 'forwards' }).finished.then(remove, remove);
    });
  };
}
