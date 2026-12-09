import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function walk(directory: string): string[] {
    return readdirSync(directory).flatMap((name) => {
        const path = join(directory, name);
        return statSync(path).isDirectory()
            ? walk(path)
            : /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
}

let cachedSources: Array<{ path: string; source: string }> | null = null;

function uiSources(): Array<{ path: string; source: string }> {
    // The walk is called by several assertions; cache it so this suite does not
    // depend on filesystem speed (the repeated walk used to approach the 5 s
    // timeout as the UI grew).
    cachedSources ??= walk(join(process.cwd(), 'src/ui'))
        .filter((path) => !path.endsWith('update-check-architecture.test.ts'))
        // Normalize separators so the `endsWith('/file.ts')` lookups below work
        // on Windows too; otherwise every lookup returns undefined and the
        // assertions fail for the wrong reason.
        .map((path) => ({ path: path.replaceAll('\\', '/'), source: readFileSync(path, 'utf8') }));
    return cachedSources;
}

describe('update-check UI architecture', () => {
    it('A01/A02 keeps UpdateChecker and GitHub access out of the UI', () => {
        const offenders = uiSources().filter(({ source }) =>
            source.includes('new UpdateChecker')
            || source.includes('api.github.com/repos/SaltApocalypse')
            || source.includes('raw.githubusercontent.com/SaltApocalypse'));
        expect(offenders).toEqual([]);
    });

    it('A03/A04 does not compare versions or implement update-check state in the UI', () => {
        const offenders = uiSources().filter(({ source }) =>
            source.includes('compareVersions')
            || source.includes('updateCheckResultToView')
            || source.includes('updateCheckSuccessToView')
            || source.includes('UpdateCheckView'));
        expect(offenders).toEqual([]);
    });

    it('A05/A06 reads update state from the portal, not Chrome storage', () => {
        const offenders = uiSources().filter(({ source }) =>
            source.includes('chrome.storage')
            || source.includes('new UpdateCheckService')
            || source.includes('new UpdateCheckStore'));
        expect(offenders).toEqual([]);
        // One hook owns the portal calls; both shells must go through it.
        const hook = uiSources().find(({ path }) => path.endsWith('/useUpdateStatus.ts'));
        const settings = uiSources().find(({ path }) => path.endsWith('/useSettings.ts'));
        const welcome = uiSources().find(({ path }) => path.endsWith('/WelcomeApp.tsx'));
        expect(hook?.source).toContain('portal.updateStatus()');
        expect(hook?.source).toContain('portal.updateCheck()');
        expect(settings?.source).toContain('useUpdateStatus');
        expect(welcome?.source).toContain('useUpdateStatus');
    });
});
