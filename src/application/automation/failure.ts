/**
 * Single classifier for "this failure is a transport/timing problem, retry it".
 *
 * Every coordinator used to carry its own copy of these regexes, and the copies
 * drifted: Auto Drone treated `NO_COR3_TAB` as transient while the expedition
 * decision check logged the same condition as a warning forever. Keeping one
 * table means one place to teach about a new transport error.
 */

const TRANSIENT_CODES = /GAME_NO_SOCKET|GAME_TIMEOUT|BRIDGE_TIMEOUT|BRIDGE_TRANSPORT_ERROR|ENDPOINT_COMMAND_FAILED|GAME_SET_ENDPOINT_FAILED|NO_COR3_TAB|MAIL_TIMEOUT|MAIL_BUSY/i;

const TRANSIENT_MESSAGES = /no game websocket|no cor3\.gg tab|not ready|socket|timed? ?out|timeout|connection|network|route|unreachable|not[-\s]?reachable|bridge|temporary|try again|drone view|mail[_\s-]?(?:busy|timeout)/i;

/**
 * True when the failure is expected to clear on its own (socket not ready, tab
 * not open, timeout). Business and configuration errors must return false so the
 * automation reports them instead of retrying silently.
 */
export function isTransientGameFailure(code: string | null | undefined, message: string | null | undefined): boolean {
    const codeText = code ?? '';
    const messageText = message ?? '';
    if (TRANSIENT_CODES.test(codeText)) return true;
    return TRANSIENT_MESSAGES.test(`${codeText} ${messageText}`);
}
