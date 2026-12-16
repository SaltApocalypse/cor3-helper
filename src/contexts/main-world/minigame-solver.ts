import { solveIceWall } from './ice-wall-solver.js';
import {
    ConfigHackModelError,
    ConfigHackSolver,
    TERMINAL_HACK_MODEL,
    parseConfigHackLog,
    type ConfigHackAttempt,
    type ConfigHackGuess,
    type ConfigHackLogState,
} from './config-hack.js';

export type MinigameKind = 'simple-decrypt' | 'config-hack' | 'ice-wall' | 'none';

export interface MinigameResult {
    readonly kind: MinigameKind;
    readonly solved: boolean;
    readonly message?: string;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Yields a macrotask without going through `setTimeout`.
 *
 * Chrome clamps timers in background tabs to roughly one second (and to one
 * minute after a while). The submit path used to space keystrokes with 1 ms
 * and 20 ms timers, so a single submit could take 20-40 seconds in a
 * background tab. MessageChannel tasks are not timers and are not clamped,
 * which keeps the same yields cheap regardless of tab visibility.
 *
 * It does not defeat tab freezing: a frozen page runs no tasks at all, so
 * every await simply stays parked until the tab is thawed.
 *
 * A single channel is reused and resolvers are queued, because the DOM-wait
 * loops below can yield thousands of times in a few hundred milliseconds and
 * a channel per call would be pure allocation churn.
 */
let yieldChannel: MessageChannel | null = null;
const yieldQueue: Array<() => void> = [];

function ensureYieldChannel(): MessageChannel {
    if (yieldChannel) return yieldChannel;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
        yieldQueue.shift()?.();
    };
    // Node keeps the event loop alive for an open port. Browsers have no
    // unref, so this only matters for the unit tests.
    (channel.port1 as MessagePort & { unref?: () => void }).unref?.();
    yieldChannel = channel;
    return channel;
}

/** Exported for tests: proves the yield is a macrotask, not a timer. */
export function yieldToTask(): Promise<void> {
    if (typeof MessageChannel === 'undefined') {
        return new Promise((resolve) => setTimeout(resolve, 0));
    }
    const channel = ensureYieldChannel();
    return new Promise((resolve) => {
        yieldQueue.push(resolve);
        channel.port2.postMessage(0);
    });
}

const nextTask = yieldToTask;

/** Send a diagnostic line through the content script into the extension log. */
function traceMinigame(message: string, data?: Record<string, unknown>): void {
    try {
        window.postMessage({
            version: 2,
            type: 'V2_MINIGAME_TRACE',
            message,
            ...(data ? { data } : {}),
        }, '*');
    } catch {
        // The page may be tearing down.
    }
}

export type MinigameSessionSource = 'auto' | 'bridge';

interface MinigameSession {
    readonly id: number;
    readonly source: MinigameSessionSource;
    readonly startedAt: number;
    /** Wall-clock ceiling; only checked when JS runs, so it is not a watchdog. */
    readonly hardDeadline: number;
    readonly requestId?: string;
    abort: boolean;
    revoked: boolean;
}
let sessionCounter = 0;
let activeSession: MinigameSession | null = null;

/** Market-task solves preempt the background auto-solver tick. */
export function shouldPreemptMinigameSession(
    next: MinigameSessionSource,
    active: MinigameSessionSource,
): boolean {
    return next === 'bridge' && active === 'auto';
}

/** True while the session may still touch the page. */
function isLive(session: MinigameSession, deadline: number): boolean {
    return !session.abort && !session.revoked && Date.now() < deadline;
}

function revokeSession(session: MinigameSession): void {
    session.revoked = true;
    session.abort = true;
}

/**
 * Waits for a revoked session to settle. The owner releases the slot in its
 * `finally`, so this only returns early once the slot is actually free.
 */
async function waitForSessionRelease(session: MinigameSession, timeoutMs: number): Promise<void> {
    const until = Date.now() + timeoutMs;
    let spins = 0;
    while (activeSession === session && Date.now() < until) {
        if (++spins % 8 === 0) await sleep(25);
        else await nextTask();
    }
}

let lastStuckReportAt = 0;

function reportMinigameStuck(kind: string, reason: string): void {
    const now = Date.now();
    if (now - lastStuckReportAt < 30_000) return;
    lastStuckReportAt = now;
    try {
        window.postMessage({ version: 2, type: 'V2_MINIGAME_STUCK', kind, reason }, '*');
    } catch {
        // The game page may be tearing down.
    }
}

function simpleDecryptApp(): Element | null {
    return document.querySelector('[data-component-name="SimpleDecryptApplication"], [data-sentry-component="SimpleDecryptApplication"], [data-component-name="SimpleDecryptionApplication"], [data-sentry-component="SimpleDecryptionApplication"], [data-component-name="DecryptionApplication"], [data-sentry-component="DecryptionApplication"]');
}

function configHackApp(): Element | null {
    // The in-game window is named "Terminal Hack"; the internal kind stays
    // `config-hack` for compatibility with existing settings and bridge data.
    return document.querySelector('[data-sentry-component="ConfigHackApplication"], [data-component-name="ConfigHackApplication"]');
}

function iceWallApp(): Element | null {
    return document.querySelector('[data-component-name="IceWallBreakApplication"], [data-sentry-component="IceWallBreakApplication"], [data-component-name="WallBoard"], [data-sentry-component="WallBoard"]');
}

function decryptButton(): HTMLElement | null {
    return document.querySelector('[data-sentry-element="DecryptButtonStyled"], button.go1966296074');
}

function progressPercent(): number | null {
    const label = document.querySelector('[data-sentry-element="FooterCenterLabelStyled"]');
    if (!label) return null;
    const match = (label.textContent ?? '').match(/(\d+)\s*%/);
    return match?.[1] ? Number(match[1]) : null;
}

async function solveSimpleDecrypt(session: MinigameSession, deadline: number): Promise<MinigameResult> {
    await sleep(500);
    if (!isLive(session, deadline)) return { kind: 'simple-decrypt', solved: false, message: 'aborted' };
    let button = decryptButton();
    const buttonWaitStarted = Date.now();
    while (!button && Date.now() - buttonWaitStarted < 10_000 && Date.now() < deadline) {
        if (!isLive(session, deadline)) return { kind: 'simple-decrypt', solved: false, message: 'aborted' };
        await sleep(250);
        button = decryptButton();
    }
    if (!button) {
        reportMinigameStuck('simple-decrypt', 'decrypt button did not render');
        return { kind: 'simple-decrypt', solved: false, message: 'decrypt button not found' };
    }
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const started = Date.now();
    while (Date.now() - started < 120_000 && Date.now() < deadline) {
        if (!isLive(session, deadline)) return { kind: 'simple-decrypt', solved: false, message: 'aborted' };
        if (!simpleDecryptApp()) return { kind: 'simple-decrypt', solved: true };
        if ((progressPercent() ?? 0) >= 100) {
            await sleep(2000);
            return { kind: 'simple-decrypt', solved: true };
        }
        await sleep(500);
    }
    return { kind: 'simple-decrypt', solved: false, message: isLive(session, deadline) ? 'timed out' : 'aborted' };
}

/** The four value buttons, excluding the submit button. */
function fieldButtons(): HTMLElement[] {
    return [...document.querySelectorAll('[data-sentry-component="ParameterCells"] button[type="button"]')]
        .filter((button) => button.getAttribute('data-sentry-element') !== 'SendButtonStyled') as HTMLElement[];
}

function buttonValue(button: HTMLElement): string {
    const spans = button.querySelectorAll('span');
    // The value is normally the second span, but a changed markup (an extra
    // icon span) must not silently read the label instead of the value.
    if (spans.length >= 2) return (spans[1]?.textContent ?? '').trim();
    return (button.textContent ?? '').trim();
}

/**
 * Reads all field values in one pass. Returns null when the DOM does not show
 * exactly one non-empty value per field, so callers can refuse to submit
 * instead of guessing which button is which.
 */
function readFieldValues(expected: number): string[] | null {
    const buttons = fieldButtons();
    if (buttons.length !== expected) return null;
    const values = buttons.map(buttonValue);
    return values.every((value) => value.length > 0) ? values : null;
}

function configHackLogContainer(): Element | null {
    return document.querySelector('[data-sentry-element="LogContentStyled"][data-sentry-source-file="config-hack-application.tsx"]');
}

function logLines(): string[] {
    const container = configHackLogContainer();
    if (!container) return [];
    const all = [...container.querySelectorAll('div')];
    // Only innermost entries: a wrapper div contains every attempt and would
    // make the parser count the same preview/result more than once.
    const source = all.some((entry) => !entry.querySelector('div'))
        ? all.filter((entry) => !entry.querySelector('div'))
        : all;
    return source
        .map((entry) => (entry.textContent ?? '').trim())
        .filter((line) => line.length > 0);
}

function readConfigHackState(): ConfigHackLogState {
    return parseConfigHackLog(logLines());
}

function configHackLogTail(maxLength = 240): string {
    const lines = logLines();
    const tail = lines.slice(-3).join(' | ');
    return tail.length > maxLength ? tail.slice(-maxLength) : tail;
}

async function dispatchKey(element: Element, key: string, keyCode: number, count = 1): Promise<void> {
    for (let index = 0; index < count; index++) {
        for (const type of ['keydown', 'keypress', 'keyup']) {
            element.dispatchEvent(new KeyboardEvent(type, {
                key,
                code: key,
                keyCode,
                charCode: type === 'keypress' ? keyCode : 0,
                bubbles: true,
                cancelable: true,
            }));
        }
        // A macrotask boundary lets the game commit each step before the next
        // one arrives. This used to be a 1 ms timer, which Chrome stretches to
        // about a second in a background tab.
        if (count > 1) await nextTask();
    }
}

/**
 * Polls until `predicate` holds, yielding cheaply between attempts. Replaces
 * fixed "wait a bit and hope the game re-rendered" delays.
 */
async function waitFor(predicate: () => boolean, timeoutMs: number, deadline: number): Promise<boolean> {
    const until = Math.min(Date.now() + timeoutMs, deadline);
    while (true) {
        if (predicate()) return true;
        if (Date.now() >= until) return predicate();
        await nextTask();
    }
}

type SubmitOutcome = 'submitted' | 'failed' | 'aborted';

async function submitGuess(
    session: MinigameSession,
    fields: readonly (readonly string[])[],
    values: readonly string[],
    deadline: number,
): Promise<SubmitOutcome> {
    const container = configHackApp();
    if (!container) return 'failed';
    (container as HTMLElement).focus();
    await nextTask();
    if (!isLive(session, deadline)) return 'aborted';

    // Move focus back to the first field. The game wraps focus, so this is a
    // fixed number of presses rather than a computed distance.
    await dispatchKey(container, 'ArrowLeft', 37, fields.length);
    if (!isLive(session, deadline)) return 'aborted';

    for (let field = 0; field < fields.length; field++) {
        if (field > 0) {
            await dispatchKey(container, 'ArrowRight', 39);
            if (!isLive(session, deadline)) return 'aborted';
        }
        const options = fields[field] ?? [];
        const targetValue = values[field] ?? '';
        const target = options.indexOf(targetValue);
        if (target < 0) return 'failed';

        const current = readFieldValues(fields.length)?.[field] ?? '';
        const currentIndex = options.indexOf(current);
        if (currentIndex < 0) return 'failed';
        if (currentIndex === target) continue;

        const numOptions = options.length;
        const downSteps = ((currentIndex - target) % numOptions + numOptions) % numOptions;
        const upSteps = ((target - currentIndex) % numOptions + numOptions) % numOptions;
        const useDown = downSteps <= upSteps;
        await dispatchKey(container, useDown ? 'ArrowDown' : 'ArrowUp', useDown ? 40 : 38, Math.min(downSteps, upSteps));
        if (!isLive(session, deadline)) return 'aborted';

        const settled = await waitFor(
            () => (readFieldValues(fields.length)?.[field] ?? '') === targetValue,
            500,
            deadline,
        );
        if (!settled) return 'failed';
    }

    const finalValues = readFieldValues(fields.length);
    if (!finalValues || fields.some((field, index) => finalValues[index] !== values[index])) {
        return 'failed';
    }
    await dispatchKey(container, 'Enter', 13);
    return 'submitted';
}

function configHackReady(): boolean {
    const state = readConfigHackState();
    return state.fields.length > 0 || state.attempts.length > 0 || state.limit !== null;
}

type AttemptWait =
    | { readonly kind: 'attempt'; readonly attempt: ConfigHackAttempt }
    | { readonly kind: 'closed'; readonly solved: boolean }
    | { readonly kind: 'timeout' };

/**
 * Waits for the response to *this* guess. Matching the echoed values matters:
 * without it a manual guess, or a stale echo left in the log, would have its
 * feedback attributed to the solver's own submission and corrupt the
 * candidate set.
 *
 * A MutationObserver catches the log update immediately even when timers are
 * throttled in a background tab; the timer is only a fallback.
 */
function waitForNewAttempt(
    beforeCount: number,
    expected: readonly string[],
    session: MinigameSession,
    deadline: number,
    timeout = 10_000,
): Promise<AttemptWait> {
    const started = Date.now();
    const expectedKey = expected.join(' ');
    return new Promise((resolve) => {
        let finished = false;
        let lastSeen: ConfigHackAttempt | null = null;
        let pollTimer: ReturnType<typeof setTimeout> | null = null;
        let observer: MutationObserver | null = null;

        const finish = (value: AttemptWait): void => {
            if (finished) return;
            finished = true;
            if (pollTimer !== null) clearTimeout(pollTimer);
            observer?.disconnect();
            resolve(value);
        };

        const check = (): void => {
            if (finished) return;
            // Read the log before checking liveness: a response that lands just
            // as the deadline passes is still this guess's response.
            const state = readConfigHackState();
            if (state.attempts.length > 0) {
                lastSeen = state.attempts[state.attempts.length - 1] ?? lastSeen;
            }
            if (state.attempts.length > beforeCount) {
                const latest = state.attempts[state.attempts.length - 1];
                if (latest && latest.values.join(' ') === expectedKey) {
                    finish({ kind: 'attempt', attempt: latest });
                    return;
                }
                // Some other attempt landed first. Keep waiting for ours.
            }
            if (!isLive(session, deadline)) {
                finish({ kind: 'timeout' });
                return;
            }
            if (!configHackApp()) {
                // The window closed. The game removes the log before a re-read
                // is possible, so a win is only claimed when the last attempt
                // we saw was ours and matched.
                const won = lastSeen !== null
                    && lastSeen.values.join(' ') === expectedKey
                    && lastSeen.mismatched === 0;
                finish({ kind: 'closed', solved: won });
                return;
            }
            if (Date.now() - started >= timeout) {
                finish({ kind: 'timeout' });
                return;
            }
            if (pollTimer !== null) clearTimeout(pollTimer);
            pollTimer = setTimeout(check, 100);
        };

        const container = configHackLogContainer();
        // Observe an ancestor so a re-rendered log node does not silently
        // detach the observer and leave only the throttled poll behind.
        const target = container?.parentElement ?? container ?? document.body;
        if (target && typeof MutationObserver !== 'undefined') {
            observer = new MutationObserver(check);
            observer.observe(target, { childList: true, subtree: true, characterData: true });
        }
        check();
    });
}

/**
 * Waits (briefly) for the game to close the window after a win. Long enough to
 * cover the close animation, short enough that the session lock is not held
 * for ten seconds when the window stays open.
 */
async function waitForConfigHackClose(session: MinigameSession, timeoutMs: number): Promise<void> {
    const until = Date.now() + timeoutMs;
    let spins = 0;
    while (configHackApp() && Date.now() < until && !session.abort && !session.revoked) {
        if (++spins % 32 === 0) await sleep(50);
        else await nextTask();
    }
}

async function solveConfigHack(session: MinigameSession, deadline: number): Promise<MinigameResult> {
    const initial = readConfigHackState();
    const parsedFields = initial.fields;
    let fields: readonly (readonly string[])[] = parsedFields;
    if (fields.length === 0) {
        if (!configHackApp()) return { kind: 'config-hack', solved: false, message: 'hack container not found' };
        // The field lines did not render, but the window is there and the
        // model is fixed, so fall back to it instead of abandoning the round.
        fields = TERMINAL_HACK_MODEL;
        traceMinigame('Terminal Hack using built-in field model', { reason: 'no field lines in the log' });
    }

    const buildStarted = Date.now();
    let solver: ConfigHackSolver;
    try {
        solver = new ConfigHackSolver(fields);
    } catch (error) {
        const message = error instanceof ConfigHackModelError ? error.message : String(error);
        traceMinigame('Terminal Hack model rejected', {
            message,
            fields: fields.length,
            options: fields.map((field) => field.length),
        });
        return { kind: 'config-hack', solved: false, message: `unusable field model (${message})` };
    }
    const buildMs = Date.now() - buildStarted;

    traceMinigame('Terminal Hack detected', {
        fields: fields.length,
        options: fields.map((field) => field.length),
        combos: solver.size,
        buildMs,
        limit: initial.limit,
        attemptsLeft: initial.attemptsLeft,
        attemptsParsed: initial.attempts.length,
        duplicateFields: initial.duplicateFields,
        modelSource: parsedFields.length > 0 ? 'log' : 'built-in',
    });

    const history: ConfigHackGuess[] = [];
    for (const attempt of initial.attempts) {
        const guess = solver.encode(attempt.values);
        if (guess >= 0) history.push({ guess, mismatched: attempt.mismatched });
    }
    if (history.some((entry) => entry.mismatched === 0)) {
        return { kind: 'config-hack', solved: true };
    }

    let limit = initial.limit ?? (initial.attemptsLeft !== null ? history.length + initial.attemptsLeft : 6);
    let guessNumber = history.length;

    while (true) {
        if (!isLive(session, deadline)) {
            return {
                kind: 'config-hack',
                solved: false,
                message: session.abort || session.revoked ? 'aborted' : 'timed out',
            };
        }

        // One cumulative budget for the whole round: the previous version
        // restarted a four-second search budget on every attempt, which is how
        // six attempts turned into ninety seconds.
        const solveStarted = Date.now();
        const solution = solver.solve(history, Math.max(limit, history.length));
        const solveMs = Date.now() - solveStarted;

        if (solution.left <= 0) {
            return { kind: 'config-hack', solved: false, message: `attempt limit reached (${history.length}/${limit})` };
        }
        if (!solution.move) {
            return {
                kind: 'config-hack',
                solved: false,
                message: `no combination fits the log (attempts ${history.length}/${limit}; log: ${configHackLogTail()})`,
            };
        }

        const values = solver.combos[solution.move.guess];
        if (!values) return { kind: 'config-hack', solved: false, message: 'solver produced no guess' };

        const beforeCount = readConfigHackState().attempts.length;
        traceMinigame('Terminal Hack submit', {
            guess: guessNumber + 1,
            values: values.join(' '),
            history: history.length,
            limit,
            solveMs,
            planner: solution.planner,
            candidates: solution.candidates.length,
        });

        const submitStarted = Date.now();
        const outcome = await submitGuess(session, fields, values, deadline);
        const submitMs = Date.now() - submitStarted;
        traceMinigame('Terminal Hack submit finished', { guess: guessNumber + 1, outcome, submitMs });

        if (outcome === 'aborted') {
            return {
                kind: 'config-hack',
                solved: false,
                message: session.abort || session.revoked ? 'aborted' : 'timed out while submitting',
            };
        }
        if (outcome === 'failed') {
            return {
                kind: 'config-hack',
                solved: false,
                message: `failed to submit guess ${guessNumber + 1} (${values.join(' ')}; solve ${solveMs}ms, submit ${submitMs}ms)`,
            };
        }

        const waitStarted = Date.now();
        const waited = await waitForNewAttempt(beforeCount, values, session, deadline);
        const waitedMs = Date.now() - waitStarted;
        traceMinigame(waited.kind === 'attempt' ? 'Terminal Hack response' : `Terminal Hack response ${waited.kind}`, {
            guess: guessNumber + 1,
            waitedMs,
            attemptsBefore: beforeCount,
            attemptsParsed: readConfigHackState().attempts.length,
            ...(waited.kind === 'attempt'
                ? { values: waited.attempt.values.join(' '), mismatched: waited.attempt.mismatched }
                : { submittedValues: values.join(' '), tail: configHackLogTail() }),
        });

        guessNumber += 1;

        if (waited.kind === 'closed') {
            if (waited.solved) {
                return { kind: 'config-hack', solved: true };
            }
            return {
                kind: 'config-hack',
                solved: false,
                message: `minigame closed before the response was logged (guess ${guessNumber}, ${values.join(' ')})`,
            };
        }
        if (waited.kind === 'timeout') {
            return {
                kind: 'config-hack',
                solved: false,
                message: `no response for guess ${guessNumber} (attempts ${history.length}/${limit}; solve ${solveMs}ms, submit ${submitMs}ms, wait ${waitedMs}ms, before ${beforeCount}, parsed ${readConfigHackState().attempts.length}; log: ${configHackLogTail()})`,
            };
        }
        if (waited.attempt.mismatched === 0) {
            await waitForConfigHackClose(session, 2_000);
            return { kind: 'config-hack', solved: true };
        }

        const guess = solver.encode(waited.attempt.values);
        if (guess < 0) {
            return {
                kind: 'config-hack',
                solved: false,
                message: `unknown response values "${waited.attempt.values.join(' ')}" (log: ${configHackLogTail()})`,
            };
        }
        history.push({ guess, mismatched: waited.attempt.mismatched });
        const latest = readConfigHackState();
        if (latest.limit !== null) limit = latest.limit;
        if (latest.attemptsLeft !== null) limit = latest.attempts.length + latest.attemptsLeft;
    }
}
/**
 * Waits for a known minigame and solves it when supported. ICE Wall is detected
 * but reported as unsupported until its TS solver is implemented.
 */
export function detectMinigameKind(): MinigameKind | null {
    if (simpleDecryptApp()) return 'simple-decrypt';
    if (configHackApp()) return 'config-hack';
    if (iceWallApp()) return 'ice-wall';
    return null;
}

/** Snapshot used by the background before/after a solver attempt. */
export function minigameSnapshot(): { readonly kind: MinigameKind | null; readonly open: boolean } {
    const kind = detectMinigameKind();
    return { kind, open: kind !== null };
}

/** Wait for the game to close the minigame window (round finished or game aborted). */
export async function waitForMinigameClose(timeoutMs = 30_000): Promise<boolean> {
    if (detectMinigameKind() === null) return true;
    return new Promise((resolve) => {
        const finish = (closed: boolean): void => {
            observer.disconnect();
            clearTimeout(timer);
            resolve(closed);
        };
        const observer = new MutationObserver(() => {
            if (detectMinigameKind() === null) finish(true);
        });
        const timer = setTimeout(() => finish(detectMinigameKind() === null), timeoutMs);
        observer.observe(document.documentElement, { childList: true, subtree: true });
    });
}

export async function solveMinigame(
    timeoutMs = 180_000,
    allowed: ReadonlySet<MinigameKind> = new Set(['simple-decrypt', 'config-hack', 'ice-wall']),
    source: MinigameSessionSource = 'bridge',
    requestId?: string,
): Promise<MinigameResult> {
    if (activeSession && shouldPreemptMinigameSession(source, activeSession.source)) {
        // The background auto-solver tick can keep re-attaching every second,
        // so a market task waiting for it to finish starves until its own
        // timeout. Cancel the auto session and let the task solve take over.
        revokeSession(activeSession);
        await waitForSessionRelease(activeSession, 5_000);
    }
    if (activeSession && Date.now() >= activeSession.hardDeadline) {
        // The previous run outlived its own deadline: it is either parked on a
        // timer that will never fire or orphaned by a bridge timeout. Revoke it
        // so the next job is not rejected with "already active" forever.
        revokeSession(activeSession);
        await waitForSessionRelease(activeSession, 1_000);
    }
    if (activeSession?.revoked) {
        // Revoked but still parked on an await that will never resolve.
        // Clearing the slot is safe because every DOM operation re-checks
        // `revoked`, so the stale run cannot keep driving the page. Doing this
        // before the bounded wait matters: otherwise a revoked run that never
        // settles would still make the next job wait twenty seconds.
        activeSession = null;
    }
    if (activeSession) {
        // A run that is still live owns the minigame. Give it a bounded chance
        // to finish instead of failing instantly.
        const waitUntil = Date.now() + Math.min(timeoutMs, 20_000);
        let spins = 0;
        while (activeSession && Date.now() < waitUntil) {
            if (++spins % 8 === 0) await sleep(100);
            else await nextTask();
        }
    }
    if (activeSession) return { kind: 'none', solved: false, message: 'another minigame run is already active' };

    const started = Date.now();
    const session: MinigameSession = {
        id: ++sessionCounter,
        source,
        startedAt: started,
        hardDeadline: started + Math.max(timeoutMs, 120_000) + 5_000,
        abort: false,
        revoked: false,
        ...(requestId !== undefined ? { requestId } : {}),
    };
    activeSession = session;
    try {
        let configHackStuckSince: number | null = null;
        while (Date.now() - started < timeoutMs) {
            if (!isLive(session, session.hardDeadline)) return { kind: 'none', solved: false, message: 'aborted' };
            const detected = detectMinigameKind();
            if (detected === 'config-hack' && !configHackReady()) {
                configHackStuckSince ??= Date.now();
                if (Date.now() - configHackStuckSince >= 15_000) {
                    reportMinigameStuck('config-hack', 'terminal hack did not render its fields');
                    return { kind: 'config-hack', solved: false, message: 'terminal hack stuck' };
                }
            } else {
                configHackStuckSince = null;
            }
            if (detected !== null && !allowed.has(detected)) {
                // Stop immediately instead of waiting for the timeout. The
                // caller can report a capability/configuration problem rather
                // than treating it as a failed or locked minigame.
                return { kind: detected, solved: false, message: `solver disabled for ${detected}` };
            }
            if (simpleDecryptApp() && allowed.has('simple-decrypt')) {
                return await solveSimpleDecrypt(session, started + Math.min(timeoutMs, 60_000));
            }
            if (configHackApp() && allowed.has('config-hack')) {
                if (configHackReady()) return await solveConfigHack(session, started + Math.min(timeoutMs, 60_000));
                await sleep(250);
                continue;
            }
            if (iceWallApp() && allowed.has('ice-wall')) {
                // v1 allowed ICE Wall two minutes. The server locks the room if
                // the solver leaves a multi-round wall open, so a 30-90 second
                // caller deadline is not a safe cap for this minigame.
                return await solveIceWall(() => session.abort || session.revoked, started + Math.max(timeoutMs, 120_000));
            }
            await sleep(250);
        }
        return { kind: 'none', solved: false, message: 'no minigame detected' };
    } finally {
        if (activeSession === session) activeSession = null;
    }
}

/**
 * A cancel only applies to the run it was issued for. Without this, a bridge
 * request that timed out would abort whatever run replaced it.
 */
export function cancelAppliesTo(
    active: { readonly requestId?: string } | null,
    requestId?: string,
): boolean {
    if (!active) return false;
    if (requestId === undefined) return true;
    if (active.requestId === undefined) return true;
    return active.requestId === requestId;
}

/**
 * Aborts the active run. When `requestId` is given only that request's run is
 * cancelled, so a late timeout cannot kill a run that already replaced it.
 */
export function cancelMinigame(requestId?: string): void {
    if (!cancelAppliesTo(activeSession, requestId)) return;
    if (activeSession) activeSession.abort = true;
}
