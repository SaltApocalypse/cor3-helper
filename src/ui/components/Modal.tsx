import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { useT } from '../i18n-context.js';

export interface ModalProps {
    readonly open: boolean;
    readonly title: string;
    readonly onClose: () => void;
    readonly closeDisabled?: boolean;
    readonly children: ComponentChildren;
}

export function Modal({ open, title, onClose, closeDisabled = false, children }: ModalProps) {
    const tr = useT();
    const dialogRef = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        if (!open) return;
        const dialog = dialogRef.current;
        if (!dialog) return;
        const trigger = document.activeElement;
        dialog.showModal();
        return () => {
            dialog.close();
            if (document.activeElement === document.body && trigger instanceof HTMLElement && trigger.isConnected) {
                trigger.focus();
            }
        };
    }, [open]);

    if (!open) return null;
    return (
        <dialog
            ref={dialogRef}
            class="v2-modal"
            aria-label={title}
            onCancel={(event) => {
                event.preventDefault();
                if (!closeDisabled) onClose();
            }}
            onClick={(event) => {
                event.stopPropagation();
                if (closeDisabled || event.target !== event.currentTarget) return;
                const rect = event.currentTarget.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) {
                    event.preventDefault();
                    onClose();
                }
            }}
        >
            <header class="v2-modal-header">
                <h2>{title}</h2>
                <button type="button" class="v2-modal-close" aria-label={tr('Close')} disabled={closeDisabled} onClick={onClose}>×</button>
            </header>
            <div class="v2-modal-body">{children}</div>
        </dialog>
    );
}
