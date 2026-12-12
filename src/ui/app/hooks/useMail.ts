import { useCallback, useEffect, useState } from 'preact/hooks';
import type { AutoMailStatus, PopupPortal } from '../../../application/popup/portal.js';

/**
 * Auto Mail switch and mailbox collection (H8 phase 7).
 * Collection feedback is shown by the action button that triggered it.
 */

export interface MailDeps {
    readonly setInventoryStatus: (value: string) => void;
    readonly loadInventory: () => Promise<void>;
}

export interface MailState {
    readonly autoMail: AutoMailStatus | null;
    readonly autoMailBusy: boolean;
    readonly mailClaimBusy: boolean;
    readonly loadAutoMail: () => Promise<void>;
    readonly toggleAutoMail: () => Promise<void>;
    readonly claimMailboxNow: () => Promise<boolean>;
}

export function useMail(portal: PopupPortal, deps: MailDeps): MailState {
    const { setInventoryStatus, loadInventory } = deps;
    const [autoMail, setAutoMail] = useState<AutoMailStatus | null>(null);
    const [autoMailBusy, setAutoMailBusy] = useState(false);
    const [mailClaimBusy, setMailClaimBusy] = useState(false);

    const loadAutoMail = useCallback(async () => {
        const response = await portal.autoMailStatus();
        if (response.ok) {
            setAutoMail(response.value);
        }
    }, [portal]);

    useEffect(() => {
        void loadAutoMail();
    }, [loadAutoMail]);

    const toggleAutoMail = useCallback(async () => {
        if (autoMailBusy) return;
        setAutoMailBusy(true);
        try {
            const response = autoMail?.enabled ? await portal.disableAutoMail() : await portal.enableAutoMail(45);
            if (!response.ok) setInventoryStatus(response.error.message);
        } finally {
            setAutoMailBusy(false);
        }
        await loadAutoMail();
    }, [portal, autoMail, autoMailBusy, loadAutoMail, setInventoryStatus]);

    const claimMailboxNow = useCallback(async (): Promise<boolean> => {
        if (mailClaimBusy) return false;
        setMailClaimBusy(true);
        try {
            const response = await portal.claimPendingMail();
            if (!response.ok) {
                setInventoryStatus(response.error.message);
                return false;
            }
            await loadInventory();
            return true;
        } finally {
            setMailClaimBusy(false);
        }
    }, [portal, mailClaimBusy, loadInventory, setInventoryStatus]);

    return {
        autoMail,
        autoMailBusy,
        mailClaimBusy,
        loadAutoMail,
        toggleAutoMail,
        claimMailboxNow,
    };
}
