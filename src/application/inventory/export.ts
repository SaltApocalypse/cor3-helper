import type { InventoryStash } from '../../domains/inventory/model.js';

interface OwnedItemDefinition {
    readonly itemConfigId: string | null;
    readonly name: string | null;
    readonly tier: string | null;
    readonly imageUrl: string | null;
    readonly sellPrice: number | null;
    readonly baseValue: number | null;
    readonly description: string | null;
}

export function buildOwnedItemDefinitions(stash: InventoryStash): readonly OwnedItemDefinition[] {
    const definitions = new Map<string, OwnedItemDefinition>();
    for (const item of [...stash.items, ...(stash.sortingTable?.items ?? [])]) {
        const itemConfigId = item.itemConfigId?.trim() || null;
        const name = item.name?.trim() || item.shortName?.trim() || null;
        const tier = item.tier?.trim() || null;
        const key = itemConfigId === null
            ? JSON.stringify(['name', name ?? item.id, tier, item.canCraft === true])
            : JSON.stringify(['config', itemConfigId]);
        const previous = definitions.get(key);
        definitions.set(key, {
            itemConfigId,
            name: previous?.name ?? name,
            tier: previous?.tier ?? tier,
            imageUrl: previous?.imageUrl ?? (item.imageUrl?.trim() || null),
            sellPrice: previous?.sellPrice ?? item.sellPrice ?? null,
            baseValue: previous?.baseValue ?? item.baseValue ?? null,
            description: previous?.description ?? (item.description?.trim() || null),
        });
    }
    return [...definitions.values()].sort((a, b) =>
        (a.name ?? '').localeCompare(b.name ?? '') || (a.itemConfigId ?? '').localeCompare(b.itemConfigId ?? ''),
    );
}
