import { useEffect, useEffectEvent, useState } from 'react';

// Status updates must not restart the timer. Only a new operation gets a
// fresh minute. Callers skip ticks while a request is already in flight.
export function useSetupPolling(operation: string | null, refresh: () => void) {
  const tick = useEffectEvent(refresh);
  const [expired, setExpired] = useState<string | null>(null);
  useEffect(() => {
    setExpired(null);
    if (!operation) return;
    const deadline = Date.now() + 60_000;
    let attempts = 0;
    const interval = window.setInterval(() => {
      if (Date.now() <= deadline && attempts++ < 20) tick();
    }, 3000);
    const timeout = window.setTimeout(() => {
      window.clearInterval(interval);
      setExpired(operation);
    }, 60_000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [operation]);
  return Boolean(operation && expired === operation);
}
