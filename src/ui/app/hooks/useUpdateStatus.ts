import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { PopupPortal } from '../../../application/popup/portal.js';
import type { UpdateCheckResult } from '../../../contracts/update-check.js';

/**
 * Update status/check wiring shared by the popup and the side panel.
 *
 * Both shells used to keep their own copy of this state, which is how the popup
 * once ended up without the "update" button: one copy was wired, the other was
 * not. One hook means one place to read update state, and the architecture test
 * only has to check this file.
 */
export interface UpdateStatusState {
    readonly result: UpdateCheckResult | null;
    readonly error: string | null;
    readonly checking: boolean;
    /** Load the cached status (no network check). */
    readonly reload: () => Promise<void>;
    /** Ask the background to check for a new release. */
    readonly check: () => Promise<boolean>;
    /** Drop an in-flight response, for example when the page changes. */
    readonly cancel: () => void;
}

export function useUpdateStatus(portal: PopupPortal): UpdateStatusState {
    const [result, setResult] = useState<UpdateCheckResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const mountedRef = useRef(true);
    const requestId = useRef(0);
    const checkingRef = useRef(false);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            requestId.current += 1;
        };
    }, []);

    const cancel = useCallback(() => {
        requestId.current += 1;
    }, []);

    const reload = useCallback(async () => {
        const request = ++requestId.current;
        try {
            const response = await portal.updateStatus();
            if (!mountedRef.current || request !== requestId.current) return;
            if (response.ok) {
                setResult(response.value);
                setError(null);
            } else {
                setError(response.error.message);
            }
        } catch (caught) {
            if (!mountedRef.current || request !== requestId.current) return;
            setError(caught instanceof Error ? caught.message : String(caught));
        }
    }, [portal]);

    const check = useCallback(async (): Promise<boolean> => {
        // A ref, not the state value, so `check` keeps a stable identity and the
        // shells can depend on it without re-running their effects.
        if (checkingRef.current) return false;
        checkingRef.current = true;
        setChecking(true);
        setError(null);
        const request = ++requestId.current;
        try {
            const response = await portal.updateCheck();
            if (!mountedRef.current || request !== requestId.current) return false;
            if (response.ok) {
                setResult(response.value);
                setError(null);
                return response.value.status !== 'failed';
            }
            setError(response.error.message);
            return false;
        } catch (caught) {
            if (!mountedRef.current || request !== requestId.current) return false;
            setError(caught instanceof Error ? caught.message : String(caught));
            return false;
        } finally {
            checkingRef.current = false;
            if (mountedRef.current) setChecking(false);
        }
    }, [portal]);

    return { result, error, checking, reload, check, cancel };
}
