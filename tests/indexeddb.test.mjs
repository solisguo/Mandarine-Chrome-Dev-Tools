import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { BrowserAPI } from '../extension/api.mjs';
import { pageIndexedDB } from '../extension/indexeddb.mjs';

test('IndexedDB 注入函数自包含，来源不符时不触碰数据库，访问失败显式报告', async () => {
  const page = vm.runInNewContext(`(${pageIndexedDB.toString()})`, {
    location: { origin: 'https://a.test' },
    indexedDB: { databases: async () => { throw new Error('SecurityError'); } },
  });
  const changed = await page('https://b.test', 'read');
  assert.match(changed.errors[0], /切换/);
  const denied = await page('https://a.test', 'read');
  assert.match(denied.errors[0], /SecurityError/);
});

test('IndexedDB 读写编辑与删除绑定当前 documentId，保留部分失败计数和错误', async () => {
  const calls = [];
  globalThis.chrome = {
    tabs: { get: async () => ({ url: 'https://a.test' }) },
    scripting: { executeScript: async options => {
      calls.push(options);
      if (options.func === pageIndexedDB) {
        const operation = options.args[1];
        return [{ result: { entries: [], written: operation === 'write' ? 1 : 0, removed: 1, errors: operation === 'write' ? ['demo / store / 2: ConstraintError'] : [] } }];
      }
      return [{ result: { written: 2, removed: 2, errors: [] } }];
    } },
  };
  const api = new BrowserAPI(); api.tab = { id: 3 }; api.url = new URL('https://a.test'); api.documentId = 'main-doc';
  const snapshot = { format: 'mandarine-storage', version: 1, origin: api.url.origin,
    data: { localStorage: [], sessionStorage: [], cookies: [], indexedDB: [
      { database: 'demo', store: 'store', key: '1', keyPath: null, value: '{"ok":true}' },
    ] } };
  await api.readIndexedDB();
  assert.equal(api.indexedDBLoaded, true);
  const written = await api.write(snapshot);
  assert.equal(written.written, 3); assert.match(written.errors[0], /ConstraintError/);
  const removed = await api.remove(snapshot);
  assert.equal(removed.removed, 3);
  const indexedCalls = calls.filter(call => call.func === pageIndexedDB);
  assert(indexedCalls.every(call => call.target.tabId === 3 && call.target.documentIds[0] === 'main-doc'));
  await assert.rejects(api.edit({ group: 'indexedDB', entry: snapshot.data.indexedDB[0], value: '{"ok":true}' }, '{}'), /未保存/);
  globalThis.chrome.scripting.executeScript = async () => [{}];
  await assert.rejects(api.readIndexedDB(), /未返回结果/);
  globalThis.chrome.tabs.get = async () => ({ url: 'https://b.test' });
  await assert.rejects(api.runIndexedDB('remove', snapshot.data.indexedDB), /切换/);
});
