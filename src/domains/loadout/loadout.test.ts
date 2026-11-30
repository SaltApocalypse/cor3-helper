import { describe, expect, it } from 'vitest';
import type {
    HardwareDefinition,
    InventorySnapshot,
    ItemCatalog,
    SoftwareDefinition,
} from './model.js';
import { calculateLoadout, abilityPower } from './calculator.js';
import { optimizeLoadout } from './optimizer.js';
import { MaxPowerPsuPolicy, MinPowerPsuPolicy } from './psu-policy.js';

const cpu: HardwareDefinition = { id: 'cpu1', name: 'CPU 1', slot: 'cpu', specs: { cpuFrequency: 10, cpuCores: 4, cpuConsuming: 10 } };
const gpu: HardwareDefinition = { id: 'gpu1', name: 'GPU 1', slot: 'gpu', specs: { gpuPower: 10, gpuMemory: 10, gpuConsuming: 20 } };
const ram: HardwareDefinition = { id: 'ram1', name: 'RAM 1', slot: 'ram', specs: { ramFrequency: 10, ramMemory: 10 } };
const psu100: HardwareDefinition = { id: 'psu100', name: 'PSU 100', slot: 'psu', specs: { psuPower: 100, psuProtection: 1 } };
const psu200: HardwareDefinition = { id: 'psu200', name: 'PSU 200', slot: 'psu', specs: { psuPower: 200, psuProtection: 1 } };
const software: SoftwareDefinition = {
    id: 'sw1',
    name: 'Hack',
    abilities: [{ type: 'HACK', minPower: 10, maxPower: 20, serverTypes: ['CEDRT'] }],
    consuming: {},
};
const catalog: ItemCatalog = {
    catalogVersion: '1',
    gameVersion: 'test',
    hardware: [cpu, gpu, ram, psu100, psu200],
    software: [software],
};

function inventory(ownedHardware: string[]): InventorySnapshot {
    return {
        ownedHardwareIds: new Set(ownedHardware),
        ownedSoftwareIds: new Set(['sw1']),
        equippedHardware: {},
        equippedSoftwareIds: [],
        capturedAt: 1,
    };
}

describe('Loadout calculator', () => {
    it('calculates bootability and ability power', () => {
        const analysis = calculateLoadout({ cpu, gpu, ram, psu: psu200 }, [software]);
        expect(analysis.canBoot).toBe(true);
        expect(abilityPower(analysis, 'sw1', 'HACK', 'CEDRT')).toBe(20);
    });
});

describe('Loadout optimizer', () => {
    it('selects a max-power PSU on equal power', () => {
        const result = optimizeLoadout({
            catalog,
            inventory: inventory(['cpu1', 'gpu1', 'ram1', 'psu100', 'psu200']),
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
        });
        expect(result.feasible).toBe(true);
        expect(result.plan?.hardware.psu.id).toBe('psu200');
        expect(result.plan?.policyId).toBe(new MaxPowerPsuPolicy().id);
    });

    it('keeps the current sufficient hardware under the best strategy', () => {
        const current: InventorySnapshot = {
            ...inventory(['cpu1', 'gpu1', 'ram1', 'psu100', 'psu200']),
            equippedHardware: { cpu: 'cpu1', gpu: 'gpu1', ram: 'ram1', psu: 'psu100' },
            equippedSoftwareIds: ['sw1'],
        };
        const result = optimizeLoadout({
            catalog,
            inventory: current,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
            strategy: 'best',
        });
        expect(result.feasible).toBe(true);
        expect(result.plan?.hardware.psu.id).toBe('psu100');
        expect(result.plan?.switchCost).toBe(0);
    });

    it('prefers higher PSU protection on equal power', () => {
        const protectedPsu: HardwareDefinition = { id: 'psu-protected', name: 'PSU Protected', slot: 'psu', specs: { psuPower: 100, psuProtection: 5 } };
        const result = optimizeLoadout({
            catalog: {
                ...catalog,
                hardware: [cpu, gpu, ram, psu100, protectedPsu],
            },
            inventory: {
                ...inventory(['cpu1', 'gpu1', 'ram1', 'psu100', 'psu-protected']),
                equippedHardware: {},
            },
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
            strategy: 'best',
        });
        expect(result.feasible).toBe(true);
        expect(result.plan?.hardware.psu.id).toBe('psu-protected');
    });

    it('selects the weakest feasible plan with the weakest strategy', () => {
        const weakCpu: HardwareDefinition = { id: 'cpu-weak', name: 'CPU Weak', slot: 'cpu', specs: { cpuFrequency: 10, cpuCores: 2, cpuConsuming: 10 } };
        const strongCpu: HardwareDefinition = { id: 'cpu-strong', name: 'CPU Strong', slot: 'cpu', specs: { cpuFrequency: 20, cpuCores: 8, cpuConsuming: 10 } };
        const weakGpu: HardwareDefinition = { id: 'gpu-weak', name: 'GPU Weak', slot: 'gpu', specs: { gpuPower: 10, gpuMemory: 10, gpuConsuming: 20 } };
        const strongGpu: HardwareDefinition = { id: 'gpu-strong', name: 'GPU Strong', slot: 'gpu', specs: { gpuPower: 20, gpuMemory: 20, gpuConsuming: 20 } };
        const consuming: SoftwareDefinition = {
            id: 'sw-consuming',
            name: 'Hack consuming',
            abilities: [{ type: 'HACK', minPower: 10, maxPower: 20, serverTypes: ['CEDRT'] }],
            consuming: { cpu_frequency: [0, 5, 15], gpu_power: [0, 5, 15] },
        };
        const testCatalog: ItemCatalog = {
            catalogVersion: '1',
            gameVersion: 'test',
            hardware: [weakCpu, strongCpu, weakGpu, strongGpu, ram, psu100],
            software: [consuming],
        };
        const testInventory: InventorySnapshot = {
            ownedHardwareIds: new Set([weakCpu.id, strongCpu.id, weakGpu.id, strongGpu.id, ram.id, psu100.id]),
            ownedSoftwareIds: new Set([consuming.id]),
            equippedHardware: {},
            equippedSoftwareIds: [],
            capturedAt: 1,
        };
        const best = optimizeLoadout({
            catalog: testCatalog,
            inventory: testInventory,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
            strategy: 'best',
        });
        const weakest = optimizeLoadout({
            catalog: testCatalog,
            inventory: testInventory,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
            strategy: 'weakest',
        });
        expect(weakest.feasible).toBe(true);
        expect(best.feasible).toBe(true);
        expect(best.plan?.power).toBeGreaterThan(weakest.plan?.power ?? 0);
        expect(weakest.plan?.power).toBeGreaterThanOrEqual(10);
    });

    it('picks the globally lowest feasible power across software choices', () => {
        const low: SoftwareDefinition = {
            id: 'sw-low',
            name: 'Hack low',
            abilities: [{ type: 'HACK', minPower: 10, maxPower: 20, serverTypes: ['CEDRT'] }],
            consuming: {},
        };
        const high: SoftwareDefinition = {
            id: 'sw-high',
            name: 'Hack high',
            abilities: [{ type: 'HACK', minPower: 20, maxPower: 40, serverTypes: ['CEDRT'] }],
            consuming: {},
        };
        const multiCatalog: ItemCatalog = { ...catalog, software: [high, low] };
        const multiInventory: InventorySnapshot = {
            ...inventory(['cpu1', 'gpu1', 'ram1', 'psu100', 'psu200']),
            ownedSoftwareIds: new Set([low.id, high.id]),
        };
        const weakest = optimizeLoadout({
            catalog: multiCatalog,
            inventory: multiInventory,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 15,
            strategy: 'weakest',
        });
        expect(weakest.feasible).toBe(true);
        expect(weakest.plan?.software.id).toBe('sw-low');
        expect(weakest.plan?.power).toBe(20);
    });

    it('selects the smallest PSU for the weakest strategy', () => {
        const best = optimizeLoadout({
            catalog,
            inventory: inventory(['cpu1', 'gpu1', 'ram1', 'psu100', 'psu200']),
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
            strategy: 'best',
        });
        const weakest = optimizeLoadout({
            catalog,
            inventory: inventory(['cpu1', 'gpu1', 'ram1', 'psu100', 'psu200']),
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
            strategy: 'weakest',
        });
        expect(best.plan?.hardware.psu.id).toBe('psu200');
        expect(best.plan?.policyId).toBe(new MaxPowerPsuPolicy().id);
        expect(weakest.plan?.hardware.psu.id).toBe('psu100');
        expect(weakest.plan?.policyId).toBe(new MinPowerPsuPolicy().id);
    });

    it('does not keep a larger current PSU in weakest mode', () => {
        const current = inventory(['cpu1', 'gpu1', 'ram1', 'psu100', 'psu200']);
        const result = optimizeLoadout({
            catalog,
            inventory: {
                ...current,
                equippedHardware: { cpu: 'cpu1', gpu: 'gpu1', ram: 'ram1', psu: 'psu200' },
            },
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 10,
            strategy: 'weakest',
        });
        expect(result.plan?.hardware.psu.id).toBe('psu100');
    });

    it('returns NO_HARDWARE for a non-max account', () => {
        const result = optimizeLoadout({
            catalog,
            inventory: inventory(['gpu1', 'ram1', 'psu200']),
            ability: 'HACK',
            target: 'CEDRT',
        });
        expect(result.feasible).toBe(false);
        expect(result.reason).toBe('NO_HARDWARE');
    });

    it('marks an insufficient plan as infeasible', () => {
        const result = optimizeLoadout({
            catalog,
            inventory: inventory(['cpu1', 'gpu1', 'ram1', 'psu200']),
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 100,
        });
        expect(result.feasible).toBe(false);
        expect(result.plan?.feasible).toBe(false);
    });

    it('reports the true maximum power when nothing satisfies the requirement', () => {
        const weakCpu: HardwareDefinition = { id: 'cpu-weak', name: 'CPU Weak', slot: 'cpu', specs: { cpuFrequency: 10, cpuCores: 4, cpuConsuming: 10 } };
        const strongCpu: HardwareDefinition = { id: 'cpu-strong', name: 'CPU Strong', slot: 'cpu', specs: { cpuFrequency: 30, cpuCores: 4, cpuConsuming: 10 } };
        const scaling: SoftwareDefinition = {
            id: 'sw-scale',
            name: 'Scaling hack',
            abilities: [{ type: 'HACK', minPower: 10, maxPower: 20, serverTypes: ['CEDRT'] }],
            consuming: { cpu_frequency: [0, 5, 25] },
        };
        const scalingCatalog: ItemCatalog = {
            catalogVersion: '1',
            gameVersion: 'test',
            hardware: [weakCpu, strongCpu, gpu, ram, psu200],
            software: [scaling],
        };
        const result = optimizeLoadout({
            catalog: scalingCatalog,
            inventory: {
                ownedHardwareIds: new Set(['cpu-weak', 'cpu-strong', 'gpu1', 'ram1', 'psu200']),
                ownedSoftwareIds: new Set(['sw-scale']),
                equippedHardware: { cpu: 'cpu-weak', gpu: 'gpu1', ram: 'ram1', psu: 'psu200' },
                equippedSoftwareIds: ['sw-scale'],
                capturedAt: 1,
            },
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 21,
            strategy: 'best',
        });
        expect(result.feasible).toBe(false);
        expect(result.plan?.hardware.cpu.id).toBe('cpu-strong');
        expect(result.plan?.power).toBe(20);
        expect(result.bestAvailablePower).toBe(20);
        expect(result.shortfall).toBe(1);
    });

    it('keeps the unrounded power for diagnostics', () => {
        const weakCpu: HardwareDefinition = { id: 'cpu-weak', name: 'CPU Weak', slot: 'cpu', specs: { cpuFrequency: 10, cpuCores: 4, cpuConsuming: 10 } };
        const scaling: SoftwareDefinition = {
            id: 'sw-scale',
            name: 'Scaling hack',
            abilities: [{ type: 'HACK', minPower: 10, maxPower: 20, serverTypes: ['CEDRT'] }],
            consuming: { cpu_frequency: [0, 5, 25] },
        };
        const result = optimizeLoadout({
            catalog: {
                catalogVersion: '1',
                gameVersion: 'test',
                hardware: [weakCpu, gpu, ram, psu200],
                software: [scaling],
            },
            inventory: {
                ownedHardwareIds: new Set(['cpu-weak', 'gpu1', 'ram1', 'psu200']),
                ownedSoftwareIds: new Set(['sw-scale']),
                equippedHardware: {},
                equippedSoftwareIds: [],
                capturedAt: 1,
            },
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 0,
        });
        expect(result.plan?.power).toBe(12);
        expect(result.plan?.rawPower).toBeCloseTo(12.5, 5);
        expect(result.plan?.ratio).toBeCloseTo(0.25, 5);
        expect(result.plan?.bottleneck).toBe('cpu_frequency');
    });

    it('maximizes power even when the current hardware satisfies a low requirement', () => {
        const weakCpu: HardwareDefinition = { id: 'cpu-weak', name: 'CPU Weak', slot: 'cpu', specs: { cpuFrequency: 10, cpuCores: 4, cpuConsuming: 10 } };
        const strongCpu: HardwareDefinition = { id: 'cpu-strong', name: 'CPU Strong', slot: 'cpu', specs: { cpuFrequency: 30, cpuCores: 4, cpuConsuming: 10 } };
        const scaling: SoftwareDefinition = {
            id: 'sw-scale',
            name: 'Scaling hack',
            abilities: [{ type: 'HACK', minPower: 10, maxPower: 20, serverTypes: ['CEDRT'] }],
            consuming: { cpu_frequency: [0, 5, 25] },
        };
        const scalingCatalog: ItemCatalog = {
            catalogVersion: '1',
            gameVersion: 'test',
            hardware: [weakCpu, strongCpu, gpu, ram, psu200],
            software: [scaling],
        };
        const inventory: InventorySnapshot = {
            ownedHardwareIds: new Set(['cpu-weak', 'cpu-strong', 'gpu1', 'ram1', 'psu200']),
            ownedSoftwareIds: new Set(['sw-scale']),
            equippedHardware: { cpu: 'cpu-weak', gpu: 'gpu1', ram: 'ram1', psu: 'psu200' },
            equippedSoftwareIds: ['sw-scale'],
            capturedAt: 1,
        };
        const kept = optimizeLoadout({
            catalog: scalingCatalog,
            inventory,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 1,
            strategy: 'best',
        });
        expect(kept.plan?.hardware.cpu.id).toBe('cpu-weak');
        expect(kept.plan?.power).toBe(12);

        const maximized = optimizeLoadout({
            catalog: scalingCatalog,
            inventory,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 1,
            strategy: 'best',
            requirement: 'unknown',
        });
        expect(maximized.plan?.hardware.cpu.id).toBe('cpu-strong');
        expect(maximized.plan?.power).toBe(20);
    });

    it('maximizes power under a known requirement when maximize is enabled', () => {
        const weakCpu: HardwareDefinition = { id: 'cpu-weak', name: 'CPU Weak', slot: 'cpu', specs: { cpuFrequency: 10, cpuCores: 4, cpuConsuming: 10 } };
        const strongCpu: HardwareDefinition = { id: 'cpu-strong', name: 'CPU Strong', slot: 'cpu', specs: { cpuFrequency: 30, cpuCores: 4, cpuConsuming: 10 } };
        const scaling: SoftwareDefinition = {
            id: 'sw-scale',
            name: 'Scaling hack',
            abilities: [{ type: 'HACK', minPower: 10, maxPower: 20, serverTypes: ['CEDRT'] }],
            consuming: { cpu_frequency: [0, 5, 25] },
        };
        const scalingCatalog: ItemCatalog = {
            catalogVersion: '1',
            gameVersion: 'test',
            hardware: [weakCpu, strongCpu, gpu, ram, psu200],
            software: [scaling],
        };
        const scalingInventory: InventorySnapshot = {
            ownedHardwareIds: new Set(['cpu-weak', 'cpu-strong', 'gpu1', 'ram1', 'psu200']),
            ownedSoftwareIds: new Set(['sw-scale']),
            equippedHardware: { cpu: 'cpu-weak', gpu: 'gpu1', ram: 'ram1', psu: 'psu200' },
            equippedSoftwareIds: ['sw-scale'],
            capturedAt: 1,
        };
        const maximized = optimizeLoadout({
            catalog: scalingCatalog,
            inventory: scalingInventory,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 1,
            strategy: 'best',
            maximize: true,
        });
        expect(maximized.feasible).toBe(true);
        expect(maximized.plan?.hardware.cpu.id).toBe('cpu-strong');
        expect(maximized.plan?.power).toBe(20);

        const unreachable = optimizeLoadout({
            catalog: scalingCatalog,
            inventory: scalingInventory,
            ability: 'HACK',
            target: 'CEDRT',
            requiredPower: 30,
            strategy: 'best',
            maximize: true,
        });
        expect(unreachable.feasible).toBe(false);
        expect(unreachable.bestAvailablePower).toBe(20);
        expect(unreachable.shortfall).toBe(10);
        expect(unreachable.plan?.hardware.cpu.id).toBe('cpu-strong');
    });
});

describe('Loadout real-log fixture', () => {
    const iPartner: HardwareDefinition = { id: 'cpu-i-partner', name: 'I-Partner C16-10', slot: 'cpu', specs: { cpuFrequency: 16.4, cpuCores: 4, cpuConsuming: 1.4 } };
    const uno: HardwareDefinition = { id: 'cpu-uno', name: 'UNO 6.651', slot: 'cpu', specs: { cpuFrequency: 12.7, cpuCores: 6, cpuConsuming: 0.8 } };
    const forceRecon: HardwareDefinition = { id: 'gpu-force-recon', name: 'Force Recon 13D', slot: 'gpu', specs: { gpuPower: 1.03, gpuMemory: 1.5, gpuConsuming: 1.6 } };
    const forceIndustry: HardwareDefinition = { id: 'gpu-force-industry', name: 'Force Industry 22C', slot: 'gpu', specs: { gpuPower: 1.13, gpuMemory: 2.4, gpuConsuming: 2.15 } };
    const xVault: HardwareDefinition = { id: 'ram-x-vault', name: 'X-Vault 6-54 Spec', slot: 'ram', specs: { ramFrequency: 1.29, ramMemory: 8 } };
    const feichang: HardwareDefinition = { id: 'psu-feichang', name: 'IP-Feichang K3S6', slot: 'psu', specs: { psuPower: 3, psuProtection: 45 } };
    const porter: SoftwareDefinition = {
        id: 'sw-porter',
        name: 'Porter-triX lr8',
        abilities: [{ type: 'HACK', minPower: 12, maxPower: 25, serverTypes: ['D4RK T4'] }],
        consuming: {
            cpu_frequency: [9.8, 13.42],
            cpu_cores: [2, 2, 8],
            gpu_power: [0.61, 0.82, 1.15],
            gpu_memory: [0.8, 1.25, 2.48],
            ram_frequency: [0.48, 1.4],
            ram_memory: [1.7, 2.5, 8.6],
        },
    };
    const abver: SoftwareDefinition = {
        id: 'sw-abver',
        name: 'A/Bver 410',
        abilities: [{ type: 'HACK', minPower: 12, maxPower: 26, serverTypes: ['SOYUZ public'] }],
        consuming: {
            cpu_frequency: [12.1, 16],
            cpu_cores: [1, 1, 1],
            gpu_power: [0.4, 0.85, 1.19],
            gpu_memory: [0.35, 0.7, 1.35],
            ram_frequency: [0.79, 1.42],
            ram_memory: [0.8, 2, 4.8],
        },
    };
    const fixtureCatalog: ItemCatalog = {
        catalogVersion: '1',
        gameVersion: '1.log',
        hardware: [iPartner, uno, forceRecon, forceIndustry, xVault, feichang],
        software: [porter, abver],
    };
    const fixtureInventory: InventorySnapshot = {
        ownedHardwareIds: new Set([iPartner.id, uno.id, forceRecon.id, forceIndustry.id, xVault.id, feichang.id]),
        ownedSoftwareIds: new Set([porter.id, abver.id]),
        equippedHardware: { cpu: iPartner.id, gpu: forceRecon.id, ram: xVault.id, psu: feichang.id },
        equippedSoftwareIds: [porter.id],
        capturedAt: 1,
    };

    it('reproduces the 1.log Porter powers (14 current, 20 after maximize)', () => {
        const kept = optimizeLoadout({
            catalog: fixtureCatalog,
            inventory: fixtureInventory,
            ability: 'HACK',
            target: 'D4RK T4',
            requiredPower: 0,
            strategy: 'best',
        });
        expect(kept.plan?.power).toBe(14);
        expect(kept.plan?.hardware.cpu.id).toBe(iPartner.id);
        expect(kept.plan?.hardware.gpu.id).toBe(forceRecon.id);

        const maximized = optimizeLoadout({
            catalog: fixtureCatalog,
            inventory: fixtureInventory,
            ability: 'HACK',
            target: 'D4RK T4',
            requiredPower: 0,
            strategy: 'best',
            maximize: true,
        });
        expect(maximized.plan?.power).toBe(20);
        expect(maximized.plan?.hardware.cpu.id).toBe(uno.id);
        expect(maximized.plan?.hardware.gpu.id).toBe(forceIndustry.id);
        expect(maximized.plan?.switchCost).toBe(2);
    });

    it('keeps a known threshold feasible while selecting the strongest plan', () => {
        const result = optimizeLoadout({
            catalog: fixtureCatalog,
            inventory: fixtureInventory,
            ability: 'HACK',
            target: 'D4RK T4',
            requiredPower: 15,
            strategy: 'best',
            maximize: true,
        });
        expect(result.feasible).toBe(true);
        expect(result.plan?.power).toBe(20);
        expect(result.plan?.hardware.cpu.id).toBe(uno.id);

        const unreachable = optimizeLoadout({
            catalog: fixtureCatalog,
            inventory: fixtureInventory,
            ability: 'HACK',
            target: 'D4RK T4',
            requiredPower: 24,
            strategy: 'best',
            maximize: true,
        });
        expect(unreachable.feasible).toBe(false);
        expect(unreachable.bestAvailablePower).toBe(20);
        expect(unreachable.shortfall).toBe(4);
    });

    it('reproduces the 1.log A/Bver powers', () => {
        const withIPartner = calculateLoadout({ cpu: iPartner, gpu: forceRecon, ram: xVault, psu: feichang }, [abver]);
        expect(abilityPower(withIPartner, abver.id, 'HACK', 'SOYUZ public')).toBe(19);
        const withUno = calculateLoadout({ cpu: uno, gpu: forceIndustry, ram: xVault, psu: feichang }, [abver]);
        expect(abilityPower(withUno, abver.id, 'HACK', 'SOYUZ public')).toBe(14);
    });
});

describe('Loadout target matching', () => {
    const decrypt: SoftwareDefinition = {
        id: 'decrypt1',
        name: 'Decrypt',
        abilities: [{ type: 'DECRYPT', minPower: 10, maxPower: 20, fileTypes: ['doc'] }],
        consuming: {},
    };
    const decryptCatalog: ItemCatalog = { ...catalog, software: [decrypt] };
    const decryptInventory: InventorySnapshot = {
        ...inventory(['cpu1', 'gpu1', 'ram1', 'psu200']),
        ownedSoftwareIds: new Set(['decrypt1']),
    };

    it('matches file types regardless of leading dot or case', () => {
        const result = optimizeLoadout({
            catalog: decryptCatalog,
            inventory: decryptInventory,
            ability: 'DECRYPT',
            target: '.DOC',
        });
        expect(result.plan?.software.id).toBe('decrypt1');
    });

    it('can fall back to any owned software with the requested ability', () => {
        const result = optimizeLoadout({
            catalog: decryptCatalog,
            inventory: decryptInventory,
            ability: 'DECRYPT',
            target: '.pdf',
            fallbackToAnyAbility: true,
        });
        expect(result.plan?.software.id).toBe('decrypt1');
    });
});
