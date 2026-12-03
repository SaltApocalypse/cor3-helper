import type { Result } from '../../kernel/result.js';
import type { GameError } from '../game/ports.js';

export interface MinigameOutcome {
    readonly kind: 'simple-decrypt' | 'config-hack' | 'ice-wall' | 'none';
    readonly solved: boolean;
    readonly message?: string;
}

export interface MinigameState {
    readonly kind: 'simple-decrypt' | 'config-hack' | 'ice-wall' | null;
    readonly open: boolean;
}

export interface MinigamePort {
    solve(timeoutMs?: number): Promise<Result<MinigameOutcome, GameError>>;
    cancel(): Promise<Result<void, GameError>>;
    /** Optional so older test doubles keep working. */
    state?(): Promise<Result<MinigameState, GameError>>;
    /** Resolves true once the game closes the minigame window. */
    waitForClose?(timeoutMs?: number): Promise<Result<boolean, GameError>>;
}
