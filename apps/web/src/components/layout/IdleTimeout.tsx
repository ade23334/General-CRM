import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@/components/ui";
import { lastActivityAt, markActive, recentlyActive } from "@/lib/activity";
import { useTRPC } from "@/lib/trpc";

const WARN_BEFORE_MS = 2 * 60_000;
/**
 * The server learns about activity from requests, up to ~1 minute late, so the app signs out a minute
 * before the server would, and the person sees the friendly message rather than a sudden failure.
 */
const SAFETY_MS = 60_000;
const PING_EVERY_MS = 30_000;

/**
 * Warns two minutes before the idle sign-out and signs out when the time is up. The API enforces the
 * same timeout on its own (SESSION_IDLE_MINUTES); this only makes it visible and graceful.
 */
export default function IdleTimeout() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const me = useQuery(trpc.auth.me.queryOptions());
  const keepAlive = useMutation(trpc.auth.keepAlive.mutationOptions());
  const logout = useMutation(trpc.auth.logout.mutationOptions());
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const lastPing = useRef(Date.now());
  const signingOut = useRef(false);

  const minutes = me.data?.idleTimeoutMinutes ?? 0;

  useEffect(() => {
    if (!minutes) return;
    const limit = minutes * 60_000 - SAFETY_MS;
    const tick = () => {
      const idleFor = Date.now() - lastActivityAt();
      if (idleFor >= limit) {
        if (signingOut.current) return;
        signingOut.current = true;
        const from = location.pathname + location.search;
        logout.mutate(undefined, {
          onSettled: () => {
            qc.clear();
            navigate("/login", { replace: true, state: { idleMinutes: minutes, from } });
          },
        });
        return;
      }
      setSecondsLeft(idleFor >= limit - WARN_BEFORE_MS ? Math.ceil((limit - idleFor) / 1000) : null);
      // While the person is working, tell the server now and then, even if the screen makes no requests.
      if (recentlyActive() && Date.now() - lastPing.current > PING_EVERY_MS) {
        lastPing.current = Date.now();
        keepAlive.mutate();
      }
    };
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mutations and location are read at tick time
  }, [minutes]);

  const stay = () => {
    markActive();
    lastPing.current = Date.now();
    keepAlive.mutate();
    setSecondsLeft(null);
  };

  if (secondsLeft === null) return null;
  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, "0");
  return (
    <Modal
      open
      onClose={stay}
      title="Are you still there?"
      description="To protect customer information, you'll be signed out soon because nothing has happened for a while."
      footer={
        <>
          <Button variant="secondary" onClick={() => logout.mutate(undefined, { onSettled: () => (qc.clear(), navigate("/login", { replace: true })) })}>
            Sign out now
          </Button>
          <Button onClick={stay} autoFocus>
            Stay signed in
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink" role="timer" aria-live="polite">
        Signing out in{" "}
        <span className="font-mono font-semibold">
          {mm}:{ss}
        </span>
      </p>
    </Modal>
  );
}
