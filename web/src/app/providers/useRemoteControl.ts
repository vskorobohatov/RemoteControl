import { useCallback, useEffect, useRef, useState } from "react";
import type { MetricsSnapshot, Permission, ServiceState, SessionResponse, StoredFieldSecret } from "@server/types";
import { isUnauthorized, messageOf, pingHost } from "@shared/api/client";
import { openEventStream } from "@shared/api/events";
import { clearSessionToken, loadSessionToken, saveSessionToken } from "@shared/api/session";
import { clearOfflineIdentity, loadOfflineIdentity, saveOfflineIdentity } from "@shared/api/offlineIdentity";
import { bootstrapAccount, fetchAuthStatus, fetchSession, login as loginWithPassword, logout } from "@features/auth/api";
import { fetchHistory, type HistoryWindowMinutes } from "@features/metrics/api";
import { fetchKeys, fetchServices, putServiceOptions, putServiceSecret, startService, stopService } from "@features/services/api";
import { fetchSystem, type SystemResponse } from "@features/system/api";

export type ConnectionStatus = "needs-account" | "connecting" | "live" | "reconnecting" | "offline";

export interface RemoteControl {
  status: ConnectionStatus;
  needsBootstrap: boolean;
  session: SessionResponse | null;
  /**
   * True while the session is only the identity this device last signed in with and nothing about
   * the host is known. Every page shows an empty state instead of a loader while it holds.
   */
  stale: boolean;
  /** When that identity was saved, or null when the session came from the server just now. */
  cachedAt: number | null;
  can: (permission: Permission) => boolean;
  system: SystemResponse | null;
  services: ServiceState[];
  storedSecrets: Record<string, Record<string, string>>;
  series: MetricsSnapshot[];
  sampleIntervalMs: number | null;
  historyWindowMinutes: HistoryWindowMinutes;
  setHistoryWindow: (minutes: HistoryWindowMinutes) => void;
  hasLoadedOnce: boolean;
  error: string | null;
  signIn: (login: string, password: string) => Promise<void>;
  createFirstAccount: (login: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
  reconnect: () => void;
  start: (id: string, values: Record<string, string>) => Promise<void>;
  stop: (id: string) => Promise<void>;
  setSecret: (id: string, fieldKey: string, value: string) => Promise<boolean>;
  setOptions: (id: string, values: Record<string, string>) => Promise<boolean>;
}

const POLL_INTERVAL_MS = 5000;
const RETRY_DELAY_MS = 4000;
const RECOVERY_PING_INTERVAL_MS = 3000;
/* The live series is trimmed to the selected window once its sample interval is known;
   this floor covers the span before the first history response arrives. */
const FALLBACK_MAX_POINTS = 900;

function upsertService(list: ServiceState[], next: ServiceState): ServiceState[] {
  const index = list.findIndex((item) => item.id === next.id);
  if (index === -1) {
    return [...list, next];
  }
  const copy = list.slice();
  copy[index] = next;
  return copy;
}

function appendPoint(list: MetricsSnapshot[], next: MetricsSnapshot, maxPoints: number): MetricsSnapshot[] {
  const last = list.at(-1);
  if (last !== undefined && last.t >= next.t) {
    return list;
  }
  const grown = [...list, next];
  return grown.length > maxPoints ? grown.slice(grown.length - maxPoints) : grown;
}

function windowMaxPoints(windowMinutes: number, sampleIntervalMs: number | null): number {
  if (sampleIntervalMs === null || sampleIntervalMs <= 0) {
    return FALLBACK_MAX_POINTS;
  }
  return Math.max(2, Math.ceil((windowMinutes * 60_000) / sampleIntervalMs));
}

function secretsByServiceAndField(rows: StoredFieldSecret[]): Record<string, Record<string, string>> {
  const map: Record<string, Record<string, string>> = {};
  for (const row of rows) {
    const byField = map[row.serviceId] ?? {};
    byField[row.fieldKey] = row.value;
    map[row.serviceId] = byField;
  }
  return map;
}

export function useRemoteControl(): RemoteControl {
  /* The token is what requests carry, the session is what the UI is allowed to show.
     They are set and cleared together: a token without a session is a signed-out client. */
  const [token, setToken] = useState<string | null>(() => loadSessionToken());
  const [session, setSession] = useState<SessionResponse | null>(null);
  /* The offline session is built from this device's last sign-in, so it is tracked apart from a
     session the server actually answered with; nothing may be inferred about the host from it. */
  const [stale, setStale] = useState(false);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<ConnectionStatus>(() =>
    loadSessionToken() === null ? "needs-account" : navigator.onLine ? "connecting" : "offline",
  );
  const [system, setSystem] = useState<SystemResponse | null>(null);
  const [services, setServices] = useState<ServiceState[]>([]);
  const [storedSecrets, setStoredSecrets] = useState<Record<string, Record<string, string>>>({});
  const [series, setSeries] = useState<MetricsSnapshot[]>([]);
  const [sampleIntervalMs, setSampleIntervalMs] = useState<number | null>(null);
  const [historyWindowMinutes, setHistoryWindowMinutes] = useState<HistoryWindowMinutes>(1);
  /* The stream must see the current window and sample interval without being torn down for
     either, so its trimming reads them from refs. */
  const historyWindowRef = useRef(historyWindowMinutes);
  const sampleIntervalRef = useRef<number | null>(sampleIntervalMs);
  historyWindowRef.current = historyWindowMinutes;
  sampleIntervalRef.current = sampleIntervalMs;
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const can = useCallback(
    (permission: Permission): boolean => session?.permissions.includes(permission) ?? false,
    [session],
  );

  const clearData = useCallback(() => {
    setSystem(null);
    setServices([]);
    setStoredSecrets({});
    setSeries([]);
    setSampleIntervalMs(null);
    setHasLoadedOnce(false);
  }, []);

  /* A session built from this device's last sign-in. It carries no permissions on purpose: the role
     table lives on the server and must not be mirrored here, so a stale view decides what to show by
     the `stale` flag rather than by pretending to know what the account may do. */
  const offlineSession = useCallback((): SessionResponse | null => {
    const identity = loadOfflineIdentity();
    if (identity === null) {
      return null;
    }
    return {
      user: {
        id: 0,
        login: identity.login,
        role: identity.role,
        createdAt: 0,
        updatedAt: 0,
        lastLoginAt: null,
      },
      permissions: [],
      expiresAt: 0,
    };
  }, []);

  /* Who is this, and does the server even have accounts yet? Runs on mount and on every
     manual reconnect, so a server that was down comes back without a page reload. */
  useEffect(() => {
    let disposed = false;

    const resolve = async () => {
      if (loadSessionToken() !== null) {
        try {
          const existing = await fetchSession();
          if (!disposed) {
            setSession(existing);
            setStale(false);
            setCachedAt(null);
            setNeedsBootstrap(false);
            setError(null);
            saveOfflineIdentity(existing.user.login, existing.user.role);
          }
          return;
        } catch (caught) {
          if (!isUnauthorized(caught)) {
            /* The host answered nothing. If this device signed in before, show the shell around that
               identity so the app is navigable; otherwise there is genuinely nothing to show. */
            const fallback = offlineSession();
            if (!disposed) {
              if (fallback !== null) {
                setSession(fallback);
                setStale(true);
                setCachedAt(loadOfflineIdentity()?.savedAt ?? null);
              }
              setError(messageOf(caught));
              setStatus("offline");
            }
            return;
          }
          /* Expired or revoked: drop it and fall through to the sign-in form. */
          clearSessionToken();
          clearOfflineIdentity();
          setToken(null);
        }
      }

      try {
        const auth = await fetchAuthStatus();
        if (!disposed) {
          setNeedsBootstrap(auth.needsBootstrap);
          setStatus("needs-account");
          setError(null);
        }
      } catch (caught) {
        if (!disposed) {
          setError(messageOf(caught));
          setStatus("offline");
        }
      }
    };

    void resolve();
    return () => {
      disposed = true;
    };
  }, [attempt, offlineSession]);

  const bootstrap = useCallback(
    async (onSessionExpired: () => void): Promise<void> => {
      try {
        const serviceList = await fetchServices();
        setServices(serviceList.services);
        setHasLoadedOnce(true);
        setError(null);
        setStatus("live");
      } catch (caught) {
        if (isUnauthorized(caught)) {
          onSessionExpired();
          return;
        }
        setError(messageOf(caught));
        setStatus("offline");
      }
    },
    [],
  );

  /* The machine report is guarded by metrics:view exactly like the history is. The Controls
     card uses it only to name the machine it is about to power off, so a role that may not
     read it gets a card without that line rather than an error. */
  const loadSystem = useCallback(async (): Promise<void> => {
    try {
      const report = await fetchSystem();
      setSystem(report);
    } catch (caught) {
      if (!isUnauthorized(caught)) {
        return;
      }
      setSystem(null);
    }
  }, []);

  /* Telemetry is a separate request because a role without metrics:view is refused,
     and a refused history must not take the service list down with it. */
  const loadHistory = useCallback(async (windowMinutes: number): Promise<void> => {
    try {
      const history = await fetchHistory(windowMinutes);
      setSeries(history.points);
      setSampleIntervalMs(history.sampleIntervalMs);
    } catch (caught) {
      if (!isUnauthorized(caught)) {
        return;
      }
      setSeries([]);
      setSampleIntervalMs(null);
    }
  }, []);

  const setHistoryWindow = useCallback(
    (minutes: HistoryWindowMinutes) => {
      setHistoryWindowMinutes(minutes);
      void loadHistory(minutes);
    },
    [loadHistory],
  );

  /* Stored secrets belong to services:control exactly like a start does, so a role that
     cannot start a service never fetches the value it could only have typed anyway. */
  const loadKeys = useCallback(async (): Promise<void> => {
    try {
      const fetched = await fetchKeys();
      setStoredSecrets(secretsByServiceAndField(fetched.keys));
    } catch (caught) {
      if (isUnauthorized(caught)) {
        setStoredSecrets({});
      }
    }
  }, []);

  useEffect(() => {
    if (token === null) {
      return;
    }
    /* Nothing about the host is knowable while the session is only this device's last sign-in, so
       no request is fired at all - the empty states say so instead of a loader that can never end. */
    if (stale) {
      return;
    }

    let disposed = false;
    let retryTimer: number | null = null;
    let pollTimer: number | null = null;

    const scheduleRetry = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      retryTimer = window.setTimeout(() => setAttempt((value) => value + 1), RETRY_DELAY_MS);
    };

    const signOutLocally = () => {
      if (disposed) {
        return;
      }
      clearSessionToken();
      setToken(null);
      setSession(null);
      clearData();
      setStatus("needs-account");
    };

    void bootstrap(signOutLocally);
    if (session !== null && session.permissions.includes("metrics:view")) {
      void loadHistory(historyWindowMinutes);
      void loadSystem();
    }
    if (session !== null && session.permissions.includes("services:control")) {
      void loadKeys();
    }

    pollTimer = window.setInterval(() => {
      void fetchServices()
        .then((result) => {
          if (!disposed) {
            setServices(result.services);
          }
        })
        .catch(() => undefined);
      if (!disposed && session !== null && session.permissions.includes("services:control")) {
        void loadKeys();
      }
    }, POLL_INTERVAL_MS);

    const stream = openEventStream(token, {
      onService: (service) => {
        if (!disposed) {
          setServices((previous) => upsertService(previous, service));
        }
      },
      /* A definition was created or changed: the 5s poll would catch it, but a saved
         service should appear on every open dashboard right away. */
      onConfigChange: () => {
        if (!disposed) {
          void fetchServices()
            .then((result) => {
              if (!disposed) {
                setServices(result.services);
              }
            })
            .catch(() => undefined);
        }
      },
      onMetrics: (snapshot) => {
        if (!disposed) {
          setSeries((previous) =>
            appendPoint(previous, snapshot, windowMaxPoints(historyWindowRef.current, sampleIntervalRef.current)),
          );
        }
      },
      onNotice: () => {},
      onOpen: () => {
        if (!disposed) {
          setStatus("live");
        }
      },
      onDisconnect: (terminal) => {
        if (disposed) {
          return;
        }
        /* While the browser itself reports no network a retry would be pointless, and
           the badge has to say offline over the reconnecting the dying stream reports. */
        setStatus(navigator.onLine ? "reconnecting" : "offline");
        /* EventSource retries by itself unless the browser closed it for good. */
        if (terminal) {
          scheduleRetry();
        }
      },
    });

    return () => {
      disposed = true;
      stream.close();
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [token, session, attempt, stale, bootstrap, clearData, loadHistory, loadKeys, loadSystem]);

  const startSession = useCallback(
    (result: SessionResponse & { token: string }) => {
      saveSessionToken(result.token);
      saveOfflineIdentity(result.user.login, result.user.role);
      clearData();
      setError(null);
      setStale(false);
      setCachedAt(null);
      setStatus("connecting");
      setSession(result);
      setToken(result.token);
    },
    [clearData],
  );

  const signIn = useCallback(
    async (login: string, password: string) => {
      startSession(await loginWithPassword(login, password));
    },
    [startSession],
  );

  const createFirstAccount = useCallback(
    async (login: string, password: string) => {
      startSession(await bootstrapAccount(login, password));
    },
    [startSession],
  );

  const signOut = useCallback(async () => {
    try {
      await logout();
    } catch {
      /* The server may already be gone; the local session has to end either way. */
    }
    clearSessionToken();
    clearOfflineIdentity();
    setToken(null);
    setSession(null);
    setStale(false);
    setCachedAt(null);
    clearData();
    setStatus("needs-account");
  }, [clearData]);

  /* Changing your own role or password revokes the token you are holding, so the page
     has to find out right away instead of waiting for the next request to be refused. */
  const refreshSession = useCallback(async () => {
    if (loadSessionToken() === null) {
      return;
    }
    try {
      const current = await fetchSession();
      setSession(current);
      setStale(false);
      setCachedAt(null);
      saveOfflineIdentity(current.user.login, current.user.role);
    } catch (caught) {
      if (isUnauthorized(caught)) {
        clearSessionToken();
        clearOfflineIdentity();
        setToken(null);
        setSession(null);
        setStale(false);
        setCachedAt(null);
        clearData();
        setStatus("needs-account");
      }
    }
  }, [clearData]);

  /* Leaving the offline view. The stale session is dropped first so nothing in the shell can read
     it as live while the retry is in flight; if the host still answers nothing, the resolver puts it
     back and the notice reappears. */
  const reconnect = useCallback(() => {
    setError(null);
    setStale(false);
    setCachedAt(null);
    setSession(null);
    setStatus(token === null ? "needs-account" : "connecting");
    setAttempt((value) => value + 1);
  }, [token]);

  /* The browser knows about a lost or restored network before the poll and the
     EventSource retry timers do, so answer the events instead of waiting on them. */
  useEffect(() => {
    const goOffline = () => setStatus("offline");
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", reconnect);
    };
  }, [reconnect]);

  useEffect(() => {
    if (!stale && status !== "offline") {
      return;
    }
    let disposed = false;
    const timer = window.setInterval(() => {
      if (!navigator.onLine) {
        return;
      }
      void pingHost().then((alive) => {
        if (alive && !disposed) {
          reconnect();
        }
      });
    }, RECOVERY_PING_INTERVAL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [stale, status, reconnect]);

  const runAction = useCallback(
    async (
      id: string,
      values: Record<string, string>,
      action: (id: string, values: Record<string, string>) => Promise<{ service: ServiceState }>,
    ) => {
      try {
        const result = await action(id, values);
        setServices((previous) => upsertService(previous, result.service));
      } catch {
        /* The failure reaches the reader as the service's own lastError through the stream. */
      }
    },
    [],
  );

  const start = useCallback(
    async (id: string, values: Record<string, string>) => runAction(id, values, startService),
    [runAction],
  );
  const stop = useCallback(async (id: string) => runAction(id, {}, stopService), [runAction]);

  /* A secret write goes through the same path so the service it updates lands in the list and
     the operator hears the server's own reason when it is refused. */
  const setSecret = useCallback(
    async (id: string, fieldKey: string, value: string): Promise<boolean> => {
      try {
        const result = await putServiceSecret(id, fieldKey, value);
        setServices((previous) => upsertService(previous, result.service));
        await loadKeys();
        return true;
      } catch {
        return false;
      }
    },
    [loadKeys],
  );

  const setOptions = useCallback(async (id: string, values: Record<string, string>): Promise<boolean> => {
    try {
      const result = await putServiceOptions(id, values);
      setServices((previous) => upsertService(previous, result.service));
      return true;
    } catch {
      return false;
    }
  }, []);

  return {
    status,
    needsBootstrap,
    session,
    stale,
    cachedAt,
    can,
    system,
    services,
    storedSecrets,
    series,
    sampleIntervalMs,
    historyWindowMinutes,
    setHistoryWindow,
    hasLoadedOnce,
    error,
    signIn,
    createFirstAccount,
    signOut,
    refreshSession,
    reconnect,
    start,
    stop,
    setSecret,
    setOptions,
  };
}

