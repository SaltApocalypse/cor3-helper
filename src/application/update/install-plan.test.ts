import { describe, expect, it } from 'vitest';
import type { BundleFileEntry } from '../../contracts/update-install.js';
import { buildInstallPlan, PlanError, splitBundlePath } from './install-plan.js';

const SHA = 'a'.repeat(64);

function entries(paths: readonly string[]): BundleFileEntry[] {
    return paths.map((path) => ({ path, sha256: SHA, size: 10 }));
}

describe('splitBundlePath', () => {
    it('accepts nested, dot and underscore-prefixed names', () => {
        expect(splitBundlePath('manifest.json')).toEqual(['manifest.json']);
        expect(splitBundlePath('icon/favicon16.png')).toEqual(['icon', 'favicon16.png']);
        expect(splitBundlePath('_precheck/a.txt')).toEqual(['_precheck', 'a.txt']);
    });

    it('rejects traversal, absolute and drive-qualified paths', () => {
        for (const path of ['../evil.txt', 'a/../../evil', '/etc/passwd', 'C:/Windows/system32', 'a\\b']) {
            expect(() => splitBundlePath(path), path).toThrow(PlanError);
        }
    });

    it('rejects windows-hostile segments', () => {
        expect(() => splitBundlePath('CON')).toThrow(/RESERVED_NAME|reserved/);
        expect(() => splitBundlePath('evil.')).toThrow(PlanError);
        expect(() => splitBundlePath(`${'a'.repeat(65)}.txt`)).toThrow(PlanError);
        expect(() => splitBundlePath('')).toThrow(PlanError);
    });

    it('rejects paths deeper than the limit', () => {
        expect(() => splitBundlePath('a/b/c/d/e/f/g/h/i')).toThrow(/depth/);
    });
});

describe('buildInstallPlan', () => {
    it('commits manifest.json last and keeps a stable order', () => {
        const plan = buildInstallPlan(entries(['manifest.json', 'icon/a.png', 'background.js']), []);
        expect(plan.commitOrder).toEqual(['background.js', 'icon/a.png', 'manifest.json']);
    });

    it('computes the stale file set from the existing tree', () => {
        const plan = buildInstallPlan(entries(['manifest.json', 'background.js']), [
            'manifest.json',
            'background.js',
            'old.js',
            'icon/legacy.png',
            '.cor3-install-root.json',
            'background.js.cor3new',
        ]);
        expect(plan.deletePaths).toEqual(['icon/legacy.png', 'old.js']);
    });

    it('refuses a file list without a manifest', () => {
        expect(() => buildInstallPlan(entries(['background.js']), [])).toThrow(/manifest/);
    });

    it('refuses duplicates including case-only differences', () => {
        expect(() => buildInstallPlan(entries(['manifest.json', 'a.js', 'A.js']), [])).toThrow(/duplicate/);
    });

    it('refuses to overwrite the install sentinel', () => {
        expect(() => buildInstallPlan(entries(['manifest.json', '.cor3-install-root.json']), [])).toThrow(PlanError);
    });
});
