/**
 * Pure Terminal Hack (config-hack) log parser and attempt-aware solver.
 *
 * The game writes the minigame log in more than one shape:
 * - older builds: `Input: a b c d` + `Result:` + `Mismatched 2`
 * - newer builds: `> a b c d` + `Mismatched 2`, sometimes echoed again as
 *   `Input: a b c d / Result: / Mismatched 2` on one line or several.
 *
 * The solver is deliberately attempts-aware: the game allows a small number
 * of attempts (normally 6), so "fewest guesses in the worst case" is not
 * enough. It picks the move that wins the most remaining targets within the
 * attempts left, matching the companion solver's approach.
 */

export interface ConfigHackAttempt {
    readonly values: readonly string[];
    readonly mismatched: number;
}

export interface ConfigHackLogState {
    readonly fields: readonly (readonly string[])[];
    readonly attempts: readonly ConfigHackAttempt[];
    readonly limit: number | null;
    readonly attemptsLeft: number | null;
}

interface PendingGuess {
    readonly values: readonly string[];
    readonly fromPrompt: boolean;
}

const INPUT_LINE = /^Input:\s*(.+?)\s*(?:\/\s*)?Result:\s*(?:\/\s*)?(?:(Mismatched)\s*:?\s*(\d+)|(Matched)\b)?/is;
const RESULT_LINE = /^Result:?$/i;
const PROMPT_LINE = /^>\s*(.+)$/;
const MISMATCH_LINE = /^Mismatched\s*:?\s*(\d+)/i;
const MATCHED_LINE = /^Matched\b/i;
const ATTEMPTS_LEFT_LINE = /^attempts left\s*==\s*(\d+)/i;
const FIELD_LINE = /→\s*(.+)/;
const ATTEMPTS_LINE = /^Attempts:\s*(\d+)(?:\s*\/\s*(\d+))?/i;

/**
 * Reads the visible log lines. Callers should pass only the innermost log
 * entries so a wrapper element does not count the same attempt twice.
 */
export function parseConfigHackLog(lines: readonly string[]): ConfigHackLogState {
    const fields: string[][] = [];
    const attempts: ConfigHackAttempt[] = [];
    let explicitLimit: number | null = null;
    let attemptsLeft: number | null = null;
    let sawPrompt = false;
    let sawRemainingLine = false;
    let pending: PendingGuess | null = null;
    let echo: string | null = null;

    const record = (values: readonly string[], mismatched: number, fromPrompt: boolean): void => {
        attempts.push({ values, mismatched });
        echo = fromPrompt ? values.join(' ') : null;
        pending = null;
    };

    for (const raw of lines) {
        const line = raw.trim();
        if (line.length === 0) continue;

        const input = line.match(INPUT_LINE);
        if (input) {
            const values = (input[1] ?? '').trim().split(/\s+/).filter(Boolean);
            const isEcho = echo !== null && echo === values.join(' ');
            echo = null;
            pending = null;
            if (isEcho) {
                // The prompt usually already recorded this attempt. If it did
                // not (some builds only echo the result on the Input line),
                // record it now instead of losing the only result.
                if ((input[2] || input[4]) && !attempts.some((attempt) => attempt.values.join(' ') === values.join(' '))) {
                    record(values, input[4] ? 0 : Number(input[3]), false);
                }
                continue;
            }
            if (input[2]) {
                record(values, Number(input[3]), false);
            } else if (input[4]) {
                record(values, 0, false);
            } else if (values.length > 0) {
                pending = { values, fromPrompt: false };
            }
            continue;
        }

        if (RESULT_LINE.test(line)) continue;

        const prompt = line.match(PROMPT_LINE);
        if (prompt?.[1]) {
            const values = prompt[1].trim().split(/\s+/).filter(Boolean);
            if (values.length > 0) {
                sawPrompt = true;
                pending = { values, fromPrompt: true };
                echo = null;
            }
            continue;
        }

        const mismatch = line.match(MISMATCH_LINE);
        if (mismatch?.[1]) {
            if (pending) record(pending.values, Number(mismatch[1]), pending.fromPrompt);
            continue;
        }

        if (MATCHED_LINE.test(line)) {
            if (pending) record(pending.values, 0, pending.fromPrompt);
            continue;
        }

        const left = line.match(ATTEMPTS_LEFT_LINE);
        if (left?.[1]) {
            attemptsLeft = Number(left[1]);
            sawRemainingLine = true;
            continue;
        }

        const field = line.match(FIELD_LINE);
        if (field?.[1]) {
            const values = field[1].split('/').map((value) => value.trim()).filter(Boolean);
            if (values.length > 1) fields.push(values);
            continue;
        }

        const total = line.match(ATTEMPTS_LINE);
        if (total?.[1]) {
            // The game prints the *remaining* attempts here. The optional second
            // number is the total cap (e.g. "Attempts: 2 / 6"). The total is
            // derived after all lines are parsed so a header that appears before
            // the attempt entries still accounts for their parsed count.
            attemptsLeft = Number(total[1]);
            if (total[2]) explicitLimit = Number(total[2]);
        }
    }

    const limit = explicitLimit ?? (attemptsLeft === null
        ? null
        // The newer prompt format prints remaining attempts. The older
        // Input/Result format prints the total without a prompt or an
        // "attempts left" line.
        : sawPrompt || sawRemainingLine
            ? attempts.length + attemptsLeft
            : attemptsLeft);
    return { fields, attempts, limit, attemptsLeft };
}

export interface ConfigHackGuess {
    readonly guess: number;
    readonly mismatched: number;
}

export interface ConfigHackMove {
    readonly guess: number;
    readonly wins: number;
}

export interface ConfigHackSolution {
    readonly candidates: readonly number[];
    readonly left: number;
    readonly move: ConfigHackMove | null;
    /** True when the search hit its time budget and returned a fallback move. */
    readonly timedOut?: boolean;
}

/**
 * Exhaustive solver over the field values. `comboValues[guess]` is the value
 * to put into each field; `guess` is the index used by the distance matrix.
 */
export class ConfigHackSolver {
    readonly combos: readonly (readonly string[])[];
    private readonly sizes: readonly number[];
    private readonly distance: Uint8Array;
    private readonly memo = new Map<string, number>();
    private readonly indexByKey = new Map<string, number>();
    private deadline = Number.POSITIVE_INFINITY;
    private timedOut = false;

    constructor(fields: readonly (readonly string[])[]) {
        this.sizes = fields.map((field) => field.length);
        let combos: string[][] = [[]];
        for (const field of fields) {
            const next: string[][] = [];
            for (const combo of combos) {
                for (const value of field) next.push([...combo, value]);
            }
            combos = next;
        }
        this.combos = combos;
        this.combos.forEach((values, index) => this.indexByKey.set(values.join('\u0000'), index));
        const size = this.combos.length;
        this.distance = new Uint8Array(size * size);
        for (let left = 0; left < size; left++) {
            for (let right = left; right < size; right++) {
                let value = 0;
                for (let field = 0; field < this.sizes.length; field++) {
                    if (this.combos[left]?.[field] !== this.combos[right]?.[field]) value++;
                }
                this.distance[left * size + right] = value;
                this.distance[right * size + left] = value;
            }
        }
    }

    get size(): number {
        return this.combos.length;
    }

    /** Returns the combo index for a visible guess, or -1 when a value is unknown. */
    encode(values: readonly string[]): number {
        return this.indexByKey.get(values.join('\u0000')) ?? -1;
    }

    solve(history: readonly ConfigHackGuess[], limit: number, deadline = Number.POSITIVE_INFINITY): ConfigHackSolution {
        this.deadline = deadline;
        this.timedOut = false;
        let candidates = Array.from({ length: this.size }, (_, index) => index);
        for (const entry of history) {
            if (entry.guess < 0) continue;
            candidates = candidates.filter((candidate) =>
                (this.distance[entry.guess * this.size + candidate] ?? 0) === entry.mismatched,
            );
        }
        const left = Math.max(0, limit - history.length);
        const move = this.bestMove(candidates, left);
        return { candidates, left, move, ...(this.timedOut ? { timedOut: true } : {}) };
    }

    /** Stop the exhaustive search once the per-move budget is exhausted. */
    private expired(): boolean {
        if (this.timedOut) return true;
        if (Date.now() >= this.deadline) {
            this.timedOut = true;
            return true;
        }
        return false;
    }

    private split(candidates: readonly number[], guess: number): number[][] {
        const groups: number[][] = Array.from({ length: this.sizes.length + 1 }, () => []);
        for (const candidate of candidates) {
            const distance = this.distance[guess * this.size + candidate] ?? 0;
            groups[distance]?.push(candidate);
        }
        return groups;
    }

    private score(candidates: readonly number[], guess: number, tries: number): number {
        if (this.expired()) return 0;
        const groups = this.split(candidates, guess);
        let wins = groups[0]?.length ?? 0;
        for (let distance = 1; distance <= this.sizes.length; distance++) {
            const group = groups[distance];
            if (group?.length) wins += this.solvable(group, tries - 1);
        }
        return wins;
    }

    private solvable(candidates: readonly number[], tries: number): number {
        if (tries <= 0 || candidates.length === 0) return 0;
        if (tries === 1 || candidates.length === 1) return 1;
        if (this.expired()) return 0;
        const key = `${tries}:${candidates.join(',')}`;
        const cached = this.memo.get(key);
        if (cached !== undefined) return cached;
        let best = 0;
        for (let guess = 0; guess < this.size && best < candidates.length; guess++) {
            if (this.expired()) return 0;
            best = Math.max(best, this.score(candidates, guess, tries));
        }
        if (this.timedOut) return 0;
        this.memo.set(key, best);
        return best;
    }

    private bestMove(candidates: readonly number[], triesLeft: number): ConfigHackMove | null {
        if (triesLeft <= 0 || candidates.length === 0) return null;
        if (triesLeft === 1 || candidates.length === 1) {
            return { guess: candidates[0] ?? 0, wins: 1 };
        }
        const fallback: ConfigHackMove = { guess: candidates[0] ?? 0, wins: 0 };
        if (this.expired()) return fallback;
        let tries = triesLeft;
        for (let candidate = 1; candidate < triesLeft; candidate++) {
            if (this.solvable(candidates, candidate) === candidates.length) {
                tries = candidate;
                break;
            }
            if (this.expired()) return fallback;
        }
        const possible = new Set(candidates);
        let best: ConfigHackMove = fallback;
        for (let guess = 0; guess < this.size; guess++) {
            if (this.expired()) break;
            const wins = this.score(candidates, guess, tries);
            if (wins > best.wins
                || (wins === best.wins && possible.has(guess) && !possible.has(best.guess))) {
                best = { guess, wins };
            }
        }
        return best;
    }
}
