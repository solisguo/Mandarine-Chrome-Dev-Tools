import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { BrowserAPI, readWebStorage, writeWebStorage, removeWebStorage } from '../extension/api.mjs';

function storage(values, failingKey) {
  const object = { ...values };
  Object.defineProperty(object, 'getItem', { enumerable: false, value: key => object[key] ?? null });
  Object.defineProperty(object, 'setItem', { enumerable: false, value: (key, value) => {
    if (key === failingKey) throw new Error('QuotaExceededError');
    object[key] = value;
  } });
  return object;
}
test('主页面读取保留 Local/Session 区别；写入不清空目标且逐项报告配额错误', () => {
  const window = { localStorage: storage({ keep: 'old' }, 'quota'), sessionStorage: storage({ tab: 'this-tab' }) };
  const context = vm.createContext({ window, location: { origin: 'https://target.test' } });
  const read = vm.runInContext(`(${readWebStorage.toString()})`, context);
  const write = vm.runInContext(`(${writeWebStorage.toString()})`, context);
  const before = read('https://target.test');
  assert.equal(before.data.sessionStorage[0].value, 'this-tab');
  const result = write('https://target.test', { localStorage: [{ key: 'new', value: 'added' }, { key: 'quota', value: 'fail' }], sessionStorage: [{ key: 'tab', value: 'new-tab' }] });
  assert.equal(result.written, 2); assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /quota.*QuotaExceededError/);
  assert.equal(window.localStorage.keep, 'old'); assert.equal(window.localStorage.new, 'added');
  assert.equal(window.sessionStorage.tab, 'new-tab');
  assert.throws(() => write('https://source.test', { localStorage: [], sessionStorage: [] }), /切换/);
});
test('某种存储被禁用时保留其他分组并返回错误', () => {
  const window = { sessionStorage: storage({ tab: 'valid' }) };
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } });
  const read = vm.runInNewContext(`(${readWebStorage.toString()})`, { window, location: { origin: 'https://source.test' } });
  const result = read('https://source.test');
  assert.equal(result.data.sessionStorage[0].value, 'valid');
  assert.match(result.errors[0], /SecurityError/);
});
test('Chrome 适配读取当前 store、父域和当前分区，排除兄弟域', async () => {
  const calls = [];
  const cookie = (domain, path = '/') => ({ name: 'sid', value: 'demo', domain, path, hostOnly: !domain.startsWith('.'), httpOnly: true });
  globalThis.chrome = {
    tabs: { get: async () => ({ url: 'https://app.source.test/page' }) },
    scripting: { executeScript: async () => [{ documentId: 'doc-1', result: { data: { localStorage: [], sessionStorage: [] }, errors: [] } }] },
    cookies: {
      getAllCookieStores: async () => [{ id: 'normal', tabIds: [1] }, { id: 'private', tabIds: [2] }],
      getPartitionKey: async () => ({ partitionKey: { topLevelSite: 'https://source.test', hasCrossSiteAncestor: false } }),
      getAll: async filter => {
        calls.push(filter);
        return filter.partitionKey ? [{ ...cookie('app.source.test'), partitionKey: filter.partitionKey }] : [cookie('.source.test'), cookie('app.source.test', '/api'), cookie('sibling.source.test')];
      },
    },
  };
  const api = new BrowserAPI(); api.tab = { id: 2 }; api.url = new URL('https://app.source.test/page');
  const result = await api.read();
  assert.equal(result.data.cookies.length, 3);
  assert.equal(api.documentId, 'doc-1');
  assert(calls.every(call => call.storeId === 'private' && call.domain === 'source.test'));
  assert.equal(calls[1].partitionKey.topLevelSite, 'https://source.test');
});
test('Cookie 整组读取失败不冒充成功或阻止其他存储读取', async () => {
  globalThis.chrome.cookies.getAllCookieStores = async () => { throw new Error('Permission denied'); };
  const api = new BrowserAPI(); api.tab = { id: 2 }; api.url = new URL('https://app.source.test');
  const result = await api.read();
  assert.deepEqual(result.data.cookies, []); assert.match(result.errors[0], /Permission denied/);
});
test('写入定位已读取的 documentId，Cookie 部分失败保留计数及原因', async () => {
  const scriptCalls = [], saved = [];
  globalThis.chrome = {
    tabs: { get: async () => ({ url: 'https://target.test' }) },
    scripting: { executeScript: async options => { scriptCalls.push(options); return [{ result: { written: 1, errors: [] } }]; } },
    cookies: {
      getAllCookieStores: async () => [{ id: 'isolated', tabIds: [8] }],
      getPartitionKey: async () => ({ partitionKey: { topLevelSite: 'https://target.test' } }),
      set: async details => { saved.push(details); if (details.name === 'bad') throw new Error('Browser rejected'); return { ...details }; },
    },
  };
  const api = new BrowserAPI(); api.tab = { id: 8 }; api.url = new URL('https://target.test'); api.documentId = 'doc-target';
  const snapshot = { format: 'mandarine-storage', version: 1, origin: 'https://source.test', data: {
    localStorage: [{ key: 'token', value: 'demo' }], sessionStorage: [],
    cookies: ['ok', 'bad'].map(name => ({ name, value: 'demo', domain: 'source.test', path: '/', secure: true })),
  } };
  const result = await api.write(snapshot);
  assert.equal(result.written, 2); assert.equal(result.errors.length, 1); assert.match(result.errors[0], /bad.*Browser rejected/);
  assert.deepEqual(scriptCalls[0].target, { tabId: 8, documentIds: ['doc-target'] });
  assert(saved.every(d => d.storeId === 'isolated' && d.url === 'https://target.test/'));
  globalThis.chrome.tabs.get = async () => ({ url: 'https://other.test' });
  await assert.rejects(api.write(snapshot), /切换/);
});

test('分组默认 Local，关闭重开后按 origin 恢复，全部也可记忆且各站互不覆盖', async () => {
  const saved = { headerProfiles: { untouched: true }, stash: 'not-touched' };
  globalThis.chrome = { storage: { local: {
    get: async key => ({ [key]: saved[key] }),
    set: async data => Object.assign(saved, data),
  } } };
  const open = origin => { const api = new BrowserAPI(); api.url = new URL(origin); return api; };
  const a = open('https://a.test/path');
  assert.equal(await a.getStorageGroup(), 'localStorage');
  for (const group of ['all', 'cookies', 'sessionStorage', 'localStorage']) {
    await a.saveStorageGroup(group);
    assert.equal(await open('https://a.test/other').getStorageGroup(), group);
  }
  await a.saveStorageGroup('cookies');
  const b = open('https://b.test');
  await b.saveStorageGroup('sessionStorage');
  assert.equal(await a.getStorageGroup(), 'cookies');
  assert.equal(await b.getStorageGroup(), 'sessionStorage');
  for (const origin of ['http://a.test', 'https://a.test:8443', 'https://sub.a.test']) {
    assert.equal(await open(origin).getStorageGroup(), 'localStorage');
  }
  assert.deepEqual(saved.headerProfiles, { untouched: true });
  assert.equal(saved.stash, 'not-touched');
  saved['storageGroup:https://a.test'] = 'invalid';
  assert.equal(await a.getStorageGroup(), 'localStorage');
  await assert.rejects(a.saveStorageGroup('invalid'), /无效/);
  globalThis.chrome.storage.local.set = async () => { throw new Error('Quota exceeded'); };
  await assert.rejects(a.saveStorageGroup('all'), /Quota exceeded/);
  globalThis.chrome.storage.local.get = async () => { throw new Error('Read failed'); };
  await assert.rejects(a.getStorageGroup(), /Read failed/);
});

test('清空按主页面选中键逐项删除，保留未选项并报告失败；注入函数自包含', () => {
  const values = { localStorage: { keep: 'safe', remove: 'demo', denied: 'demo' }, sessionStorage: { remove: 'demo', keep: 'safe' } };
  const window = Object.fromEntries(Object.entries(values).map(([group, data]) => [group, {
    removeItem(key) { if (key === 'denied') throw new Error('SecurityError'); delete data[key]; },
  }]));
  const remove = vm.runInNewContext(`(${removeWebStorage.toString()})`, { window, location: { origin: 'https://a.test' } });
  const data = { localStorage: [{ key: 'remove' }, { key: 'denied' }], sessionStorage: [{ key: 'remove' }] };
  assert.throws(() => remove('https://b.test', data), /切换/);
  assert.equal(values.localStorage.remove, 'demo');
  const result = remove('https://a.test', data);
  assert.equal(result.removed, 2);
  assert.match(result.errors[0], /denied.*SecurityError/);
  assert.deepEqual(values, { localStorage: { keep: 'safe', denied: 'demo' }, sessionStorage: { keep: 'safe' } });
});

test('清空绑定当前 documentId，Cookie 精确过期保留路径、域、store 和分区，失败逐项保留', async () => {
  const calls = [], scripts = [];
  const partitionKey = { topLevelSite: 'https://source.test', hasCrossSiteAncestor: false };
  const cookie = (name, extra = {}) => ({ name, value: 'demo', domain: 'app.source.test', path: '/api', hostOnly: true, secure: true, httpOnly: true, sameSite: 'strict', ...extra });
  const items = [cookie('plain'), cookie('parent', { domain: '.source.test', hostOnly: false }), cookie('partitioned', { partitionKey }), cookie('denied'), cookie('still-there'), cookie('wrong-domain', { domain: 'other.test' }), cookie('wrong-partition', { partitionKey: { topLevelSite: 'https://other.test' } })];
  globalThis.chrome = {
    tabs: { get: async () => ({ url: 'https://app.source.test/page' }) },
    scripting: { executeScript: async call => { scripts.push(call); return [{ result: { removed: 1, errors: [] } }]; } },
    cookies: {
      getAllCookieStores: async () => [{ id: 'private', tabIds: [2] }],
      getPartitionKey: async () => ({ partitionKey }),
      set: async details => { calls.push(details); if (details.name === 'denied') throw new Error('Permission denied'); return null; },
      getAll: async filter => filter.name === 'still-there' ? [items[4]]
        : filter.name === 'plain' ? [cookie('plain', { path: '/unselected' })] : [],
    },
  };
  const api = new BrowserAPI(); api.tab = { id: 2 }; api.url = new URL('https://app.source.test'); api.documentId = 'doc-read';
  const snapshot = { format: 'mandarine-storage', version: 1, origin: api.url.origin,
    data: { localStorage: [{ key: 'remove', value: 'demo' }], sessionStorage: [], cookies: items } };
  const result = await api.remove(snapshot);
  assert.equal(result.removed, 4);
  assert.equal(result.errors.length, 4);
  assert.match(result.errors.join(';'), /Permission denied/);
  assert.match(result.errors.join(';'), /浏览器未清除/);
  assert.deepEqual(scripts[0].target, { tabId: 2, documentIds: ['doc-read'] });
  assert.equal(scripts[0].func, removeWebStorage);
  assert(calls.every(d => d.storeId === 'private' && d.path === '/api' && d.expirationDate === 1 && d.value === '' && d.secure && d.httpOnly && d.sameSite === 'strict'));
  assert.equal(calls[0].domain, undefined);
  assert.equal(calls[1].domain, '.source.test');
  assert.deepEqual(calls[2].partitionKey, partitionKey);
  assert.equal(calls[0].partitionKey, undefined);
  const before = scripts.length;
  await assert.rejects(api.remove({ ...snapshot, origin: 'https://other.test' }), /来源/);
  globalThis.chrome.tabs.get = async () => ({ url: 'https://other.test' });
  await assert.rejects(api.remove(snapshot), /切换/);
  assert.equal(scripts.length, before);
});

test('Cookie 上下文读取失败保留 Web Storage 清空结果，未读取文档时拒绝清空', async () => {
  globalThis.chrome = {
    tabs: { get: async () => ({ url: 'https://a.test' }) },
    scripting: { executeScript: async () => [{ result: { removed: 2, errors: [] } }] },
    cookies: { getAllCookieStores: async () => { throw new Error('Store unavailable'); } },
  };
  const api = new BrowserAPI(); api.tab = { id: 1 }; api.url = new URL('https://a.test');
  const snapshot = { format: 'mandarine-storage', version: 1, origin: api.url.origin,
    data: { localStorage: [], sessionStorage: [], cookies: [{ name: 'demo', value: 'demo', domain: 'a.test', path: '/' }] } };
  await assert.rejects(api.remove(snapshot), /先读取/);
  api.documentId = 'doc-a';
  const result = await api.remove(snapshot);
  assert.equal(result.removed, 2);
  assert.match(result.errors[0], /全部未清空.*Store unavailable/);
});

test('编辑当前文档的 Web Storage，阻止页面修改后的过期覆盖，保留其他条目', async () => {
  const { editWebStorage } = await import('../extension/api.mjs');
  const window = { localStorage: storage({ key: 'old', keep: 'safe' }), sessionStorage: storage({ key: 'session' }) };
  const edit = vm.runInNewContext(`(${editWebStorage.toString()})`, { window, location: { origin: 'https://a.test' } });
  assert.match(edit('https://other.test', 'localStorage', 'key', 'old', 'new').error, /切换/);
  assert.match(edit('https://a.test', 'localStorage', 'key', 'outdated', 'new').error, /已修改/);
  edit('https://a.test', 'localStorage', 'key', 'old', '');
  assert.equal(window.localStorage.key, '');
  assert.equal(window.localStorage.keep, 'safe');
  assert.equal(window.sessionStorage.key, 'session');
  let call;
  globalThis.chrome = { tabs: { get: async () => ({ url: 'https://a.test' }) }, scripting: { executeScript: async options => { call = options; return [{ result: { ok: true } }]; } } };
  const api = new BrowserAPI(); api.url = new URL('https://a.test'); api.tab = { id: 1 }; api.documentId = 'doc';
  await api.edit({ group: 'localStorage', entry: { key: 'key' }, value: 'old' }, 'new');
  assert.deepEqual(call.target, { tabId: 1, documentIds: ['doc'] });
  assert.equal(call.func, editWebStorage);
});

test('旧 IndexedDB 分组记忆回退 Local；读取与保存暂存仅保留支持的数据组', async () => {
  const stash = { format: 'mandarine-storage', version: 1, origin: 'https://a.test', data: {
    localStorage: [{ key: 'keep', value: 'demo' }], sessionStorage: [], cookies: [], indexedDB: [{ legacy: true }],
  } };
  let saved;
  globalThis.chrome = { storage: {
    local: { get: async key => ({ [key]: 'indexedDB' }) },
    session: { get: async () => ({ stash }), set: async data => { saved = data.stash; } },
  } };
  const api = new BrowserAPI(); api.url = new URL('https://a.test');
  assert.equal(await api.getStorageGroup(), 'localStorage');
  const loaded = await api.getStash();
  assert.deepEqual(Object.keys(loaded.data), ['localStorage', 'sessionStorage', 'cookies']);
  assert.deepEqual(loaded.data.localStorage, stash.data.localStorage);
  await api.setStash(stash);
  assert.equal(saved.data.indexedDB, undefined);
  assert.equal(stash.data.indexedDB.length, 1);
});

test('历史 IndexedDB 状态不触发读取，旧快照写入和清空不把旧数据传入主页面', async () => {
  const calls = [];
  globalThis.chrome = {
    tabs: { get: async () => ({ url: 'https://a.test' }) },
    scripting: { executeScript: async options => {
      calls.push(options);
      if (options.func === readWebStorage) return [{ documentId: 'doc', result: { data: { localStorage: [], sessionStorage: [] }, errors: [] } }];
      return [{ result: { written: 1, removed: 1, errors: [] } }];
    } },
    cookies: { getAllCookieStores: async () => { throw new Error('Synthetic cookie failure'); } },
  };
  const api = new BrowserAPI(); api.url = new URL('https://a.test'); api.tab = { id: 1 };
  api.indexedDBLoaded = true;
  api.readIndexedDB = () => { throw new Error('不应触发历史读取路径'); };
  await api.read();
  assert.equal(calls.length, 1);
  const stash = { format: 'mandarine-storage', version: 1, origin: api.url.origin, data: {
    localStorage: [{ key: 'keep', value: 'demo' }], sessionStorage: [], cookies: [], indexedDB: [{ legacy: true }],
  } };
  assert.equal((await api.write(stash)).written, 1);
  assert.equal((await api.remove(stash)).removed, 1);
  assert.equal(calls.length, 3);
  assert(calls.slice(1).every(call => call.args[1].indexedDB === undefined));
  await assert.rejects(api.edit({ group: 'indexedDB', entry: {} }, 'demo'), /无效/);
});
