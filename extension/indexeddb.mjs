// 此函数序列化到当前主页面执行；所有辅助函数必须在函数体内。
export async function pageIndexedDB(expectedOrigin, operation, entries = []) {
  const result = { entries: [], written: 0, removed: 0, errors: [] };
  if (location.origin !== expectedOrigin) { result.errors.push('网站已切换，IndexedDB 操作已停止'); return result; }
  const MAX_RECORDS = 1000, MAX_VALUE_BYTES = 262144;
  let scanned = 0, totalBytes = 0;
  const fail = error => error?.message || String(error);
  // 键不局限于字符串：保留数值、日期、二进制和复合键，身份由编码后的键决定。
  function encodeKey(key) {
    if (typeof key === 'string' || typeof key === 'number') return key;
    if (key instanceof Date) return { date: key.toISOString() };
    if (key instanceof ArrayBuffer || ArrayBuffer.isView(key)) {
      const bytes = key instanceof ArrayBuffer ? new Uint8Array(key) : new Uint8Array(key.buffer, key.byteOffset, key.byteLength);
      return { binary: Array.from(bytes) };
    }
    if (Array.isArray(key)) return key.map(encodeKey);
    throw new Error('不支持的 IndexedDB 键');
  }
  function decodeKey(key) {
    if (typeof key === 'string' || typeof key === 'number') return key;
    if (Array.isArray(key)) return key.map(decodeKey);
    if (key && typeof key.date === 'string') return new Date(key.date);
    if (key && Array.isArray(key.binary)) return new Uint8Array(key.binary).buffer;
    throw new Error('无效的 IndexedDB 键');
  }
  // Chrome 注入结果和 session 存储要求可安全序列化；特殊对象明确报告，不悄悄转换成空对象。
  function jsonValue(value, seen = new Set(), depth = 0) {
    if (depth > 50) throw new Error('值嵌套超过 50 层');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (typeof value !== 'object' || seen.has(value) ||
        (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)) {
      throw new Error('值包含非 JSON 类型（如 Blob、Date、Map、BigInt 或循环引用），未读取或修改');
    }
    seen.add(value);
    for (const item of Object.values(value)) jsonValue(item, seen, depth + 1);
    if (Array.isArray(value) && Object.keys(value).length !== value.length) throw new Error('稀疏数组不支持 JSON 编辑');
    seen.delete(value);
  }
  function stringify(value) {
    jsonValue(value);
    const text = JSON.stringify(value);
    if (new TextEncoder().encode(text).length > MAX_VALUE_BYTES) throw new Error('单条值超过 256 KiB，未读取或修改');
    return text;
  }
  function openExisting(name) {
    return new Promise((resolve, reject) => {
      let finished = false;
      const req = indexedDB.open(name);
      const timer = setTimeout(() => { finished = true; reject(new Error('打开数据库超时，请关闭占用连接后重试')); }, 3000);
      req.onupgradeneeded = () => { req.transaction.abort(); };
      req.onerror = () => { clearTimeout(timer); reject(new Error('数据库已不存在或无法打开，不会自动创建')); };
      req.onsuccess = () => {
        clearTimeout(timer);
        if (finished) req.result.close();
        else { req.result.onversionchange = () => req.result.close(); resolve(req.result); }
      };
    });
  }
  async function readStore(db, storeName) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName), rows = [];
      const timer = setTimeout(() => { transaction.abort(); }, 5000);
      let skipped = 0, limited = false;
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (scanned >= MAX_RECORDS || totalBytes >= 4 * 1024 * 1024) { limited = true; return; }
        scanned++;
        try {
          const value = stringify(cursor.value);
          totalBytes += new TextEncoder().encode(value).length;
          if (totalBytes > 4 * 1024 * 1024) { limited = true; return; }
          rows.push({ database: db.name, store: storeName, key: JSON.stringify(encodeKey(cursor.primaryKey)),
            keyPath: store.keyPath, value });
        } catch { skipped++; }
        cursor.continue();
      };
      transaction.oncomplete = () => {
        clearTimeout(timer);
        if (skipped) result.errors.push(`${db.name} / ${storeName}：${skipped} 条非 JSON 或超限记录未读取，原数据保留`);
        if (limited) result.errors.push('IndexedDB 读取达到上限（1000 条或 4 MiB）；仅当前已读取的条目可选择操作');
        resolve(rows);
      };
      transaction.onabort = () => { clearTimeout(timer); reject(transaction.error || new Error('读取事务已取消或超时')); };
      transaction.onerror = () => {};
    });
  }
  function pathValue(value, keyPath) {
    if (Array.isArray(keyPath)) return keyPath.map(key => pathValue(value, key));
    if (keyPath === '') return value;
    return keyPath.split('.').reduce((current, key) => current?.[key], value);
  }
  async function mutate(db, entry) {
    const key = decodeKey(JSON.parse(entry.key));
    let value;
    if (operation !== 'remove') { value = JSON.parse(entry.value); stringify(value); }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(entry.store, 'readwrite');
      const store = tx.objectStore(entry.store);
      const timer = setTimeout(() => { tx.abort(); }, 5000);
      let reason;
      const abort = error => { reason = error; tx.abort(); };
      try {
        if (JSON.stringify(store.keyPath) !== JSON.stringify(entry.keyPath)) throw new Error('目标仓库 keyPath 不一致，未修改数据');
        if (operation !== 'remove' && store.keyPath !== null && indexedDB.cmp(pathValue(value, store.keyPath), key) !== 0) {
          throw new Error('值中的主键不可改变，请保留原 keyPath 字段');
        }
        const cursorRequest = store.openCursor(key);
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          try {
            if (operation === 'edit' && (!cursor || stringify(cursor.value) !== entry.previousValue)) throw new Error('记录已变化或不存在，请重新读取后编辑');
            if (operation === 'remove') { if (cursor) cursor.delete(); }
            else if (store.keyPath === null) store.put(value, key);
            else store.put(value);
          } catch (error) { abort(error); }
        };
      } catch (error) { abort(error); }
      // 请求成功不等于事务提交成功；唯一索引、配额和事务取消都在这里报告。
      tx.oncomplete = () => { clearTimeout(timer); resolve(); };
      tx.onabort = () => { clearTimeout(timer); reject(reason || tx.error || new Error('事务未提交或超时')); };
      tx.onerror = () => {};
    });
  }
  try {
    if (!['read', 'write', 'edit', 'remove'].includes(operation)) throw new Error('无效的 IndexedDB 操作');
    const databases = await indexedDB.databases();
    if (operation === 'read') {
      for (const info of databases) {
        if (typeof info.name !== 'string') continue;
        let db;
        try {
          db = await openExisting(info.name);
          for (const storeName of db.objectStoreNames) {
            try { result.entries.push(...await readStore(db, storeName)); }
            catch (error) { result.errors.push(`${info.name} / ${storeName}：${fail(error)}`); }
            if (scanned >= MAX_RECORDS || totalBytes >= 4 * 1024 * 1024) break;
          }
        } catch (error) { result.errors.push(`${info.name}：${fail(error)}`); }
        finally { db?.close(); }
        if (scanned >= MAX_RECORDS || totalBytes >= 4 * 1024 * 1024) break;
      }
    } else {
      for (const entry of entries) {
        let db;
        try {
          if (!databases.some(info => info.name === entry.database)) throw new Error('目标数据库不存在，请由网站先创建');
          db = await openExisting(entry.database);
          if (!db.objectStoreNames.contains(entry.store)) throw new Error('目标对象仓库不存在，请由网站先创建');
          await mutate(db, entry);
          if (operation === 'remove') result.removed++; else result.written++;
        } catch (error) { result.errors.push(`${entry.database} / ${entry.store} / ${entry.key}：${fail(error)}`); }
        finally { db?.close(); }
      }
    }
  } catch (error) { result.errors.push(`IndexedDB：${fail(error)}`); }
  if (operation === 'read' && (scanned >= MAX_RECORDS || totalBytes >= 4 * 1024 * 1024) && !result.errors.some(error => error.includes('达到上限'))) {
    result.errors.push('IndexedDB 读取达到上限（1000 条或 4 MiB）；仅当前已读取的条目可选择操作');
  }
  return result;
}
