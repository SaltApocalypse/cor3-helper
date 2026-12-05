import type { UiLanguage } from './i18n.js';

export interface FaqEntry {
    readonly id: string;
    readonly question: Record<UiLanguage, string>;
    readonly answer: Record<UiLanguage, string>;
}

/**
 * User-facing FAQ content. Keep the Chinese text in sync with docs/faq.md and keep
 * both languages on the same entry so the page can switch with the UI.
 */
export const FAQ_ENTRIES: readonly FaqEntry[] = [
    {
        id: 'helper-mode',
        question: {
            en: 'What is Helper Mode? How do I enable automation?',
            zh: '辅助模式是什么？我要怎么打开自动化？',
        },
        answer: {
            en: 'Helper Mode keeps most information-only features available while disabling automation. It is on by default to avoid damaging your game experience. Once you have experienced the game, turn Helper Mode off to reveal the Automation tab.',
            zh: '辅助模式下仅提供大部分信息类额外功能方便游玩查询并禁用自动化，为了防止扩展直接地破坏您的游戏体验，默认开启辅助模式。在您充分体验了游戏的内容后，关闭辅助模式即可打开“自动化”面板。',
        },
    },
    {
        id: 'needs-refresh',
        question: {
            en: 'The extension stopped working, or a “Needs refresh” button appeared?',
            zh: '扩展失效了？还跳出来一个“需刷新”按钮？',
        },
        answer: {
            en: 'This usually depends on when the extension was started. Try **“close the extension side panel/window > refresh the game page > reopen the extension side panel/window after the page finishes loading”**. If the “Needs refresh” button is still there, click it to refresh the extension, or repeat the steps above.',
            zh: '这个问题很大可能来自您启动扩展的时机。请尝试 **“关闭扩展侧栏/窗口 > 刷新游戏网页 > 刷新完毕后再打开扩展侧栏/窗口”**。如果“需刷新”按钮依旧存在，尝试点击它以刷新扩展，或重复上述步骤。',
        },
    },
    {
        id: 'feedback',
        question: {
            en: 'I ran into a problem. How should I report it?',
            zh: '我遇到了问题，该如何反馈？',
        },
        answer: {
            en: 'Contact me and include: the problem you encountered; what you did; what you expected to happen; and a log exported from Developer > Automation debug.',
            zh: '尝试联系上我并提供以下内容：您遇到的问题；您进行了哪些操作；您觉得预期该如何实现；在“开发者 > 自动化调试”导出日志一并提交。',
        },
    },
    {
        id: 'firefox-fork',
        question: {
            en: 'Is there a Firefox version?',
            zh: '有没有 FireFox 系浏览器的版本？',
        },
        answer: {
            en: 'Yes. Other forks based on this project exist; look for them on the project’s GitHub page.',
            zh: '有的，有基于当前项目制作的其他 fork 版本，可以自行去项目的 Github 主页查找。',
        },
    },
    {
        id: 'automation-stuck',
        question: {
            en: 'Automation often gets stuck?',
            zh: '自动化功能会经常卡死？',
        },
        answer: {
            en: 'Network conditions and other factors can cause automation problems. Try refreshing the page and the extension, and retry the affected feature manually. You can also use a page auto-refresh extension alongside it.',
            zh: '受限于网络等因素，自动化功能可能会出现问题，这个时候您可以尝试刷新网页和扩展，也可以尝试手动重试部分功能。您也可以安装一个定时刷新网页的扩展来配合使用。',
        },
    },
];


/** Case-insensitive search over both languages so either UI can find entries. */
export function filterFaqEntries(query: string): readonly FaqEntry[] {
    const normalized = query.trim().toLocaleLowerCase();
    if (normalized.length === 0) return FAQ_ENTRIES;
    return FAQ_ENTRIES.filter((entry) => [
        entry.question.en,
        entry.question.zh,
        entry.answer.en,
        entry.answer.zh,
    ].join('\n').toLocaleLowerCase().includes(normalized));
}
