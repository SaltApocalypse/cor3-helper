import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export interface ActionButtonProps {
    readonly children: ComponentChildren;
    /** Async action with pending/success/error feedback. */
    readonly onAction?: () => boolean | Promise<boolean>;
    /** Simple click handler when no async feedback is wanted. */
    readonly onClick?: () => void;
    readonly disabled?: boolean;
    readonly className?: string;
    readonly title?: string;
    readonly type?: 'button' | 'submit';
    readonly size?: 'regular' | 'compact';
    readonly tone?: 'default' | 'warning' | 'danger';
    /** When set, the first click asks for confirmation before running `onAction`. */
    readonly confirmLabel?: ComponentChildren;
    readonly loadingLabel?: ComponentChildren;
    readonly successLabel?: ComponentChildren;
    readonly errorLabel?: ComponentChildren;
}

type ActionPhase = 'idle' | 'confirm' | 'loading' | 'success' | 'error';

const FEEDBACK_MS = 5000;

/**
 * Secondary action button with built-in pending/success/error feedback.
 *
 * The 5 second success/error hold gives the user a visible result without a
 * separate toast, while `disabled` prevents duplicate requests. Buttons used
 * next to a switch or at the end of a setting row should use this component
 * instead of the primary filled button style.
 */
export function ActionButton({
    children,
    onAction,
    onClick,
    disabled = false,
    className,
    title,
    type = 'button',
    size = 'regular',
    tone = 'default',
    confirmLabel,
    loadingLabel,
    successLabel,
    errorLabel,
}: ActionButtonProps) {
    const [phase, setPhase] = useState<ActionPhase>('idle');
    const timer = useRef<number | null>(null);

    useEffect(
        () => () => {
            if (timer.current !== null) window.clearTimeout(timer.current);
        },
        [],
    );

    const busy = phase === 'loading' || phase === 'success' || phase === 'error';
    const label =
        phase === 'loading'
            ? (loadingLabel ?? children)
            : phase === 'success'
              ? (successLabel ?? children)
              : phase === 'error'
                ? (errorLabel ?? children)
                : phase === 'confirm'
                  ? (confirmLabel ?? children)
                  : children;

    const run = async (): Promise<void> => {
        if (disabled || busy) return;
        if (!onAction) {
            onClick?.();
            return;
        }
        if (confirmLabel !== undefined && phase !== 'confirm') {
            setPhase('confirm');
            return;
        }
        setPhase('loading');
        let ok = false;
        try {
            ok = await onAction();
        } catch {
            ok = false;
        }
        setPhase(ok ? 'success' : 'error');
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
            timer.current = null;
            setPhase('idle');
        }, FEEDBACK_MS);
    };

    const stateClass = phase === 'idle' ? '' : ` is-${phase}`;
    const toneClass = tone === 'default' ? '' : ` is-${tone}`;
    const sizeClass = size === 'compact' ? ' is-compact' : '';
    return (
        <button
            type={type}
            class={`v2-action-button${sizeClass}${toneClass}${stateClass}${className ? ` ${className}` : ''}`}
            disabled={disabled || busy}
            aria-busy={onAction ? phase === 'loading' : false}
            aria-live="polite"
            title={title}
            onClick={() => void run()}
        >
            {label}
        </button>
    );
}
