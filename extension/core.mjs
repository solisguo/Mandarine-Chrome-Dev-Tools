export const GROUPS = ['localStorage', 'sessionStorage', 'cookies', 'indexedDB'];
export const GROUP_LABELS = { localStorage: 'Local', sessionStorage: 'Session', cookies: 'Cookie', indexedDB: 'IndexedDB' };

export function entryId(group, entry) {
  if (group === 'indexedDB') return JSON.stringify([group, entry.database, entry.store, entry.key]);
  return JSON.stringify(group === 'cookies'
    ? [group, entry.name, entry.domain, entry.path, entry.partitionKey ?? null]
    : [group, entry.key]);
}

export function rowsOf(snapshot) {
  return GROUPS.flatMap(group => (snapshot?.data?.[group] ?? []).map(entry => ({
    id: entryId(group, entry), group, key: group === 'indexedDB' ? `${entry.database} / ${entry.store} / ${entry.key}` : group === 'cookies' ? entry.name : entry.key,
    value: entry.value, entry,
  })));
}

export function selectSnapshot(snapshot, ids) {
  const selected = new Set(ids);
  return {
    format: 'mandarine-storage', version: 1, origin: snapshot.origin,
    capturedAt: new Date().toISOString(),
    data: Object.fromEntries(GROUPS.map(group => [group,
      (snapshot.data[group] ?? []).filter(entry => selected.has(entryId(group, entry)))])),
  };
}

// 编辑只替换值，保留键名、Cookie 身份和安全属性；先生成副本，持久化失败不污染界面。
export function withEditedValue(snapshot, id, value) {
  assertSnapshot(snapshot);
  if (typeof value !== 'string') throw new Error('条目值必须是字符串');
  const next = structuredClone(snapshot);
  const row = rowsOf(next).find(item => item.id === id);
  if (!row) throw new Error('条目已不存在，请重新读取');
  if (row.group === 'indexedDB') {
    let parsed;
    try { parsed = JSON.parse(value); } catch { throw new Error('IndexedDB 值必须是有效 JSON，字符串需加双引号'); }
    const keyPath = row.entry.keyPath;
    const get = key => key === '' ? parsed : key.split('.').reduce((current, part) => current?.[part], parsed);
    if (keyPath !== null) {
      const key = Array.isArray(keyPath) ? keyPath.map(get) : get(keyPath);
      if (JSON.stringify(key) !== row.entry.key) throw new Error('不能修改 IndexedDB 值中的主键字段');
    }
    value = JSON.stringify(parsed);
  }
  row.entry.value = value;
  return next;
}

export function clipboardPayload(snapshot) {
  const groups = GROUPS.filter(group => (snapshot.data[group]?.length ?? 0) > 0);
  if (groups.length !== 1) return snapshot;
  const group = groups[0];
  // Cookie 的同名条目可能属于不同路径或分区，保留数组以免覆盖丢失。
  return ['cookies', 'indexedDB'].includes(group) ? snapshot.data[group]
    : Object.fromEntries(snapshot.data[group].map(entry => [entry.key, entry.value]));
}

export function assertSnapshot(snapshot) {
  if (snapshot?.format !== 'mandarine-storage' || snapshot.version !== 1) throw new Error('暂存格式不兼容');
  const url = new URL(snapshot.origin);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('暂存来源不是网页');
  for (const group of GROUPS) {
    if (group === 'indexedDB' && snapshot.data?.[group] === undefined) continue;
    if (!Array.isArray(snapshot.data?.[group])) throw new Error('暂存数据不完整');
    for (const entry of snapshot.data[group]) {
      if (typeof entry.value !== 'string' || typeof entry[group === 'cookies' ? 'name' : 'key'] !== 'string') {
        throw new Error('暂存键值格式不正确');
      }
      if (group === 'indexedDB') {
        if (typeof entry.database !== 'string' || typeof entry.store !== 'string' ||
            !(entry.keyPath === null || typeof entry.keyPath === 'string' || (Array.isArray(entry.keyPath) && entry.keyPath.every(key => typeof key === 'string')))) throw new Error('IndexedDB 记录定位无效');
        try { JSON.parse(entry.key); JSON.parse(entry.value); } catch { throw new Error('IndexedDB 键或值不是有效 JSON'); }
      }
      if (group === 'cookies' && (typeof entry.domain !== 'string' || typeof entry.path !== 'string' || !entry.path.startsWith('/'))) {
        throw new Error('Cookie 域名或路径无效');
      }
    }
  }
  return snapshot;
}

export function cookieDetails(cookie, sourceOrigin, targetOrigin, storeId, partitionKey, now = Date.now() / 1000) {
  const target = new URL(targetOrigin);
  if (cookie.secure && target.protocol !== 'https:') throw new Error('Secure Cookie 需要 HTTPS 目标网站');
  if (cookie.expirationDate !== undefined && cookie.expirationDate <= now) throw new Error('Cookie 已过期，已跳过');
  const result = {
    url: `${target.origin}${cookie.path}`, name: cookie.name, value: cookie.value,
    path: cookie.path, secure: Boolean(cookie.secure), httpOnly: Boolean(cookie.httpOnly),
    sameSite: cookie.sameSite ?? 'unspecified', storeId,
  };
  // 跨域复制改为目标主机 Cookie；同主机复制保留原域范围。
  if (new URL(sourceOrigin).hostname === target.hostname && !cookie.hostOnly) result.domain = cookie.domain;
  if (cookie.expirationDate !== undefined) result.expirationDate = cookie.expirationDate;
  if (cookie.partitionKey) {
    if (!partitionKey?.topLevelSite) throw new Error('无法确定目标网站的 Cookie 分区');
    result.partitionKey = partitionKey;
  }
  return result;
}

export function validateProfile(profile) {
  if (!profile || typeof profile.enabled !== 'boolean' || !Array.isArray(profile.headers) || profile.headers.length > 50) {
    throw new Error('每个网站最多配置 50 条请求头');
  }
  const seen = new Set();
  for (const row of profile.headers) {
    if (typeof row.id !== 'string' || typeof row.enabled !== 'boolean' || typeof row.value !== 'string' ||
        typeof row.name !== 'string' || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(row.name)) {
      throw new Error('请求头名称必须是有效的 HTTP 字段名');
    }
    if (/[^\t\x20-\x7e\x80-\xff]/.test(row.value)) throw new Error('请求头值不能包含换行、控制字符或非 Latin-1 字符');
    const name = row.name.toLowerCase();
    if (seen.has(name)) throw new Error(`请求头 ${row.name} 已存在，名称不区分大小写`);
    seen.add(name);
  }
  return profile;
}

export function compileHeaderRules(profiles) {
  const rules = [];
  const domains = Object.keys(profiles).sort();
  if (domains.length > 100) throw new Error('最多保存 100 个网站的请求头配置');
  domains.forEach((domain, index) => {
    if (!domain || new URL(`https://${domain}`).hostname !== domain || /[/:?#@]/.test(domain)) {
      throw new Error('请求头配置的网站域名无效');
    }
    const profile = validateProfile(profiles[domain]);
    const headers = profile.headers.filter(h => profile.enabled && h.enabled)
      .map(h => ({ header: h.name, operation: 'set', value: h.value }));
    if (!headers.length) return;
    const action = { type: 'modifyHeaders', requestHeaders: headers };
    const priority = domain.split('.').length;
    // 不限制目标域：也覆盖这个网站发往其他域的 API、资源和 WebSocket 握手。
    rules.push({ id: index * 2 + 1, priority, action,
      condition: { initiatorDomains: [domain], excludedResourceTypes: ['main_frame'] } });
    rules.push({ id: index * 2 + 2, priority, action,
      condition: { requestDomains: [domain], resourceTypes: ['main_frame'] } });
  });
  return rules;
}
