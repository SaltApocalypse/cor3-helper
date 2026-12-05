import type { SettingsV1 } from '../../contracts/storage.js';

type DroneDecisionSettings = Pick<SettingsV1, 'droneDecisionAutoEnabled' | 'droneDecisionMode' | 'droneDecisionPolicy'>;

/**
 * The independent drone decision switch is a master gate. A policy of `off`
 * in simple mode still means the user keeps manual control.
 */
export function droneDecisionAutoActive(settings: DroneDecisionSettings): boolean {
    return settings.droneDecisionAutoEnabled
        && (settings.droneDecisionMode === 'score' || settings.droneDecisionPolicy !== 'off');
}
