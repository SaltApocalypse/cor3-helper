import { describe, expect, it } from 'vitest';
import { ChromeTabInventoryAdapter } from '../../../infrastructure/browser/chrome-tab-inventory-adapter.js';
import { registerInventoryHandlers } from './inventory.js';

describe('inventory.dump', () => {
    it('exports item definitions once across the warehouse and sorting table', async () => {
        const inventoryAdapter = new ChromeTabInventoryAdapter({
            findCor3Tab: async () => 1,
            send: async () => ({
                ok: true,
                value: {
                    stash: {
                        currentUsage: 5,
                        items: [
                            {
                                id: 'stack-1', itemConfigId: 'milk', name: 'Milk', tier: 'RARE',
                                quantity: 4, x: 2, y: 3, sellPrice: 0, baseValue: 10,
                                imageUrl: 'https://cdn.cor3.gg/milk.png?size=128&session_id=private#private',
                            },
                            { id: 'stack-2', itemConfigId: 'wire', name: 'Wire', baseValue: null },
                        ],
                        sortingTable: { items: [
                            { id: 'stack-3', itemConfigId: 'milk', description: 'Fresh', sellPrice: 9 },
                            { id: 'stack-4', name: 'Tape', tier: 'COMMON', quantity: 2 },
                            { id: 'stack-5', name: 'Tape', tier: 'COMMON', quantity: 4 },
                        ] },
                    },
                },
            }),
        });
        const handlers = new Map<string, () => Promise<unknown>>();
        const server = {
            register: (type: string, _schema: unknown, handler: () => Promise<unknown>) => handlers.set(type, handler),
        };
        registerInventoryHandlers(server as never, { game: { inventoryAdapter } } as never);

        const result = await handlers.get('inventory.dump')?.() as
            | { ok: true; value: { fileName: string; json: string } }
            | undefined;
        expect(result?.ok).toBe(true);
        expect(result?.value.fileName).toMatch(/^cor3-inventory-.*\.json$/);
        expect(JSON.parse(result?.value.json ?? '')).toEqual([
            {
                itemConfigId: 'milk', name: 'Milk', tier: 'RARE', sellPrice: 0, baseValue: 10,
                imageUrl: 'https://cdn.cor3.gg/milk.png?size=128', description: 'Fresh',
            },
            {
                itemConfigId: null, name: 'Tape', tier: 'COMMON', sellPrice: null, baseValue: null,
                imageUrl: null, description: null,
            },
            {
                itemConfigId: 'wire', name: 'Wire', tier: null, sellPrice: null, baseValue: null,
                imageUrl: null, description: null,
            },
        ]);
    });
});
