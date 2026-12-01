import { useCallback, useState } from 'preact/hooks';
import type { PopupPortal } from '../../../application/popup/portal.js';
import type { StashRenewStatus } from '../../../application/specialists/renewal-status.js';
import { usePolling } from './usePolling.js';

export interface StashRenewState {
    readonly status: StashRenewStatus | null;
    readonly busy: boolean;
    readonly error: string | null;
    readonly load: () => Promise<void>;
    readonly toggle: () => Promise<string | null>;
    readonly dismissNotice: () => Promise<void>;
}

/**
 * Warehouse expansion auto-renew switch/status shared by the Inventory and
 * Overview pages. The backend owns the one-shot alarm and retry schedule.
 */
export function useStashRenew(portal: PopupPortal, enabled: boolean): StashRenewState {
    const [status, setStatus] = useState<StashRenewStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        const response = await portal.stashRenewStatus();
        if (response.ok) setStatus(response.value);
    }, [portal]);

    const toggle = useCallback(async (): Promise<string | null> => {
        setBusy(true);
        setError(null);
        try {
            const response = status?.enabled
                ? await portal.disableStashRenew()
                : await portal.enableStashRenew();
            if (!response.ok) {
                setError(response.error.message);
                return response.error.message;
            }
            await load();
            return null;
        } finally {
            setBusy(false);
        }
    }, [portal, status, load]);

    const dismissNotice = useCallback(async () => {
        const response = await portal.dismissStashRenewNotice();
        if (response.ok) await load();
    }, [portal, load]);

    usePolling(load, 30_000, { enabled });

    return { status, busy, error, load, toggle, dismissNotice };
}
