/**
 * Pure Terminal Hack (config-hack) log parser and attempt-aware planner.
 *
 * The game writes the minigame log in more than one shape:
 * - older builds: `Input: a b c d` + `Result:` + `Mismatched 2`
 * - newer builds: `> a b c d` + `Mismatched 2`, sometimes echoed again as
 *   `Input: a b c d / Result: / Mismatched 2` on one line or several.
 *
 * The minigame itself is small and fully enumerable: four fields with three
 * options each, 81 combinations, at most six attempts. The only feedback is
 * the number of mismatched fields, so a guess partitions the remaining
 * candidates by Hamming distance.
 *
 * Because of that, an exhaustive minimax is unnecessary: picking the guess
 * that minimises the largest partition already solves all 81 answers within
 * five attempts (four is provably impossible). The greedy planner therefore
 * costs `size * candidates` distance lookups per move — well under a
 * millisecond — instead of an exponential search that had to be time-boxed.
 *
 * A bounded exact search is kept for the narrow case where the player has
 * already spent attempts by hand (`left <= 4`), where greedy coverage is
 * measurably worse than optimal play. It falls back to greedy when its node
 * budget is exhausted, so it can never stall the solver.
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
    /** Field lines dropped because the same line was rendered twice in a row. */
    readonly duplicateFields: number;
}

interface PendingGuess {
    readonly values: readonly string[];
    readonly fromPrompt: boolean;
}

/**
 * The game's fixed field model. It is only used as a fallback when the log
 * lines cannot be parsed, so a partially rendered window is still solvable.
 * The DOM log stays authoritative: if the game changes its options, parsing
 * wins and the mismatch is reported instead of silently submitting a stale
 * model.
 */
export const TERMINAL_HACK_MODEL: readonly (readonly string[])[] = [
    ['v1.0', 'v1.1', 'v2.0'],
    ['GET', 'PUT', 'POST'],
    ['LTE', 'Fiber', 'Sat'],
    ['AES', 'RSA', 'DES'],
];

/**
 * Hard ceiling on the Cartesian product of the parsed fields. The real game
 * needs 81; the limit only exists so a corrupt or changed log can never make
 * the solver allocate a quadratic distance matrix of unbounded size.
 */
export const MAX_CONFIG_HACK_COMBOS = 4096;

/** Field lines beyond this are ignored; the real game has four. */
const MAX_CONFIG_HACK_FIELDS = 12;

/**
 * Exact search only runs with few attempts left, where the state space is
 * tiny. The node budget is deliberately small: this runs on the game's main
 * thread, so a few milliseconds is the whole allowance before greedy takes
 * over.
 */
const EXACT_SEARCH_MAX_TRIES = 4;
const EXACT_SEARCH_MAX_NODES = 20_000;
const EXACT_SEARCH_MAX_CANDIDATES = 128;

const INPUT_LINE = /^Input:\s*(.+?)\s*(?:\/\s*)?Result:\s*(?:\/\s*)?(?:(Mismatched)\s*:?\s*(\d+)|(Matched)\b)?/is;
const RESULT_LINE = /^Result:?$/i;
const PROMPT_LINE = /^>\s*(.+)$/;
const MISMATCH_LINE = /^Mismatched\s*:?\s*(\d+)/i;
const MATCHED_LINE = /^Matched\b/i;
const ATTEMPTS_LEFT_LINE = /^attempts left\s*==\s*(\d+)/i;
const FIELD_LINE = /→\s*(.+)/;
const ATTEMPTS_LINE = /^Attempts:\s*(\d+)(?:\s*\/\s*(\d+))?/i;

/** Raised when the parsed field model cannot be solved safely. */
export class ConfigHackModelError extends Error {
    constructor(
        message: string,
        readonly combos: number,
    ) {
        super(message);
        this.name = 'ConfigHackModelError';
    }
}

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
    let duplicateFields = 0;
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
            if (values.length > 1 && fields.length < MAX_CONFIG_HACK_FIELDS) {
                const previous = fields[fields.length - 1];
                // A field line rendered twice in a row is a duplicate render,
                // not two identical fields. Dropping it keeps the model at the
                // real field count instead of inflating the combination space.
                if (previous && sameValues(previous, values)) {
                    duplicateFields++;
                } else {
                    fields.push(values);
                }
            }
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
    return { fields, attempts, limit, attemptsLeft, duplicateFields };
}

function sameValues(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((value, index) => value === right[index]);
}

export interface ConfigHackGuess {
    readonly guess: number;
    readonly mismatched: number;
}

export interface ConfigHackMove {
    readonly guess: number;
    /**
     * Lower bound on the candidates this move resolves in the worst branch:
     * every candidate except those in the largest feedback group.
     */
    readonly wins: number;
}

export interface ConfigHackSolution {
    readonly candidates: readonly number[];
    readonly left: number;
    readonly move: ConfigHackMove | null;
    /** Which planner produced `move`; null when there is nothing to play. */
    readonly planner: 'greedy' | 'exact' | null;
}

/**
 * Exhaustive planner over the field values. `combos[guess]` is the value to
 * put into each field; `guess` is the index used by the distance matrix.
 */
export class ConfigHackSolver {
    readonly combos: readonly (readonly string[])[];
    private readonly sizes: readonly number[];
    private readonly distance: Uint8Array;
    private readonly indexByKey: Map<string, number>;
    private readonly buckets: Uint16Array;
    private readonly memo = new Map<string, number>();
    private nodes = 0;
    private aborted = false;

    constructor(fields: readonly (readonly string[])[]) {
        const deduped = fields.map((field) => [...new Set(field)]);
        if (deduped.length === 0 || deduped.some((field) => field.length === 0)) {
            throw new ConfigHackModelError('Terminal Hack model has an empty field', 0);
        }
        let total = 1;
        for (const field of deduped) {
            total *= field.length;
            if (total > MAX_CONFIG_HACK_COMBOS) {
                throw new ConfigHackModelError(
                    `Terminal Hack model has ${total} combinations (limit ${MAX_CONFIG_HACK_COMBOS})`,
                    total,
                );
            }
        }
        this.sizes = deduped.map((field) => field.length);

        let combos: string[][] = [[]];
        for (const field of deduped) {
            const next: string[][] = [];
            for (const combo of combos) {
                for (const value of field) next.push([...combo, value]);
            }
            combos = next;
        }
        this.combos = combos;
        this.indexByKey = new Map(combos.map((values, index) => [values.join('\u0000'), index]));

        const size = combos.length;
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
        this.buckets = new Uint16Array(this.sizes.length + 1);
    }

    get size(): number {
        return this.combos.length;
    }

    /** Returns the combo index for a visible guess, or -1 when a value is unknown. */
    encode(values: readonly string[]): number {
        return this.indexByKey.get(values.join('\u0000')) ?? -1;
    }

    solve(history: readonly ConfigHackGuess[], limit: number): ConfigHackSolution {
        const fieldCount = this.sizes.length;
        let candidates = Array.from({ length: this.size }, (_, index) => index);
        for (const entry of history) {
            if (entry.guess < 0 || entry.guess >= this.size) continue;
            // An out-of-range mismatch means the log and the model disagree.
            // Filtering on it would silently empty the candidate set, so the
            // entry is ignored and the caller reports the inconsistency.
            if (entry.mismatched < 0 || entry.mismatched > fieldCount) continue;
            const row = entry.guess * this.size;
            candidates = candidates.filter((candidate) => (this.distance[row + candidate] ?? -1) === entry.mismatched);
        }
        const left = Math.max(0, limit - history.length);
        if (candidates.length === 0 || left <= 0) {
            return { candidates, left, move: null, planner: null };
        }
        if (candidates.length === 1 || left === 1) {
            return { candidates, left, move: { guess: candidates[0] ?? 0, wins: 1 }, planner: 'greedy' };
        }
        if (left <= EXACT_SEARCH_MAX_TRIES && candidates.length <= EXACT_SEARCH_MAX_CANDIDATES) {
            const exact = this.exactMove(candidates, left);
            if (exact) return { candidates, left, move: exact, planner: 'exact' };
        }
        return { candidates, left, move: this.greedyMove(candidates), planner: 'greedy' };
    }

    /**
     * Picks the guess whose worst feedback group is smallest. Ties prefer a
     * guess that is still a candidate, then the most even spread. All 81
     * guesses are considered on purpose: restricting guesses to the candidate
     * set makes three answers unsolvable within six attempts.
     */
    private greedyMove(candidates: readonly number[]): ConfigHackMove {
        const inCandidates = new Set(candidates);
        let bestGuess = candidates[0] ?? 0;
        let bestMax = Number.POSITIVE_INFINITY;
        let bestInside = false;
        let bestSumSq = Number.POSITIVE_INFINITY;

        for (let guess = 0; guess < this.size; guess++) {
            const row = guess * this.size;
            this.buckets.fill(0);
            for (const candidate of candidates) {
                const distance = this.distance[row + candidate] ?? 0;
                this.buckets[distance] = (this.buckets[distance] ?? 0) + 1;
            }
            let max = 0;
            let sumSq = 0;
            for (let distance = 0; distance < this.buckets.length; distance++) {
                const count = this.buckets[distance] ?? 0;
                if (count > max) max = count;
                sumSq += count * count;
            }
            const inside = inCandidates.has(guess);
            const better = max < bestMax
                || (max === bestMax && inside && !bestInside)
                || (max === bestMax && inside === bestInside && sumSq < bestSumSq);
            if (better) {
                bestGuess = guess;
                bestMax = max;
                bestInside = inside;
                bestSumSq = sumSq;
            }
        }
        return { guess: bestGuess, wins: candidates.length - bestMax };
    }

    /**
     * Bounded "most answers solvable within `triesLeft`" search. Only reached
     * when the player has spent attempts by hand, where greedy coverage is
     * worse than optimal play. Returns null when the node budget runs out so
     * the caller can fall back to greedy.
     */
    private exactMove(candidates: readonly number[], triesLeft: number): ConfigHackMove | null {
        this.memo.clear();
        this.nodes = 0;
        this.aborted = false;

        let tries = triesLeft;
        for (let candidate = 1; candidate < triesLeft; candidate++) {
            if (this.solvable(candidates, candidate) === candidates.length) {
                tries = candidate;
                break;
            }
            if (this.aborted) return null;
        }

        const possible = new Set(candidates);
        let best: ConfigHackMove = { guess: candidates[0] ?? 0, wins: 0 };
        for (let guess = 0; guess < this.size; guess++) {
            if (this.aborted) return null;
            const wins = this.score(candidates, guess, tries);
            if (this.aborted) return null;
            if (wins > best.wins
                || (wins === best.wins && possible.has(guess) && !possible.has(best.guess))) {
                best = { guess, wins };
            }
        }
        return best;
    }

    private split(candidates: readonly number[], guess: number): number[][] {
        const groups: number[][] = Array.from({ length: this.sizes.length + 1 }, () => []);
        const row = guess * this.size;
        for (const candidate of candidates) {
            const distance = this.distance[row + candidate] ?? 0;
            groups[distance]?.push(candidate);
        }
        return groups;
    }

    private score(candidates: readonly number[], guess: number, tries: number): number {
        if (this.aborted) return 0;
        if (++this.nodes > EXACT_SEARCH_MAX_NODES) {
            this.aborted = true;
            return 0;
        }
        const groups = this.split(candidates, guess);
        let wins = groups[0]?.length ?? 0;
        for (let distance = 1; distance <= this.sizes.length; distance++) {
            const group = groups[distance];
            if (group?.length) wins += this.solvable(group, tries - 1);
            if (this.aborted) return 0;
        }
        return wins;
    }

    private solvable(candidates: readonly number[], tries: number): number {
        if (tries <= 0 || candidates.length === 0) return 0;
        if (tries === 1 || candidates.length === 1) return 1;
        if (this.aborted) return 0;
        const key = `${tries}:${candidates.join(',')}`;
        const cached = this.memo.get(key);
        if (cached !== undefined) return cached;
        let best = 0;
        for (let guess = 0; guess < this.size && best < candidates.length; guess++) {
            if (this.aborted) return 0;
            best = Math.max(best, this.score(candidates, guess, tries));
        }
        if (this.aborted) return 0;
        this.memo.set(key, best);
        return best;
    }
}
