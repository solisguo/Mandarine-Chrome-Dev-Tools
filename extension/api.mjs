import { pageIndexedDB } from './indexeddb.mjs';
import { GROUPS, entryId, rowsOf, selectSnapshot, withEditedValue, assertSnapshot, cookieDetails } from './core.mjs';

export const isDemo = !globalThis.chrome?.runtime?.id;

// 此函数会序列化后在目标标签页执行，必须保持自包含。
export function readWebStorage(expectedOrigin) {
  if (location.origin !== expectedOrigin) throw new Error('网站已切换，请刷新扩展后重试');
  const data = {}, errors = [];
  for (const group of ['localStorage', 'sessionStorage']) {
    try {
      const storage = window[group];
      data[group] = Object.keys(storage).map(key => ({ key, value: storage.getItem(key) })).filter(entry => entry.value !== null);
    } catch (error) {
      data[group] = [];
      errors.push(`${group}：${error.message}`);
    }
  }
  return { data, errors };
}

export function writeWebStorage(expectedOrigin, data) {
  if (location.origin !== expectedOrigin) throw new Error('网站已切换，写入已停止');
  const result = { written: 0, errors: [] };
  for (const group of ['localStorage', 'sessionStorage']) {
    for (const entry of data[group]) {
      try {
        window[group].setItem(entry.key, entry.value);
        result.written++;
      } catch (error) { result.errors.push(`${group} / ${entry.key}：${error.message}`); }
    }
  }
  return result;
}

// 按键删除，保留未勾选项；此函数同样会序列化到当前主页面执行。
export function removeWebStorage(expectedOrigin, data) {
  if (location.origin !== expectedOrigin) throw new Error('网站已切换，清空已停止');
  const result = { removed: 0, errors: [] };
  for (const group of ['localStorage', 'sessionStorage']) {
    for (const entry of data[group]) {
      try { window[group].removeItem(entry.key); result.removed++; }
      catch (error) { result.errors.push(`${group} / ${entry.key}：${error.message}`); }
    }
  }
  return result;
}

export function editWebStorage(expectedOrigin, group, key, previousValue, nextValue) {
  try {
    if (location.origin !== expectedOrigin) throw new Error('网站已切换，编辑已停止');
    if (!['localStorage', 'sessionStorage'].includes(group)) throw new Error('不支持的存储类型');
    if (window[group].getItem(key) !== previousValue) throw new Error('网站已修改此条目，请重新读取后编辑');
    window[group].setItem(key, nextValue);
    if (window[group].getItem(key) !== nextValue) throw new Error('网站未保存此修改');
    return { ok: true };
  } catch (error) { return { ok: false, error: error.message }; }
}

export class BrowserAPI {
  async init() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !/^https?:\/\//.test(tab.url)) throw new Error('请在普通 HTTP 或 HTTPS 网页中打开 Mandarine');
    this.tab = tab;
    this.url = new URL(tab.url);
    return this.url;
  }
  async hasAccess() {
    return chrome.permissions.contains({ origins: [`${this.url.protocol}//${this.url.hostname}/*`] });
  }
  async grantAccess() {
    return chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
  }
  async grantHeaders() {
    // 修改网站发往任意域名的请求，需要同时具有请求目标的访问权限。
    return chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
  }
  async hasHeaderAccess() {
    return chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] });
  }
  async assertTarget() {
    const tab = await chrome.tabs.get(this.tab.id);
    if (new URL(tab.url).origin !== this.url.origin) throw new Error('目标网站已切换，请关闭并重新打开 Mandarine');
  }
  async cookieContext() {
    const stores = await chrome.cookies.getAllCookieStores();
    const store = stores.find(s => s.tabIds.includes(this.tab.id));
    if (!store) throw new Error('无法识别当前标签页的 Cookie 存储区');
    const { partitionKey } = await chrome.cookies.getPartitionKey({ tabId: this.tab.id, frameId: 0 });
    return { storeId: store.id, partitionKey };
  }
  async read() {
    await this.assertTarget();
    const results = await chrome.scripting.executeScript({
      target: { tabId: this.tab.id }, func: readWebStorage, args: [this.url.origin],
    });
    const { result, documentId } = results[0];
    this.documentId = documentId;
    let cookies = [];
    const errors = [...result.errors];
    try {
      const context = await this.cookieContext();
      // 最后两段域名覆盖父域 Cookie；结果再按当前主机严格过滤，不显示兄弟域数据。
      const domain = this.url.hostname.split('.').slice(-2).join('.');
      const filter = { domain, storeId: context.storeId };
      const unpartitioned = await chrome.cookies.getAll(filter);
      const partitioned = context.partitionKey?.topLevelSite
        ? await chrome.cookies.getAll({ ...filter, partitionKey: context.partitionKey }) : [];
      cookies = [...unpartitioned, ...partitioned].filter(cookie => {
        const domain = cookie.domain.replace(/^\./, '');
        return this.url.hostname === domain || (!cookie.hostOnly && this.url.hostname.endsWith(`.${domain}`));
      });
    } catch (error) { errors.push(`Cookies：${error.message}`); }
    const snapshot = { format: 'mandarine-storage', version: 1, origin: this.url.origin,
      capturedAt: new Date().toISOString(), data: { ...result.data, cookies }, errors };
    if (this.indexedDBLoaded) {
      const indexed = await this.readIndexedDB();
      snapshot.data.indexedDB = indexed.entries; snapshot.errors.push(...indexed.errors);
    }
    return snapshot;
  }
  async runIndexedDB(operation, entries = []) {
    await this.assertTarget();
    if (!this.documentId) throw new Error('请先读取当前主页面');
    const [response] = await chrome.scripting.executeScript({ target: { tabId: this.tab.id, documentIds: [this.documentId] },
      func: pageIndexedDB, args: [this.url.origin, operation, entries] });
    if (!response?.result || !Array.isArray(response.result.errors)) throw new Error('IndexedDB 操作未返回结果，请重新读取后重试');
    return response.result;
  }
  async readIndexedDB() { this.indexedDBLoaded = true; return this.runIndexedDB('read'); }
  async write(snapshot) {
    assertSnapshot(snapshot);
    await this.assertTarget();
    if (!this.documentId) throw new Error('请先读取目标网站，再进行写入');
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: this.tab.id, documentIds: [this.documentId] },
      func: writeWebStorage, args: [this.url.origin, snapshot.data],
    });
    if (snapshot.data.indexedDB?.length) {
      try {
        const indexed = await this.runIndexedDB('write', snapshot.data.indexedDB);
        result.written += indexed.written; result.errors.push(...indexed.errors);
      } catch (error) { result.errors.push(`IndexedDB 全部未写入：${error.message}`); }
    }
    if (snapshot.data.cookies.length) {
      let context;
      try { context = await this.cookieContext(); }
      catch (error) {
        result.errors.push(`Cookies 全部未写入：${error.message}`);
        return result;
      }
      for (const cookie of snapshot.data.cookies) {
        try {
          const details = cookieDetails(cookie, snapshot.origin, this.url.origin, context.storeId, context.partitionKey);
          const saved = await chrome.cookies.set(details);
          if (!saved || saved.value !== cookie.value) throw new Error('浏览器未接受此 Cookie');
          result.written++;
        } catch (error) { result.errors.push(`Cookie / ${cookie.name}：${error.message}`); }
      }
    }
    return result;
  }
  async edit(row, value) {
    if (typeof value !== 'string' || !GROUPS.includes(row.group)) throw new Error('条目值或分组无效');
    await this.assertTarget();
    if (!this.documentId) throw new Error('请先读取当前网站，再进行编辑');
    if (row.group === 'indexedDB') {
      const result = await this.runIndexedDB('edit', [{ ...row.entry, value, previousValue: row.value }]);
      if (result.errors.length || result.written !== 1) throw new Error(result.errors.join('；') || 'IndexedDB 未保存');
      return;
    }
    if (row.group !== 'cookies') {
      const [response] = await chrome.scripting.executeScript({ target: { tabId: this.tab.id, documentIds: [this.documentId] },
        func: editWebStorage, args: [this.url.origin, row.group, row.entry.key, row.value, value] });
      if (!response?.result?.ok) throw new Error(response?.result?.error || '编辑未返回成功结果');
      return;
    }
    const latest = await this.read();
    const existing = rowsOf(latest).find(item => item.id === row.id);
    if (!existing || existing.value !== row.value) throw new Error('Cookie 已变化或无法读取，请重新读取后编辑');
    const snapshot = selectSnapshot(withEditedValue(latest, row.id, value), [row.id]);
    const result = await this.write(snapshot);
    if (result.errors.length || result.written !== 1) throw new Error(result.errors.join('；') || 'Cookie 未保存');
  }
  async remove(snapshot) {
    assertSnapshot(snapshot);
    if (snapshot.origin !== this.url.origin) throw new Error('清空来源与当前网站不一致');
    await this.assertTarget();
    if (!this.documentId) throw new Error('请先读取当前网站，再进行清空');
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: this.tab.id, documentIds: [this.documentId] },
      func: removeWebStorage, args: [this.url.origin, snapshot.data],
    });
    if (snapshot.data.indexedDB?.length) {
      try {
        const indexed = await this.runIndexedDB('remove', snapshot.data.indexedDB);
        result.removed += indexed.removed; result.errors.push(...indexed.errors);
      } catch (error) { result.errors.push(`IndexedDB 全部未清空：${error.message}`); }
    }
    if (!snapshot.data.cookies.length) return result;
    let context;
    try { context = await this.cookieContext(); }
    catch (error) { result.errors.push(`Cookies 全部未清空：${error.message}`); return result; }
    for (const cookie of snapshot.data.cookies) {
      try {
        const domain = cookie.domain.replace(/^\./, '');
        if (this.url.hostname !== domain && (cookie.hostOnly || !this.url.hostname.endsWith(`.${domain}`))) {
          throw new Error('Cookie 不属于当前主机');
        }
        if (cookie.partitionKey && (cookie.partitionKey.topLevelSite !== context.partitionKey?.topLevelSite ||
            Boolean(cookie.partitionKey.hasCrossSiteAncestor) !== Boolean(context.partitionKey?.hasCrossSiteAncestor))) {
          throw new Error('Cookie 分区与当前标签页不一致');
        }
        // 以相同域、路径和分区设置过期时间，避免 remove(url, name) 误删同名其他路径 Cookie。
        const details = cookieDetails({ ...cookie, expirationDate: undefined }, snapshot.origin,
          this.url.origin, context.storeId, cookie.partitionKey);
        await chrome.cookies.set({ ...details, value: '', expirationDate: 1 });
        const filter = { domain, name: cookie.name, storeId: context.storeId };
        if (cookie.partitionKey) filter.partitionKey = cookie.partitionKey;
        const remaining = await chrome.cookies.getAll(filter);
        if (remaining.some(item => entryId('cookies', item) === entryId('cookies', cookie))) {
          throw new Error('浏览器未清除此 Cookie');
        }
        result.removed++;
      } catch (error) { result.errors.push(`Cookie / ${cookie.name}：${error.message}`); }
    }
    return result;
  }
  async getStorageGroup() {
    const key = `storageGroup:${this.url.origin}`;
    const group = (await chrome.storage.local.get(key))[key];
    return ['all', ...GROUPS].includes(group) ? group : 'localStorage';
  }
  async saveStorageGroup(group) {
    if (!['all', ...GROUPS].includes(group)) throw new Error('无效的存储分组');
    await chrome.storage.local.set({ [`storageGroup:${this.url.origin}`]: group });
  }
  async getStash() { return (await chrome.storage.session.get('stash')).stash ?? null; }
  async setStash(stash) {
    assertSnapshot(stash);
    await chrome.storage.session.set({ stash });
  }
  async clearStash() { await chrome.storage.session.remove('stash'); }
  async getHeaders() {
    const { headerProfiles = {} } = await chrome.storage.local.get('headerProfiles');
    return headerProfiles[this.url.hostname] ?? { enabled: false, headers: [] };
  }
  async saveHeaders(profile) {
    const response = await chrome.runtime.sendMessage({ type: 'saveHeaders', domain: this.url.hostname, profile });
    if (!response?.ok) throw new Error(response?.error ?? '无法保存请求头配置');
    return response.profile;
  }
}

export async function makeAPI() {
  if (isDemo) {
    const { DemoAPI } = await import('./demo.mjs');
    return new DemoAPI();
  }
  return new BrowserAPI();
}
