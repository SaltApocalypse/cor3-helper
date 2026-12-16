import { useEffect, useRef } from 'preact/hooks';

export interface PollingOptions {
    readonly enabled?: boolean;
    readonly pauseWhenHidden?: boolean;
    readonly immediate?: boolean;
}

export type PollingLoopOptions = Pick<PollingOptions, 'enabled' | 'pauseWhenHidden'>;
type PollingTask = () => number | null | Promise<number | null>;
type PollingVisibility = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
type InFlight = { current: Promise<number | null> | null };

interface PollingSchedule {
    readonly immediate: boolean;
    readonly intervalMs: number;
    readonly visibility?: PollingVisibility | undefined;
    readonly inFlight: InFlight;
}

/** Owns at most one request and one timeout, including across hook restarts. */
export function startPolling(task: PollingTask, { immediate, intervalMs, visibility, inFlight }: PollingSchedule): () => void {
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const hidden = () => visibility?.visibilityState === 'hidden';
    const clearTimer = () => {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
    };

    const schedule = (delay: number) => {
        clearTimer();
        timer = setTimeout(() => {
            timer = undefined;
            void tick();
        }, delay);
    };

    const tick = async (): Promise<void> => {
        if (stopped || running || hidden()) return;
        running = true;
        try {
            // A previous effect may still have a request in flight after the
            // panel switched away and back. Let it finish before reading again.
            if (inFlight.current) await inFlight.current.catch(() => undefined);
            if (stopped || hidden()) return;

            const request = Promise.resolve().then(task);
            inFlight.current = request;
            let delay: number | null = intervalMs;
            try {
                delay = await request;
            } catch {
                // Retry at the regular interval when a request rejects.
            } finally {
                if (inFlight.current === request) inFlight.current = null;
            }
            if (delay === null) stopped = true;
            if (!stopped && !hidden() && delay !== null) schedule(delay);
        } finally {
            running = false;
        }
    };

    const onVisibilityChange = () => {
        clearTimer();
        if (!hidden()) void tick();
    };

    visibility?.addEventListener('visibilitychange', onVisibilityChange);
    if (!hidden()) {
        if (immediate) void tick();
        else schedule(intervalMs);
    }
    return () => {
        stopped = true;
        clearTimer();
        visibility?.removeEventListener('visibilitychange', onVisibilityChange);
    };
}

function usePollingSchedule(task: PollingTask, intervalMs: number, { enabled = true, pauseWhenHidden = true, immediate = true }: PollingOptions): void {
    const taskRef = useRef(task);
    const inFlight = useRef<Promise<number | null> | null>(null);
    taskRef.current = task;

    useEffect(() => {
        if (!enabled) return;
        return startPolling(() => taskRef.current(), {
            immediate,
            intervalMs,
            visibility: pauseWhenHidden && typeof document !== 'undefined' ? document : undefined,
            inFlight,
        });
    }, [enabled, immediate, intervalMs, pauseWhenHidden]);
}

export function usePolling(task: () => void | Promise<void>, intervalMs: number, options: PollingOptions = {}): void {
    usePollingSchedule(async () => {
        await task();
        return intervalMs;
    }, intervalMs, options);
}

/** The task returns the next delay, or null to stop this polling effect. */
export function usePollingLoop(task: PollingTask, options: PollingLoopOptions = {}): void {
    usePollingSchedule(task, 5_000, options);
}
