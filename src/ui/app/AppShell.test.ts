import { describe, expect, it } from 'vitest';
import { buildNavigationPages, navArrowState } from './AppShell.js';

function pages(helperMode: boolean, developerMode: boolean): string[] {
    return buildNavigationPages('en', helperMode, developerMode).map(([page]) => page);
}

describe('AppShell navigation', () => {
    it('puts FAQ after Settings and Community before Developer', () => {
        expect(pages(false, true)).toEqual([
            'overview',
            'progress',
            'automation',
            'game',
            'settings',
            'faq',
            'community',
            'developer',
        ]);
    });

    it('hides Automation and Developer when they are disabled', () => {
        expect(pages(true, false)).toEqual([
            'overview',
            'progress',
            'game',
            'settings',
            'faq',
            'community',
        ]);
    });

    it('uses the selected language for the labels', () => {
        const entries = buildNavigationPages('zh', false, false);
        expect(entries.find(([page]) => page === 'faq')?.[1]).toBe('常见问题');
        expect(entries.find(([page]) => page === 'community')?.[1]).toBe('社区');
    });
});

describe('navArrowState', () => {
    it('shows the right arrow at the start of an overflowing nav', () => {
        expect(navArrowState(0, 300, 600)).toEqual({ left: false, right: true });
    });

    it('shows both arrows in the middle', () => {
        expect(navArrowState(150, 300, 600)).toEqual({ left: true, right: true });
    });

    it('shows the left arrow at the end', () => {
        expect(navArrowState(300, 300, 600)).toEqual({ left: true, right: false });
    });

    it('hides both arrows when the nav fits', () => {
        expect(navArrowState(0, 300, 300)).toEqual({ left: false, right: false });
    });
});
