/**
 * CLI for the community registry.
 *
 * Examples:
 *   node scripts/community/registry.ts validate community/registry.json
 *   node scripts/community/registry.ts validate community/registry.json --base-file /tmp/base.json
 *   node scripts/community/registry.ts update community/registry.json --base-file /tmp/base.json
 *
 * `validate` is used on pull requests. When `--base-file` is supplied it also
 * rejects changes to `lastUpdated` for existing entries, so contributors cannot
 * edit the date by hand.
 *
 * `update` is used after a merge to `v2`. It sets `lastUpdated` to the current
 * UTC date for new or changed entries and leaves every other entry untouched.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    RegistryValidationError,
    applyLastUpdated,
    isValidDate,
    parseRegistryJson,
    serializeRegistry,
    todayUtc,
    validateRegistry,
} from './registry-lib.ts';
import type { Registry } from './registry-lib.ts';

interface CliOptions {
    readonly mode: 'validate' | 'update';
    readonly file: string;
    readonly baseFile: string | null;
    readonly today: string;
    readonly allowUpdatedDates: boolean;
}

function usage(): string {
    return `Usage:
  node scripts/community/registry.ts validate <registry.json> [--base-file <base.json>] [--today YYYY-MM-DD] [--allow-updated-dates]
  node scripts/community/registry.ts update   <registry.json> [--base-file <base.json>] [--today YYYY-MM-DD]

validate  Checks the registry structure. With --base-file, existing entries must
          keep their current lastUpdated value. --allow-updated-dates relaxes
          that check for entries whose other fields changed (post-merge mode).
update    Sets lastUpdated for new or changed entries to --today (UTC today by
          default) and leaves unchanged entries and other projects untouched.`;
}

function parseArgs(argv: readonly string[]): CliOptions | null {
    if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return null;

    const mode = argv[0];
    if (mode !== 'validate' && mode !== 'update') {
        throw new RegistryValidationError([
            `unknown mode "${mode}"; expected "validate" or "update"`,
        ]);
    }

    const file = argv[1];
    if (!file) {
        throw new RegistryValidationError(['missing registry file path']);
    }

    let baseFile: string | null = null;
    let today = todayUtc();
    let allowUpdatedDates = false;

    for (let index = 2; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--base-file') {
            const value = argv[index + 1];
            if (!value) throw new RegistryValidationError(['--base-file requires a path']);
            baseFile = value;
            index += 1;
        } else if (arg === '--today') {
            const value = argv[index + 1];
            if (!value) throw new RegistryValidationError(['--today requires YYYY-MM-DD']);
            if (!isValidDate(value)) {
                throw new RegistryValidationError([
                    `--today must be a real calendar date, got "${value}"`,
                ]);
            }
            today = value;
            index += 1;
        } else if (arg === '--allow-updated-dates') {
            if (mode !== 'validate') {
                throw new RegistryValidationError([
                    '--allow-updated-dates is only valid with validate',
                ]);
            }
            allowUpdatedDates = true;
        } else {
            throw new RegistryValidationError([`unknown argument "${arg}"`]);
        }
    }

    return { mode, file, baseFile, today, allowUpdatedDates };
}

function readJsonFile(path: string): unknown {
    const absolute = resolve(path);
    let text: string;
    try {
        text = readFileSync(absolute, 'utf8');
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new RegistryValidationError([`cannot read ${path}: ${message}`]);
    }
    return parseRegistryJson(text);
}

function loadBase(path: string | null): Registry | null {
    if (!path) return null;
    const raw = readJsonFile(path);
    const result = validateRegistry(raw);
    if (!result.registry) {
        throw new RegistryValidationError([`${path}:`, ...result.errors]);
    }
    return result.registry;
}

function fail(error: unknown): number {
    if (error instanceof RegistryValidationError) {
        for (const message of error.errors) console.error(message);
    } else {
        console.error(error instanceof Error ? error.message : String(error));
    }
    return 1;
}

function run(options: CliOptions): number {
    const raw = readJsonFile(options.file);
    const base = loadBase(options.baseFile);

    if (options.mode === 'validate') {
        const result = validateRegistry(raw, {
            base,
            allowUpdatedDates: options.allowUpdatedDates,
        });
        if (!result.registry) {
            throw new RegistryValidationError([`${options.file}:`, ...result.errors]);
        }
        console.log(`Valid registry: ${result.registry.projects.length} project(s).`);
        return 0;
    }

    const structural = validateRegistry(raw);
    if (!structural.registry) {
        throw new RegistryValidationError([`${options.file}:`, ...structural.errors]);
    }

    const update = applyLastUpdated(structural.registry, base, options.today);
    const finalCheck = validateRegistry(update.registry, {
        base,
        allowUpdatedDates: true,
    });
    if (!finalCheck.registry) {
        throw new RegistryValidationError([
            'internal error: the normalized registry did not pass validation',
            ...finalCheck.errors,
        ]);
    }

    if (!update.changed) {
        console.log(
            `No lastUpdated changes needed (${update.registry.projects.length} project(s)).`,
        );
        return 0;
    }

    writeFileSync(resolve(options.file), serializeRegistry(update.registry), 'utf8');
    console.log(`Updated lastUpdated for: ${update.changedIds.join(', ')}`);
    return 0;
}

function main(argv: readonly string[]): number {
    let options: CliOptions | null;
    try {
        options = parseArgs(argv);
    } catch (error) {
        return fail(error);
    }

    if (!options) {
        console.log(usage());
        return argv.length === 0 ? 1 : 0;
    }

    try {
        return run(options);
    } catch (error) {
        return fail(error);
    }
}

process.exitCode = main(process.argv.slice(2));
