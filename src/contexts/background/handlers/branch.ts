import { z } from 'zod';
import type { CoreRuntime } from '../composition/core.js';
import type { BranchRegistryService } from '../../../application/branch/registry-service.js';

export interface BranchHandlerDeps {
    readonly service: BranchRegistryService;
}

/** Read-only Branch Fork Directory bridge surface. */
export function registerBranchHandlers(server: CoreRuntime['server'], deps: BranchHandlerDeps): void {
    server.register('branch.registry', z.object({}).strict(), async () => {
        return deps.service.load();
    });
}
