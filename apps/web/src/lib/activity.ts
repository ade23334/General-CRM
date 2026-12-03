/**
 * Tracks when the person last used the app (clicked, typed, scrolled, touched), shared across tabs.
 * Used for the idle sign-out, and to tell the API which requests come from a person rather than a
 * background refresh (see ACTIVITY_HEADER in apps/api/src/modules/auth/session.ts).
 */
const STORAGE_KEY = "mfcrm:last-activity";
const RECENT_MS = 60_000;

let lastActivity = Date.now();
const listeners = new Set<(at: number) => void>();

function set(at: number, broadcast: boolean) {
  if (at <= lastActivity) return;
  lastActivity = at;
  listeners.forEach((l) => l(at));
  if (broadcast) {
    try {
      localStorage.setItem(STORAGE_KEY, String(at));
    } catch {
      /* storage blocked: this tab still works on its own */
    }
  }
}

let lastWrite = 0;
export function markActive() {
  const now = Date.now();
  // Writing to storage on every mouse move would be wasteful; a few seconds' precision is plenty.
  if (now - lastWrite < 5_000) return void (lastActivity = Math.max(lastActivity, now));
  lastWrite = now;
  set(now, true);
}

export const lastActivityAt = () => lastActivity;
export const recentlyActive = () => Date.now() - lastActivity < RECENT_MS;

export function onActivity(listener: (at: number) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const ACTIVITY_HEADER = "x-mfcrm-activity";

if (typeof window !== "undefined") {
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart", "mousemove", "scroll"]) {
    window.addEventListener(type, markActive, { passive: true, capture: true });
  }
  // Activity in another tab counts too: one person, one session.
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY && e.newValue) set(Number(e.newValue), false);
  });
}
