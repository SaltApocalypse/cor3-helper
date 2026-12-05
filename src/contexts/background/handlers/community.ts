import { z } from 'zod';
import type { CoreRuntime } from '../composition/core.js';
import type { CommunityRegistryService } from '../../../application/community/registry-service.js';

export interface CommunityHandlerDeps {
    readonly service: CommunityRegistryService;
}

/** Read-only Community Fork Directory bridge surface. */
export function registerCommunityHandlers(server: CoreRuntime['server'], deps: CommunityHandlerDeps): void {
    server.register('community.registry', z.object({}).strict(), async () => {
        return deps.service.load();
    });
}
