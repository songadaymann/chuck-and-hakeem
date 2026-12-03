// Keyboard focus for a panel (player review, Wave 4): on open, focus moves into the panel (its close button by
// default); Tab and Shift+Tab stay inside it while it is open; on close, focus goes back to whatever opened it, but only
// if that was reached by keyboard (a mouse-clicked chip keeps no focus, so SPACE digs rather than pressing it again).
// Also marks the panel aria-modal. Esc stays with each panel's own key handling.
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export function modalFocus(root, first = null) {
  let back = null;
  if (!root.getAttribute('role')) root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  const items = () => [...root.querySelectorAll(FOCUSABLE)].filter((e) => !e.disabled && !e.closest('[hidden]') && e.getClientRects().length);
  // On window, in the capture phase, because the panels' own key handlers stop keys there (stopPropagation leaves
  // other listeners on window running; a panel that uses stopImmediatePropagation calls key() itself).
  const key = (e) => {
    if (e.key !== 'Tab' || root.hidden) return;
    const l = items();
    if (!l.length) { e.preventDefault(); return; }
    const a = l[0], z = l[l.length - 1], at = document.activeElement, inside = root.contains(at);
    if (e.shiftKey && (at === a || !inside)) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && (at === z || !inside)) { e.preventDefault(); a.focus(); }
  };
  addEventListener('keydown', key, true);
  return {
    key,
    opened() {
      const at = document.activeElement;
      back = at && at !== document.body && !root.contains(at) && at.matches?.(':focus-visible') ? at : null;
      if (root.contains(document.activeElement)) return;   // the panel put focus somewhere itself (a field)
      const f = (typeof first === 'function' ? first() : first) || items()[0];
      try { f?.focus({ preventScroll: true }); } catch (e) { /* gone */ }
    },
    closed() {
      const b = back;
      back = null;
      if (root.contains(document.activeElement)) document.activeElement.blur?.();
      if (b && document.contains(b)) try { b.focus({ preventScroll: true }); } catch (e) { /* gone */ }
    },
  };
}
