import { describe, expect, it } from 'vitest';
import { FAQ_ENTRIES, filterFaqEntries } from './faq-content.js';

describe('FAQ content', () => {
    it('contains the questions from docs/faq.md in both languages', () => {
        expect(FAQ_ENTRIES.map((entry) => entry.id)).toEqual([
            'helper-mode',
            'needs-refresh',
            'feedback',
            'firefox-fork',
            'automation-stuck',
        ]);
        for (const entry of FAQ_ENTRIES) {
            expect(entry.question.en.length).toBeGreaterThan(0);
            expect(entry.question.zh.length).toBeGreaterThan(0);
            expect(entry.answer.en.length).toBeGreaterThan(0);
            expect(entry.answer.zh.length).toBeGreaterThan(0);
        }
    });

    it('searches questions and answers in either language', () => {
        expect(filterFaqEntries('辅助模式').map((entry) => entry.id)).toEqual(['helper-mode']);
        expect(filterFaqEntries('network').map((entry) => entry.id)).toEqual(['automation-stuck']);
        expect(filterFaqEntries('刷新').map((entry) => entry.id)).toContain('needs-refresh');
        expect(filterFaqEntries('definitely-not-in-the-faq')).toEqual([]);
    });
});
