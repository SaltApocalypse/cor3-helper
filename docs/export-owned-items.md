# 在浏览器控制台导出 COR3 仓库物品

1. 安装并启用 COR3 Helper 2.0，保留一个已登录游戏的 COR3 标签页。
2. 右键点击浏览器工具栏的扩展图标，选择 **在独立窗口中打开**。在扩展窗口按 **Ctrl+Shift+J**（macOS 为 **⌘+⌥+J**），打开 Console。
3. 将下面的代码整段粘贴到 Console 并运行。控制台会显示物品表格，浏览器会下载 `cor3-owned-items-日期.json`。

脚本通过扩展已有的 `V2_STASH_GET` 命令读取仓库和整理桌。每种物品一行，数量合并。按 `itemConfigId` 分组，缺少 ID 时按名称、稀有度和可合成状态分组。导出的 `sellPrice` 是游戏给出的单件出售价格，`baseValue` 是游戏给出的基础价值。缺失字段保留为 `null`，同一组优先采用第一个有值的字段。导出的图片地址会移除凭据和已识别的身份验证参数。导出范围是实体库存，配装界面的硬件、软件和邮件奖励由其他接口管理。

```js
(async () => {
    if (location.protocol !== 'chrome-extension:' || !globalThis.chrome?.tabs?.sendMessage) {
        throw new Error('请在 COR3 Helper 2.0 独立窗口的 Console 运行。');
    }

    const tabs = await chrome.tabs.query({ url: ['https://cor3.gg/*', 'https://os.cor3.gg/*'] });
    if (tabs.length !== 1 || typeof tabs[0]?.id !== 'number') {
        throw new Error('请保留一个已登录游戏的 COR3 标签页，再运行脚本。');
    }

    const requestId = crypto.randomUUID();
    const reply = await chrome.tabs.sendMessage(tabs[0].id, {
        protocol: 'v2-tab',
        version: 2,
        requestId,
        type: 'V2_STASH_GET',
        payload: {},
    }, { frameId: 0 }).catch(() => {
        throw new Error('未连接到扩展的游戏脚本。请刷新游戏页，等游戏加载完成后重试。');
    });
    if (reply?.protocol !== 'v2-tab' || reply.version !== 2 || reply.requestId !== requestId) {
        throw new Error('仓库响应校验失败。请确认正在使用当前仓库版本的 COR3 Helper。');
    }
    const result = reply.response;
    if (result?.ok !== true) {
        const code = result?.error?.code;
        const reason = {
            AUTH_REQUIRED: '请确认已登录并等游戏加载完成。',
            STASH_BUSY: '已有库存查询正在进行，请稍后重试。',
            STASH_TIMEOUT: '读取仓库超时，请刷新游戏页后重试。',
        };
        throw new Error(Object.hasOwn(reason, code) ? reason[code] : '扩展未能读取仓库，请检查游戏连接后重试。');
    }

    const stash = result.value?.stash ?? result.value;
    if (!Array.isArray(stash?.items)) throw new Error('仓库响应中缺少物品列表。');
    const sortingItems = stash.sortingTable?.items ?? [];
    if (!Array.isArray(sortingItems)) throw new Error('整理桌的物品列表格式有误。');

    const cleanText = (value) => typeof value === 'string' && value.trim()
        ? value
            .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
            .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
            .replace(/\b(?:cookie|session(?:[-_]?id)?|(?:access[-_]?|refresh[-_]?)?token)\s*[:=]\s*[^\r\n]+/gi, '[REDACTED]')
        : null;
    const number = (value) => Number.isFinite(value) ? value : null;
    const imageAddress = (value) => {
        if (typeof value !== 'string' || !value.trim()) return null;
        try {
            const url = new URL(value, tabs[0].url);
            if (!['http:', 'https:'].includes(url.protocol)) return null;
            url.username = '';
            url.password = '';
            url.hash = '';
            for (const key of [...url.searchParams.keys()]) {
                if (/token|session|cookie|authorization|signature|^jwt$/i.test(key)) url.searchParams.delete(key);
            }
            return cleanText(url.href);
        } catch {
            return null;
        }
    };

    const groups = new Map();
    for (const item of [...stash.items, ...sortingItems]) {
        if (!item || typeof item.id !== 'string' || !item.id) {
            throw new Error('仓库返回了一条无法识别的物品记录。');
        }
        const itemConfigId = cleanText(item.itemConfigId);
        const name = cleanText(item.name) ?? cleanText(item.shortName);
        const tier = cleanText(item.tier);
        const key = itemConfigId !== null
            ? JSON.stringify(['config', itemConfigId])
            : JSON.stringify(['fallback', name ?? item.id, tier, item.canCraft === true]);
        const row = groups.get(key) ?? { itemConfigId, name: null, tier: null, quantity: 0 };
        row.quantity += number(item.quantity) ?? 1;
        row.name ??= name;
        row.tier ??= tier;
        row.imageUrl ??= imageAddress(item.imageUrl);
        row.sellPrice ??= number(item.sellPrice);
        row.baseValue ??= number(item.baseValue);
        row.description ??= cleanText(item.description);
        groups.set(key, row);
    }

    const rows = [...groups.values()];
    rows.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || (a.tier ?? '').localeCompare(b.tier ?? ''));
    console.table(rows);
    const file = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cor3-owned-items-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return rows;
})();
```
