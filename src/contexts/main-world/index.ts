import { z } from 'zod';
import { cancelMinigame, detectMinigameKind, minigameSnapshot, solveMinigame, waitForMinigameClose, type MinigameKind, type MinigameResult } from './minigame-solver.js';
import { cancelDailyHack, solveDailyHack } from './daily-solver.js';
import { err, ok } from '../../kernel/result.js';
import { BridgeServer } from '../../infrastructure/bridge/bridge-server.js';
import { WindowBridgeTransport } from '../../infrastructure/bridge/window-transport.js';
import { ConsoleLogger } from '../../infrastructure/logging/logger.js';
import { GameSocketHub } from '../../infrastructure/game-ws/game-socket-hub.js';

const logger = new ConsoleLogger({ now: () => Date.now() });
const hub = new GameSocketHub();
hub.install();

interface AutoSolverSettings {
    decrypt: boolean;
    iceWall: boolean;
    simpleDecrypt: boolean;
}

let autoSolverSettings: AutoSolverSettings = { decrypt: false, iceWall: false, simpleDecrypt: false };
let autoSolverTimer: number | null = null;

/**
 * A bare boolean used to latch forever when a tick parked on an await that
 * never resolved. Tracking the start time lets the next interval reset it.
 */
let autoSolverState: { running: boolean; startedAt: number } = { running: false, startedAt: 0 };
const AUTO_SOLVER_STALL_MS = 120_000;

/**
 * Business failures mean the solver no longer understands the minigame, so
 * retrying every second just burns attempts. Environment failures (timeouts,
 * aborts, closed windows) are not counted.
 */
const CONFIG_HACK_FAILURE_LIMIT = 3;
const CONFIG_HACK_COOLDOWN_MS = 10 * 60_000;
let configHackFailures = 0;
let configHackCooldownUntil = 0;

const CONFIG_HACK_BUSINESS_FAILURES = [
    'no combination fits',
    'unusable field model',
    'unknown response values',
    'failed to submit guess',
];

function isConfigHackBusinessFailure(message: string | undefined): boolean {
    if (!message) return false;
    return CONFIG_HACK_BUSINESS_FAILURES.some((prefix) => message.startsWith(prefix));
}

function autoSolverKinds(): Set<MinigameKind> {
    const allowed = new Set<MinigameKind>();
    if (autoSolverSettings.decrypt) allowed.add('config-hack');
    if (autoSolverSettings.iceWall) allowed.add('ice-wall');
    if (autoSolverSettings.simpleDecrypt) allowed.add('simple-decrypt');
    return allowed;
}

/** Configured kinds minus anything currently cooling down. */
function autoSolverAllowed(): Set<MinigameKind> {
    const allowed = autoSolverKinds();
    if (allowed.has('config-hack') && Date.now() < configHackCooldownUntil) allowed.delete('config-hack');
    return allowed;
}

function recordAutoSolverOutcome(result: MinigameResult): void {
    if (result.kind !== 'config-hack') return;
    if (result.solved) {
        configHackFailures = 0;
        return;
    }
    if (!isConfigHackBusinessFailure(result.message)) return;
    configHackFailures += 1;
    if (configHackFailures < CONFIG_HACK_FAILURE_LIMIT) return;
    configHackFailures = 0;
    configHackCooldownUntil = Date.now() + CONFIG_HACK_COOLDOWN_MS;
    logger.warn('minigame', 'Terminal Hack auto-solve paused after repeated failures', {
        reason: result.message ?? null,
        cooldownMs: CONFIG_HACK_COOLDOWN_MS,
    });
}

async function autoSolverTick(): Promise<void> {
    if (autoSolverState.running) {
        if (Date.now() - autoSolverState.startedAt < AUTO_SOLVER_STALL_MS) return;
        logger.warn('minigame', 'Auto solver tick stalled; resetting', {
            runningForMs: Date.now() - autoSolverState.startedAt,
        });
    }
    const allowed = autoSolverAllowed();
    if (allowed.size === 0) return;
    const kind = detectMinigameKind();
    if (kind === null || !allowed.has(kind)) return;
    autoSolverState = { running: true, startedAt: Date.now() };
    try {
        recordAutoSolverOutcome(await solveMinigame(15_000, allowed, 'auto'));
    } catch (error) {
        logger.warn('minigame', 'Auto solver tick failed', { message: error instanceof Error ? error.message : String(error) });
    } finally {
        autoSolverState = { running: false, startedAt: 0 };
    }
}

function setAutoSolverSettings(next: AutoSolverSettings): void {
    autoSolverSettings = next;
    // A settings change is an explicit user action; drop any cooldown so the
    // next tick tries again.
    configHackFailures = 0;
    configHackCooldownUntil = 0;
    if (autoSolverKinds().size === 0) {
        if (autoSolverTimer !== null) {
            window.clearInterval(autoSolverTimer);
            autoSolverTimer = null;
        }
        return;
    }
    if (autoSolverTimer === null) {
        autoSolverTimer = window.setInterval(() => { void autoSolverTick(); }, 1_000);
    }
    void autoSolverTick();
}

const server = new BridgeServer('main-world', logger);
server.register('game.authStatus', z.object({}).strict(), async () => ok(hub.authStatus()));
server.register('game.readiness', z.object({}).strict(), async () => ok(hub.readiness()));
server.register('game.wsLogs', z.object({}).strict(), async () => ok(hub.wsLogs()));
server.register('game.clearWsLogs', z.object({}).strict(), async () => {
    hub.clearWsLogs();
    return ok(undefined);
});
server.register('game.sendWsMessage', z.object({ message: z.string().min(1) }).strict(), async ({ message }) => {
    const result = hub.sendRawFrame(message);
    return result.ok ? ok(undefined) : { ok: false, error: result.error };
});
server.register('game.setAutoSolvers', z.object({
    decrypt: z.boolean(),
    iceWall: z.boolean(),
    simpleDecrypt: z.boolean(),
}).strict(), async (settings) => {
    setAutoSolverSettings(settings);
    return ok(undefined);
});
server.register('game.solveDailyHack', z.object({ timeoutMs: z.number().int().positive().optional() }).strict(), async ({ timeoutMs }) => {
    return ok(await solveDailyHack(timeoutMs));
});
server.register('game.cancelDailyHack', z.object({}).strict(), async () => {
    cancelDailyHack();
    return ok(undefined);
});
server.register('game.specialistAction', z.object({ kind: z.string().min(1), payload: z.record(z.string(), z.unknown()) }).strict(), async ({ kind, payload }) => {
    const result = await hub.specialistAction(kind, payload);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.expeditionAction', z.object({ kind: z.string().min(1), payload: z.record(z.string(), z.unknown()) }).strict(), async ({ kind, payload }) => {
    const result = await hub.expeditionAction(kind, payload);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.droneAction', z.object({ kind: z.string().min(1), payload: z.record(z.string(), z.unknown()) }).strict(), async ({ kind, payload }) => {
    if (kind === 'getEvent') {
        // Drone decisions are push-only (`drone-missions` / action `event`).
        // Do not send a synthetic get.event request: the game answers it with
        // an `unknown-action` error banner. The pending event is also mapped
        // from the `get.options` payload by DroneService.
        return ok(hub.latestDroneEvent());
    }
    if (kind === 'getCompleted') {
        const completed = hub.latestDroneCompleted();
        hub.clearDroneCompleted();
        return ok(completed);
    }
    const result = await hub.droneAction(kind, payload);
    if (kind === 'resolveEvent' && result.ok) hub.clearDroneEvent();
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.getDailyOps', z.object({}).strict(), async () => {
    const result = await hub.getDailyOps();
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.getDailyRewards', z.object({}).strict(), async () => {
    const result = await hub.getDailyRewards();
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.getMail', z.object({}).strict(), async () => {
    const result = await hub.getMail();
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.mailClaimAll', z.object({ messageId: z.string().min(1) }).strict(), async ({ messageId }) => {
    const result = await hub.claimMailAll(messageId);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.mailClaimItem', z.object({
    attachmentId: z.string().min(1),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    rotated: z.boolean(),
}).strict(), async ({ attachmentId, x, y, rotated }) => {
    const result = await hub.claimMailItem(attachmentId, x, y, rotated);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.getStash', z.object({}).strict(), async () => {
    const result = await hub.getStash();
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.sellStashItem', z.object({ itemId: z.string().min(1), quantity: z.number().int().positive() }).strict(), async ({ itemId, quantity }) => {
    const result = await hub.sellStashItem(itemId, quantity);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.moveStashItem', z.object({
    itemId: z.string().min(1),
    location: z.enum(['stash', 'sorting_table']),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    rotated: z.boolean(),
}).strict(), async (move) => {
    const result = await hub.moveStashItem(move);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.sortStash', z.object({}).strict(), async () => {
    const result = await hub.sortStash();
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.getMap', z.object({}).strict(), async () => {
    try {
        return ok(await hub.requestMap(10000));
    } catch (error) {
        return err({
            code: 'GAME_MAP_FAILED',
            message: error instanceof Error ? error.message : String(error),
        });
    }
});
server.register('game.connectIp', z.object({ ip: z.string().min(1) }).strict(), async ({ ip }) => {
    if (!hub.connectIp(ip)) return err({ code: 'GAME_NO_SOCKET', message: 'No game WebSocket is available' });
    return ok(undefined);
});
server.register('game.setEndpoint', z.object({ serverId: z.string().min(1) }).strict(), async ({ serverId }) => {
    const result = await hub.setEndpoint(serverId);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.getLoginStatus', z.object({ serverId: z.string().min(1) }).strict(), async ({ serverId }) => {
    const result = await hub.getLoginStatus(serverId);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.hackStart', z.object({ serverId: z.string().min(1) }).strict(), async ({ serverId }) => {
    const result = await hub.hackStart(serverId);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.loginWithAccess', z.object({ serverId: z.string().min(1), accessGrantId: z.string().min(1) }).strict(), async ({ serverId, accessGrantId }) => {
    const result = await hub.loginWithAccess(serverId, accessGrantId);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.takeJob', z.object({ marketId: z.string().min(1), jobId: z.string().min(1) }).strict(), async ({ marketId, jobId }) => {
    const result = await hub.takeJob(marketId, jobId);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.completeJob', z.object({ marketId: z.string().min(1), jobId: z.string().min(1) }).strict(), async ({ marketId, jobId }) => {
    const result = await hub.completeJob(marketId, jobId);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.dismissJob', z.object({ marketId: z.string().min(1), jobId: z.string().min(1) }).strict(), async ({ marketId, jobId }) => {
    const result = await hub.dismissJob(marketId, jobId);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.jobAction', z.object({
    kind: z.string().min(1),
    payload: z.record(z.string(), z.unknown()),
}).strict(), async ({ kind, payload }) => {
    const result = await hub.jobAction(kind, payload);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.valuableAction', z.object({
    kind: z.string().min(1),
    payload: z.record(z.string(), z.unknown()),
}).strict(), async ({ kind, payload }) => {
    const result = await hub.valuableAction(kind, payload);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.solveMinigame', z.object({
    timeoutMs: z.number().int().positive().optional(),
    requestId: z.string().min(1).optional(),
}).strict(), async ({ timeoutMs, requestId }) => {
    // Market-task automation may always call the solver. The user's auto-solver
    // switches only control the background tick that reacts to minigames opened
    // outside a market task.
    return ok(await solveMinigame(timeoutMs, undefined, 'bridge', requestId));
});
server.register('game.cancelMinigame', z.object({ requestId: z.string().min(1).optional() }).strict(), async ({ requestId }) => {
    cancelMinigame(requestId);
    return ok(undefined);
});
server.register('game.minigameState', z.object({}).strict(), async () => {
    return ok(minigameSnapshot());
});
server.register('game.waitMinigameClose', z.object({ timeoutMs: z.number().int().positive().max(180_000).optional() }).strict(), async ({ timeoutMs }) => {
    return ok(await waitForMinigameClose(timeoutMs ?? 30_000));
});
server.register('game.getLoadout', z.object({}).strict(), async () => {
    const result = await hub.getLoadout();
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.equipHardware', z.object({ moduleConfigId: z.string().min(1) }).strict(), async ({ moduleConfigId }) => {
    const result = await hub.equipHardware(moduleConfigId);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.equipSoftware', z.object({ moduleConfigId: z.string().min(1) }).strict(), async ({ moduleConfigId }) => {
    const result = await hub.equipSoftware(moduleConfigId);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.unequipSoftware', z.object({ moduleConfigId: z.string().min(1) }).strict(), async ({ moduleConfigId }) => {
    const result = await hub.unequipSoftware(moduleConfigId);
    return result.ok ? ok(undefined) : err(result.error);
});
server.register('game.getCachedMarket', z.object({ marketId: z.string().min(1) }).strict(), async ({ marketId }) => {
    return ok(hub.cachedMarket(marketId));
});
server.register('game.saiFiles', z.object({}).strict(), async () => {
    return ok(hub.saiFilesSnapshot());
});
server.register('game.requestMarketOptions', z.object({ marketId: z.string().min(1) }).strict(), async ({ marketId }) => {
    const result = await hub.requestMarketOptions(marketId);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.requestMarketLots', z.object({ marketId: z.string().min(1) }).strict(), async ({ marketId }) => {
    const result = await hub.requestMarketLots(marketId);
    return result.ok ? ok(result.value) : err(result.error);
});
server.register('game.requestMarketJobs', z.object({
    marketId: z.string().min(1),
    timeoutMs: z.number().int().positive().optional(),
}).strict(), async ({ marketId, timeoutMs }) => {
    const result = await hub.requestMarketJobs(marketId, timeoutMs);
    return result.ok ? ok(result.value) : err(result.error);
});

const transport = new WindowBridgeTransport('main-world');
transport.start((request) => server.handle(request));

console.info('[cor3-helper 2.0] main-world game socket hub ready');
