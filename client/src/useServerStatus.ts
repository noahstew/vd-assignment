import { useEffect, useState, useSyncExternalStore } from "react";
import { createServerStatusMonitor, type ServerStatus } from "./serverStatus";

/** Polls the API's health endpoint until it answers; reportFailure() starts waiting again. */
export function useServerStatus(healthUrl: string): ServerStatus & { reportFailure: () => void } {
  const [monitor] = useState(() => createServerStatusMonitor({ healthUrl, fetch: (input, init) => fetch(input, init) }));

  useEffect(() => {
    monitor.start();
    return () => monitor.stop();
  }, [monitor]);

  const status = useSyncExternalStore(monitor.subscribe, monitor.getStatus);
  return { ...status, reportFailure: monitor.reportFailure };
}
