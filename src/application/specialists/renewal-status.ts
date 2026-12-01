export interface StashRenewNotice {
    readonly at: number;
    readonly reason: string;
    readonly kind: 'failure' | 'grace-ended';
}

export interface StashRenewLast {
    readonly at: number;
    readonly status: 'scheduled' | 'renewed' | 'failed' | 'waiting' | 'expired';
    readonly message: string;
}

export interface StashRenewStatus {
    readonly enabled: boolean;
    readonly available: boolean;
    readonly notice: StashRenewNotice | null;
    readonly nextActionAt: number | null;
    readonly last: StashRenewLast | null;
}
