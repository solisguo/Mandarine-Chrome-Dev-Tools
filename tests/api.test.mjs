import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { BrowserAPI, readWebStorage, writeWebStorage } from '../extension/api.mjs';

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
