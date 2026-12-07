import { describe, expect, it } from 'vitest';
import { buildDiagnostics, diagnosticsFileName, type DiagnosticsInput } from './diagnostics.js';

function input(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
    return {
        generatedAt: Date.UTC(2026, 11, 8, 0, 30, 0),
        extensionVersion: '2.1.1-salta.363',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0.0.0',
        language: 'zh',
        folderName: 'ext',
        targetVersion: '2.1.2-salta',
        phase: 'failed',
        handshake: 'mismatch',
        lastError: {
            code: 'HANDSHAKE_MISMATCH',
            message: 'The installed files do not match the running version',
            detail: 'expected=a running=b',
        },
        journal: {
            schema: 1,
            fromVersion: '2.1.1-salta',
            toVersion: '2.1.2-salta',
            phase: 'committed',
            files: ['manifest.json', 'background.js'],
            deleteFiles: ['old.js'],
            startedAt: Date.UTC(2026, 11, 8, 0, 0, 0),
        },
        inspection: {
            sentinel: 'ok',
            permission: 'granted',
            writable: true,
            atomicMove: true,
            currentVersion: '2.1.1-salta',
            fileCount: 27,
        },
        rollback: { files: 26, bytes: 4_100_000 },
        lastCheck: {
            status: 'available',
            latestVersion: '2.1.2-salta',
            checkedAt: Date.UTC(2026, 11, 8, 0, 10, 0),
            errorCode: null,
        },
        ...overrides,
    };
}

describe('buildDiagnostics', () => {
    it('produces valid JSON with the reported facts', () => {
        const parsed = JSON.parse(buildDiagnostics(input())) as Record<string, unknown>;

        expect(parsed.schema).toBe(1);
        expect((parsed.extension as Record<string, unknown>).version).toBe('2.1.1-salta.363');
        expect((parsed.update as Record<string, unknown>).phase).toBe('failed');
        expect((parsed.update as Record<string, unknown>).handshake).toBe('mismatch');
        expect((parsed.installFolder as Record<string, unknown>).name).toBe('ext');
        expect((parsed.rollback as Record<string, unknown>).files).toBe(26);
    });

    it('timestamps are ISO strings so two reports can be compared by eye', () => {
        const parsed = JSON.parse(buildDiagnostics(input())) as Record<string, unknown>;
        expect(parsed.generatedAt).toBe('2026-12-08T00:30:00.000Z');
        expect((parsed.journal as Record<string, unknown>).startedAt).toBe('2026-12-08T00:00:00.000Z');
    });

    it('summarises the journal instead of copying the whole file list', () => {
        const parsed = JSON.parse(buildDiagnostics(input())) as Record<string, unknown>;
        const journal = parsed.journal as Record<string, unknown>;
        expect(journal.fileCount).toBe(2);
        expect(journal.deleteCount).toBe(1);
        expect(journal.files).toBeUndefined();
    });

    it('never includes an absolute path', () => {
        const text = buildDiagnostics(input({ folderName: 'ext' }));
        expect(text).not.toMatch(/[A-Za-z]:\\/);
        expect(text).not.toMatch(/\\\\/);
    });

    it('survives having nothing to report', () => {
        const parsed = JSON.parse(
            buildDiagnostics(
                input({
                    folderName: null,
                    targetVersion: null,
                    lastError: null,
                    journal: null,
                    inspection: null,
                    rollback: null,
                    lastCheck: null,
                }),
            ),
        ) as Record<string, unknown>;

        expect((parsed.update as Record<string, unknown>).lastError).toBeNull();
        expect(parsed.journal).toBeNull();
        expect((parsed.installFolder as Record<string, unknown>).name).toBeNull();
    });

    it('renders a null checkedAt without inventing a date', () => {
        const parsed = JSON.parse(
            buildDiagnostics(
                input({
                    lastCheck: { status: 'idle', latestVersion: null, checkedAt: null, errorCode: null },
                }),
            ),
        ) as Record<string, unknown>;
        expect((parsed.update as Record<string, unknown>).lastCheck).toEqual({
            status: 'idle',
            latestVersion: null,
            checkedAt: null,
            errorCode: null,
        });
    });
});

describe('diagnosticsFileName', () => {
    it('embeds the version and a sortable timestamp', () => {
        const name = diagnosticsFileName('2.1.1-salta.363', Date.UTC(2026, 11, 8, 0, 30, 0));
        expect(name).toBe('cor3-helper-diagnostics-2.1.1-salta.363-2026-12-08T00-30-00-000Z.json');
    });

    it('strips characters a filesystem would reject', () => {
        const name = diagnosticsFileName('2.1.1/salta:363', Date.UTC(2026, 11, 8, 0, 30, 0));
        expect(name).not.toMatch(/[:/\\]/);
        expect(name.startsWith('cor3-helper-diagnostics-2.1.1-salta-363-')).toBe(true);
    });
});
