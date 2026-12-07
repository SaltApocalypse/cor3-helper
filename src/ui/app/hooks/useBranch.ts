import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { PopupPortal } from '../../../application/popup/portal.js';
import type { BranchRegistryView } from '../../../contracts/branch-registry.js';
import type { PopupPage } from '../AppShell.js';

/**
 * Branch directory state. The page is read-only; this hook owns the one
 * portal request, the last successful view and the local search query.
 */
export interface BranchDeps {
    readonly activePage: PopupPage;
}

export interface BranchState {
    readonly projects: BranchRegistryView['projects'];
    readonly loaded: boolean;
    readonly loading: boolean;
    readonly refreshing: boolean;
    readonly stale: boolean;
    readonly error: boolean;
    readonly fetchedAt: number | null;
    readonly query: string;
    readonly setQuery: (value: string) => void;
    readonly refresh: () => Promise<void>;
}

export function useBranch(portal: PopupPortal, deps: BranchDeps): BranchState {
    const { activePage } = deps;
    const [data, setData] = useState<BranchRegistryView | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(false);
    const [query, setQuery] = useState('');
    const dataRef = useRef<BranchRegistryView | null>(null);
    const requestId = useRef(0);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            requestId.current += 1;
        };
    }, []);

    const refresh = useCallback(async () => {
        const id = ++requestId.current;
        const hasData = dataRef.current !== null;
        if (hasData) setRefreshing(true);
        else setLoading(true);
        setError(false);

        try {
            const response = await portal.branchRegistry();
            if (!mounted.current || id !== requestId.current) return;
            if (response.ok) {
                dataRef.current = response.value;
                setData(response.value);
                setError(false);
            } else {
                setError(true);
                const current = dataRef.current;
                if (current) {
                    const next: BranchRegistryView = { ...current, stale: true };
                    dataRef.current = next;
                    setData(next);
                }
            }
        } catch {
            if (!mounted.current || id !== requestId.current) return;
            setError(true);
            const current = dataRef.current;
            if (current) {
                const next: BranchRegistryView = { ...current, stale: true };
                dataRef.current = next;
                setData(next);
            }
        } finally {
            if (mounted.current && id === requestId.current) {
                setLoading(false);
                setRefreshing(false);
                setLoaded(true);
            }
        }
    }, [portal]);

    useEffect(() => {
        if (activePage !== 'branch') return;
        void refresh();
    }, [activePage, refresh]);

    return {
        projects: data?.projects ?? [],
        loaded,
        loading,
        refreshing,
        stale: data?.stale ?? false,
        error,
        fetchedAt: data?.fetchedAt ?? null,
        query,
        setQuery,
        refresh,
    };
}
