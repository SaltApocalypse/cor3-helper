import { describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '../../domains/inventory/model.js';
import { ok } from '../../kernel/result.js';
import { InventoryFilterSellService } from './batch.js';

const first: InventoryItem = { id: 'first', width: 1, height: 1, tier: 'COMMON', canSell: true, quantity: 2, sellPrice: 6 };
const second: InventoryItem = { ...first, id: 'second', quantity: 1, sellPrice: 4 };

function fixture() {
    let items = [first, second];
    const sellItem = vi.fn(async () => ok(undefined));
    const service = new InventoryFilterSellService({
        getStash: async () => ok({ items }),
        sortStash: async () => ok(undefined),
        moveItem: async () => ok(undefined),
        sellItem,
    });
    const tiers = ['COMMON'];
    return {
        sellItem,
        setItems: (next: InventoryItem[]) => { items = next; },
        async preview() {
            const preview = await service.previewFilter(tiers, 'none');
            if (!preview.ok) throw new Error(preview.error.message);
            return preview.value;
        },
        sell: (planKey: string) => service.sellByFilter(tiers, 'none', planKey),
    };
}

describe('warehouse batch-sale confirmation', () => {
    it.each([
        ['different stack with identical totals', { ...first, id: 'replaced' }],
        ['changed quantity', { ...first, quantity: 3 }],
        ['changed price', { ...first, sellPrice: 7 }],
    ] as const)('rejects a %s before selling any items', async (_name, changed) => {
        const { preview, sell, sellItem, setItems } = fixture();
        const reviewed = await preview();
        setItems([changed, second]);
        expect(await sell(reviewed.planKey)).toMatchObject({ ok: false, error: { code: 'SALE_PREVIEW_CHANGED' } });
        expect(sellItem).not.toHaveBeenCalled();
    });

    it('sells the reviewed stacks even if their display order changes', async () => {
        const { preview, sell, sellItem, setItems } = fixture();
        const reviewed = await preview();
        setItems([second, first]);
        expect(await sell(reviewed.planKey)).toMatchObject({ ok: true, value: { soldStacks: 2, soldQuantity: 3, sellValue: 16 } });
        expect(sellItem.mock.calls).toEqual([['second', 1], ['first', 2]]);
    });
});
