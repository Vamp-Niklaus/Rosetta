import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

const isServer = typeof window === "undefined";

export function useHydrated() {
  const [hydrated, setHydrated] = useState(!isServer);
  useEffect(() => {
    if (isServer) setHydrated(true);
  }, []);
  return hydrated;
}

/** React Query data fetcher with API integration */
export function useLocalData<T>(key: QueryKey, fn: () => Promise<T>) {
  const hydrated = useHydrated();
  return useQuery({
    queryKey: key,
    queryFn: fn,
    enabled: hydrated,
    staleTime: 1000 * 60 * 15,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}

export function useRefresh() {
  const qc = useQueryClient();
  return useCallback(
    (key: QueryKey) => {
      qc.invalidateQueries({ queryKey: key });
    },
    [qc],
  );
}
