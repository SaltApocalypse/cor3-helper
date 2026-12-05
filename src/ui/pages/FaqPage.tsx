import { useMemo, useState } from 'preact/hooks';
import { PanelCard } from '../components/PanelCard.js';
import { filterFaqEntries } from '../faq-content.js';
import { useLanguage, useT } from '../i18n-context.js';

function AnswerText({ text }: { readonly text: string }) {
    const parts = text.split('**');
    return (
        <p class="v2-faq-answer">
            {parts.map((part, index) => index % 2 === 1
                ? <strong key={index}>{part}</strong>
                : <span key={index}>{part}</span>)}
        </p>
    );
}

export function FaqPage() {
    const tr = useT();
    const language = useLanguage();
    const [query, setQuery] = useState('');
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const entries = useMemo(() => filterFaqEntries(query), [query]);

    return (
        <div class="v2-faq-page">
            <section class="v2-card v2-faq-intro">
                <h2>{tr('Frequently asked questions')}</h2>
                <p class="v2-muted">{tr('Answers to common questions about Helper Mode, refreshing and automation.')}</p>
                <label class="v2-faq-search">
                    <span class="v2-sr-only">{tr('Search questions')}</span>
                    <input
                        type="search"
                        value={query}
                        placeholder={tr('Search questions...')}
                        onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)}
                    />
                </label>
            </section>

            {entries.map((entry) => (
                <PanelCard
                    key={entry.id}
                    title={entry.question[language]}
                    className="v2-faq-item"
                    collapsible={false}
                >
                    <AnswerText text={entry.answer[language]} />
                </PanelCard>
            ))}

            {entries.length === 0 ? (
                <p class="v2-faq-empty">
                    {normalizedQuery.length > 0
                        ? tr('No questions match "{query}".', { query: query.trim() })
                        : tr('No matching questions.')}
                </p>
            ) : null}
        </div>
    );
}
