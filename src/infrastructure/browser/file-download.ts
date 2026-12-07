/**
 * Saves a generated text file through the browser's download machinery.
 *
 * Lives in infrastructure because `URL.createObjectURL` and the synthetic anchor
 * click are DOM, and because the object URL has to be revoked on a timer: a
 * revoke issued synchronously after `click()` can cancel the download in Chrome.
 */

const REVOKE_DELAY_MS = 30_000;

export function downloadTextFile(fileName: string, text: string, mime = 'application/json'): void {
    const blob = new Blob([text], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = fileName;
        anchor.rel = 'noopener';
        anchor.style.display = 'none';
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
    } finally {
        setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    }
}
