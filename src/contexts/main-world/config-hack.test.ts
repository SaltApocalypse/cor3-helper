import { describe, expect, it } from 'vitest';
import { ConfigHackSolver, parseConfigHackLog } from './config-hack.js';

const FIELDS = [
    ['v1.0', 'v1.1', 'v2.0'],
    ['GET', 'PUT', 'POST'],
    ['LTE', 'Fiber', 'Sat'],
    ['RSA', 'AES', 'DES'],
];

describe('parseConfigHackLog', () => {
    it('parses the older one-line Input/Result form', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            'Attempts: 6',
            'Input: v1.0 GET LTE RSA Result: Mismatched 2',
        ]);
        expect(state.fields).toEqual(FIELDS);
        expect(state.attempts).toEqual([{ values: ['v1.0', 'GET', 'LTE', 'RSA'], mismatched: 2 }]);
        expect(state.limit).toBe(6);
    });

    it('parses the newer prompt + Mismatched form', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            'Attempts: 2 / 6',
            '> v1.1 PUT Fiber AES',
            'Mismatched: 1',
        ]);
        expect(state.attempts).toEqual([{ values: ['v1.1', 'PUT', 'Fiber', 'AES'], mismatched: 1 }]);
        expect(state.limit).toBe(6);
    });

    it('does not double-count the echoed input after a prompt', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            '> v1.0 GET LTE RSA',
            'Mismatched 2',
            'Input: v1.0 GET LTE RSA / Result: / Mismatched 2',
        ]);
        expect(state.attempts).toHaveLength(1);
    });

    it('records an echo when the prompt has no separate result line', () => {
        const state = parseConfigHackLog([
            '> v1.0 GET LTE RSA',
            'Input: v1.0 GET LTE RSA / Result: / Mismatched 2',
        ]);
        expect(state.attempts).toEqual([{ values: ['v1.0', 'GET', 'LTE', 'RSA'], mismatched: 2 }]);
    });

    it('parses a one-line form with separators and a colon', () => {
        const state = parseConfigHackLog([
            'Input: v2.0 POST Sat DES / Result: / Mismatched: 3',
            'attempts left == 4',
        ]);
        expect(state.attempts).toEqual([{ values: ['v2.0', 'POST', 'Sat', 'DES'], mismatched: 3 }]);
        expect(state.attemptsLeft).toBe(4);
    });

    it('treats Attempts: N as remaining and derives the total from parsed attempts', () => {
        const state = parseConfigHackLog([
            '→ v1.0 / v1.1 / v2.0',
            '→ GET / PUT / POST',
            '→ LTE / Fiber / Sat',
            '→ RSA / AES / DES',
            '> v1.0 GET LTE RSA',
            'Mismatched 2',
            'Attempts: 4',
        ]);
        expect(state.attemptsLeft).toBe(4);
        expect(state.limit).toBe(5);
    });

    it('keeps the explicit total when the game prints remaining / total', () => {
        const state = parseConfigHackLog([
            'Attempts: 2 / 6',
        ]);
        expect(state.attemptsLeft).toBe(2);
        expect(state.limit).toBe(6);
    });

    it('records Matched as zero mismatches', () => {
        const state = parseConfigHackLog([
            '> v1.1 PUT Fiber RSA',
            'Matched',
        ]);
        expect(state.attempts).toEqual([{ values: ['v1.1', 'PUT', 'Fiber', 'RSA'], mismatched: 0 }]);
    });
});

describe('ConfigHackSolver', () => {
    const solver = new ConfigHackSolver(FIELDS);
    const distance = (left: readonly string[], right: readonly string[]): number =>
        left.reduce((count, value, index) => count + (value === right[index] ? 0 : 1), 0);

    it('encodes every field combination', () => {
        expect(solver.encode(['v2.0', 'POST', 'Sat', 'DES'])).toBeGreaterThanOrEqual(0);
        expect(solver.encode(['v9', 'POST', 'Sat', 'DES'])).toBe(-1);
        expect(solver.size).toBe(81);
    });

    it('solves every possible answer within the six-attempt limit', () => {
        for (const answer of solver.combos) {
            const history: { guess: number; mismatched: number }[] = [];
            let solved = false;
            for (let attempt = 0; attempt < 6; attempt++) {
                const solution = solver.solve(history, 6);
                if (!solution.move) break;
                const guess = solution.move.guess;
                const mismatched = distance(solver.combos[guess] ?? [], answer);
                if (mismatched === 0) {
                    solved = true;
                    break;
                }
                history.push({ guess, mismatched });
            }
            expect(solved, `answer ${answer.join(' ')}`).toBe(true);
        }
    });

    it('returns a fast fallback when the search budget is exhausted', () => {
        const largeFields = Array.from({ length: 5 }, () => ['a', 'b', 'c', 'd', 'e']);
        const largeSolver = new ConfigHackSolver(largeFields);
        const started = Date.now();
        const solution = largeSolver.solve([], 5, Date.now());
        expect(solution.timedOut).toBe(true);
        expect(solution.move).not.toBeNull();
        expect(Date.now() - started).toBeLessThan(1_000);
    });

    it('uses the game attempts-left value to cap the plan', () => {
        const solution = solver.solve([], 2);
        expect(solution.left).toBe(2);
        expect(solution.move).not.toBeNull();
    });
});
