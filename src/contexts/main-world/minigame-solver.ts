import { solveIceWall } from './ice-wall-solver.js';
import {
    ConfigHackSolver,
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
    abort: boolean;
    readonly source: MinigameSessionSource;
}
let activeSession: MinigameSession | null = null;

/** Market-task solves preempt the background auto-solver tick. */
export function shouldPreemptMinigameSession(
    next: MinigameSessionSource,
    active: MinigameSessionSource,
): boolean {
    return next === 'bridge' && active === 'auto';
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
    if (session.abort) return { kind: 'simple-decrypt', solved: false, message: 'aborted' };
    let button = decryptButton();
    const buttonWaitStarted = Date.now();
    while (!button && Date.now() - buttonWaitStarted < 10_000 && Date.now() < deadline) {
        if (session.abort) return { kind: 'simple-decrypt', solved: false, message: 'aborted' };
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
        if (session.abort) return { kind: 'simple-decrypt', solved: false, message: 'aborted' };
        if (!simpleDecryptApp()) return { kind: 'simple-decrypt', solved: true };
        if ((progressPercent() ?? 0) >= 100) {
            await sleep(2000);
            return { kind: 'simple-decrypt', solved: true };
        }
        await sleep(500);
    }
    return { kind: 'simple-decrypt', solved: false, message: session.abort ? 'aborted' : 'timed out' };
}

function currentFieldValues(): string[] {
    const buttons = [...document.querySelectorAll('[data-sentry-component="ParameterCells"] button[type="button"]')]
        .filter((button) => button.getAttribute('data-sentry-element') !== 'SendButtonStyled');
    return buttons.map((button) => {
        const spans = button.querySelectorAll('span');
        return spans.length >= 2 ? (spans[1]?.textContent ?? '').trim() : '';
    });
}

function logLines(): string[] {
    const container = document.querySelector('[data-sentry-element="LogContentStyled"][data-sentry-source-file="config-hack-application.tsx"]');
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
        // v1 spaced repeated key presses by one tick. Keeping that gap avoids
        // React batching several arrow steps into a single field move.
        if (count > 1) await sleep(1);
    }
}

async function submitGuess(fields: readonly (readonly string[])[], values: readonly string[]): Promise<boolean> {
    const container = configHackApp();
    if (!container) return false;
    (container as HTMLElement).focus();
    await sleep(1);
    await dispatchKey(container, 'ArrowLeft', 37, fields.length);
    await sleep(1);
    for (let field = 0; field < fields.length; field++) {
        if (field > 0) {
            await dispatchKey(container, 'ArrowRight', 39);
            await sleep(1);
        }
        const current = currentFieldValues()[field] ?? '';
        const options = fields[field] ?? [];
        const targetValue = values[field] ?? '';
        const target = options.indexOf(targetValue);
        if (target < 0) return false;
        const currentIndex = options.indexOf(current);
        if (currentIndex < 0) return false;
        if (currentIndex === target) continue;
        const numOptions = options.length;
        const downSteps = ((currentIndex - target) % numOptions + numOptions) % numOptions;
        const upSteps = ((target - currentIndex) % numOptions + numOptions) % numOptions;
        if (downSteps <= upSteps) await dispatchKey(container, 'ArrowDown', 40, downSteps);
        else await dispatchKey(container, 'ArrowUp', 38, upSteps);
        await sleep(20);
        const next = currentFieldValues()[field] ?? '';
        if (next !== targetValue) return false;
    }
    const finalValues = currentFieldValues();
    if (finalValues.length < fields.length || fields.some((field, index) => finalValues[index] !== values[index])) {
        return false;
    }
    await sleep(1);
    await dispatchKey(container, 'Enter', 13);
    return true;
}

function configHackReady(): boolean {
    const state = readConfigHackState();
    return state.fields.length > 0 || state.attempts.length > 0 || state.limit !== null;
}

/**
 * Waits for a response *newer* than `beforeCount`. The game echoes the guess
 * as a prompt and as an `Input:` line; parsing the whole log again (instead of
 * regex-matching the latest combo) keeps old attempts from satisfying the wait.
 * A MutationObserver catches the log update immediately even when timers are
 * throttled in a background tab; the timer is only a fallback.
 */
function waitForNewAttempt(
    beforeCount: number,
    session: MinigameSession,
    deadline: number,
    timeout = 10_000,
): Promise<ConfigHackAttempt | null> {
    const started = Date.now();
    return new Promise((resolve) => {
        let finished = false;
        let pollTimer: ReturnType<typeof setTimeout> | null = null;
        let observer: MutationObserver | null = null;
        const finish = (value: ConfigHackAttempt | null): void => {
            if (finished) return;
            finished = true;
            if (pollTimer !== null) clearTimeout(pollTimer);
            observer?.disconnect();
            resolve(value);
        };
        const check = (): void => {
            if (finished) return;
            if (session.abort || !configHackApp()) {
                finish(null);
                return;
            }
            const state = readConfigHackState();
            if (state.attempts.length > beforeCount) {
                finish(state.attempts[state.attempts.length - 1] ?? null);
                return;
            }
            if (Date.now() - started >= timeout || Date.now() >= deadline) {
                finish(null);
                return;
            }
            if (pollTimer !== null) clearTimeout(pollTimer);
            pollTimer = setTimeout(check, 100);
        };
        const container = document.querySelector('[data-sentry-element="LogContentStyled"][data-sentry-source-file="config-hack-application.tsx"]');
        if (container && typeof MutationObserver !== 'undefined') {
            observer = new MutationObserver(check);
            observer.observe(container, { childList: true, subtree: true, characterData: true });
        }
        check();
    });
}

async function solveConfigHack(session: MinigameSession, deadline: number): Promise<MinigameResult> {
    const initial = readConfigHackState();
    const fields = initial.fields;
    if (fields.length === 0) return { kind: 'config-hack', solved: false, message: 'could not detect fields' };
    if (!configHackApp()) return { kind: 'config-hack', solved: false, message: 'hack container not found' };
    const buildStarted = Date.now();
    const solver = new ConfigHackSolver(fields);
    const buildMs = Date.now() - buildStarted;
    traceMinigame('Terminal Hack detected', {
        fields: fields.length,
        options: fields.map((field) => field.length),
        combos: solver.size,
        buildMs,
        limit: initial.limit,
        attemptsLeft: initial.attemptsLeft,
        attemptsParsed: initial.attempts.length,
    });
    const history: ConfigHackGuess[] = [];
    for (const attempt of initial.attempts) {
        const guess = solver.encode(attempt.values);
        if (guess >= 0) history.push({ guess, mismatched: attempt.mismatched });
    }
    if (history.some((entry) => entry.mismatched === 0)) {
        const closedAt = Date.now();
        while (configHackApp() && Date.now() - closedAt < 10_000 && !session.abort) await sleep(100);
        return { kind: 'config-hack', solved: true };
    }
    let limit = initial.limit ?? (initial.attemptsLeft !== null ? history.length + initial.attemptsLeft : 6);
    let guessNumber = history.length;
    while (true) {
        if (session.abort) return { kind: 'config-hack', solved: false, message: 'aborted' };
        if (Date.now() >= deadline) return { kind: 'config-hack', solved: false, message: 'timed out' };
        const solveStarted = Date.now();
        const budget = Math.max(250, Math.min(4_000, deadline - Date.now() - 12_000));
        const solution = solver.solve(history, Math.max(limit, history.length), Date.now() + budget);
        const solveMs = Date.now() - solveStarted;
        if (solution.timedOut) {
            traceMinigame('Terminal Hack solver budget exhausted', {
                guess: guessNumber + 1,
                solveMs,
                budgetMs: budget,
                candidates: solution.candidates.length,
                history: history.length,
                limit,
            });
        }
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
            budgetExceeded: solution.timedOut === true,
        });
        const submitStarted = Date.now();
        const submitted = await submitGuess(fields, values);
        const submitMs = Date.now() - submitStarted;
        traceMinigame('Terminal Hack submit finished', {
            guess: guessNumber + 1,
            submitted,
            submitMs,
        });
        if (!submitted) {
            return {
                kind: 'config-hack',
                solved: false,
                message: `failed to submit guess ${guessNumber + 1} (${values.join(' ')}; solve ${solveMs}ms, submit ${submitMs}ms)`,
            };
        }
        const waitStarted = Date.now();
        const attempt = await waitForNewAttempt(beforeCount, session, deadline);
        const waitedMs = Date.now() - waitStarted;
        traceMinigame(attempt ? 'Terminal Hack response' : 'Terminal Hack response timeout', {
            guess: guessNumber + 1,
            waitedMs,
            attemptsBefore: beforeCount,
            attemptsParsed: readConfigHackState().attempts.length,
            ...(attempt
                ? { values: attempt.values.join(' '), mismatched: attempt.mismatched }
                : { submittedValues: values.join(' '), tail: configHackLogTail() }),
        });
        guessNumber++;
        if (!attempt) {
            return {
                kind: 'config-hack',
                solved: false,
                message: `no response for guess ${guessNumber} (attempts ${history.length}/${limit}; solve ${solveMs}ms, submit ${submitMs}ms, wait ${waitedMs}ms, before ${beforeCount}, parsed ${readConfigHackState().attempts.length}${solution.timedOut ? ', solver budget exceeded' : ''}; log: ${configHackLogTail()})`,
            };
        }
        if (attempt.mismatched === 0) {
            const closedAt = Date.now();
            while (configHackApp() && Date.now() - closedAt < 10_000 && !session.abort) await sleep(100);
            return { kind: 'config-hack', solved: true };
        }
        const guess = solver.encode(attempt.values);
        if (guess < 0) {
            return {
                kind: 'config-hack',
                solved: false,
                message: `unknown response values "${attempt.values.join(' ')}" (log: ${configHackLogTail()})`,
            };
        }
        history.push({ guess, mismatched: attempt.mismatched });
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
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (detectMinigameKind() === null) return true;
        await sleep(150);
    }
    return detectMinigameKind() === null;
}

export async function solveMinigame(
    timeoutMs = 180_000,
    allowed: ReadonlySet<MinigameKind> = new Set(['simple-decrypt', 'config-hack', 'ice-wall']),
    source: MinigameSessionSource = 'bridge',
): Promise<MinigameResult> {
    if (activeSession && shouldPreemptMinigameSession(source, activeSession.source)) {
        // The background auto-solver tick can keep re-attaching every second,
        // so a market task waiting for it to finish starves until its own
        // timeout. Cancel the auto session and let the task solve take over.
        activeSession.abort = true;
        const until = Date.now() + 5_000;
        while (activeSession && Date.now() < until) await sleep(50);
    }
    if (activeSession) {
        // Another market task may still own the minigame. Give it a bounded
        // chance to finish instead of failing instantly with a misleading
        // "another minigame run is already active" timeout.
        const waitUntil = Date.now() + Math.min(timeoutMs, 20_000);
        while (activeSession && Date.now() < waitUntil) await sleep(100);
    }
    if (activeSession) return { kind: 'none', solved: false, message: 'another minigame run is already active' };
    const session: MinigameSession = { abort: false, source };
    activeSession = session;
    try {
        const started = Date.now();
        let configHackStuckSince: number | null = null;
        while (Date.now() - started < timeoutMs) {
            if (session.abort) return { kind: 'none', solved: false, message: 'aborted' };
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
                return await solveIceWall(() => session.abort, started + Math.max(timeoutMs, 120_000));
            }
            await sleep(250);
        }
        return { kind: 'none', solved: false, message: 'no minigame detected' };
    } finally {
        if (activeSession === session) activeSession = null;
    }
}

export function cancelMinigame(): void {
    if (activeSession) activeSession.abort = true;
}
