// 在 ego-browser nodejs 中传入已打开本地预览的 Page；只创建和删除独立的测试数据库。
export async function verifyIndexedDB(page) {
  return page.evaluate(async () => {
    const { pageIndexedDB } = await import('/indexeddb.mjs');
    const name = `mandarine-acceptance-${Date.now()}`;
    const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const opening = indexedDB.open(name, 1);
    opening.onupgradeneeded = () => {
      const inline = opening.result.createObjectStore('inline', { keyPath: 'id' });
      inline.createIndex('email', 'email', { unique: true });
      inline.put({ id: 1, email: 'one@demo.test', label: 'old' });
      inline.put({ id: 2, email: 'two@demo.test', label: 'keep' });
      const external = opening.result.createObjectStore('external');
      external.put({ enabled: true }, 1);
      external.put('date', new Date('2026-01-01'));
      external.put('binary', new Uint8Array([1, 2]).buffer);
      external.put('compound', ['a', 2]);
      external.put(new Blob(['synthetic']), 'blob');
    };
    const db = await request(opening); db.close();
    try {
      const loaded = await pageIndexedDB(location.origin, 'read');
      const entries = loaded.entries.filter(entry => entry.database === name);
      check(entries.length === 6, 'JSON 记录数量不正确');
      check(loaded.errors.some(error => error.includes('非 JSON')), '特殊值未报告');
      check(entries.some(entry => entry.key.includes('date')) && entries.some(entry => entry.key.includes('binary')), '主键类型丢失');
      const row = entries.find(entry => entry.store === 'inline' && entry.key === '1');
      const updated = await pageIndexedDB(location.origin, 'edit', [{ ...row, previousValue: row.value, value: '{"id":1,"email":"one@demo.test","label":"updated"}' }]);
      check(updated.written === 1 && updated.errors.length === 0, '编辑失败');
      const stale = await pageIndexedDB(location.origin, 'edit', [{ ...row, previousValue: row.value }]);
      check(stale.written === 0 && stale.errors.length === 1, '过期覆盖未被阻止');
      const wrongKey = await pageIndexedDB(location.origin, 'edit', [{ ...row, previousValue: row.value, value: '{"id":9}' }]);
      check(wrongKey.written === 0 && wrongKey.errors.length === 1, '主键被修改');
      const conflict = { ...entries.find(entry => entry.store === 'inline' && entry.key === '2'), value: '{"id":2,"email":"one@demo.test"}' };
      const added = { database: name, store: 'external', key: '"new"', keyPath: null, value: '{"ok":true}' };
      const partial = await pageIndexedDB(location.origin, 'write', [conflict, added]);
      check(partial.written === 1 && partial.errors.length === 1, '事务失败或部分成功计数不正确');
      const numeric = entries.find(entry => entry.store === 'external' && entry.key === '1');
      const removed = await pageIndexedDB(location.origin, 'remove', [numeric]);
      check(removed.removed === 1 && removed.errors.length === 0, '删除失败');
      const latest = await pageIndexedDB(location.origin, 'read');
      check(!latest.entries.some(entry => entry.database === name && entry.store === 'external' && entry.key === '1'), '记录未删除');
      check(latest.entries.some(entry => entry.database === name && entry.key.includes('date')), '未选记录被误删');
      const missingName = `${name}-missing`;
      const missing = await pageIndexedDB(location.origin, 'write', [{ ...added, database: missingName }]);
      check(missing.written === 0 && missing.errors.length === 1, '缺失数据库未报错');
      check(!(await indexedDB.databases()).some(info => info.name === missingName), '错误创建数据库');
      const wrongOrigin = await pageIndexedDB('https://other.test', 'remove', [numeric]);
      check(wrongOrigin.removed === 0 && wrongOrigin.errors.length === 1, '来源保护失效');
      // 让同一测试库超过读取上限，验证结果不会被误报为完整扫描。
      const reopened = await request(indexedDB.open(name));
      const tx = reopened.transaction('external', 'readwrite');
      const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      for (let index = 0; index < 1005; index++) tx.objectStore('external').put({ index }, `limit-${index}`);
      await done; reopened.close();
      const limited = await pageIndexedDB(location.origin, 'read');
      check(limited.entries.length <= 1000 && limited.errors.some(error => error.includes('达到上限')), '读取上限未报告');
      return { nativeIndexedDB: '通过', checks: 11 };
    } finally { await request(indexedDB.deleteDatabase(name)); }
  });
}
