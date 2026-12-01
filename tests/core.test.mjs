import test from 'node:test';
import assert from 'node:assert/strict';
import { rowsOf, entryId, selectSnapshot, clipboardPayload, assertSnapshot, cookieDetails, validateProfile, compileHeaderRules } from '../extension/core.mjs';

const cookie = { name: 'session', value: 'demo', domain: '.source.test', path: '/api', hostOnly: false,
  secure: true, httpOnly: true, sameSite: 'lax', expirationDate: 4000000000 };
const snapshot = () => ({ format: 'mandarine-storage', version: 1, origin: 'https://source.test', capturedAt: '2026-12-01T00:00:00Z',
  data: { localStorage: [{ key: '__proto__', value: 'safe-string' }, { key: 'empty', value: '' }],
    sessionStorage: [{ key: 'tab', value: 'one' }], cookies: [cookie, { ...cookie, path: '/' }] } });
const header = (overrides = {}) => ({ id: 'test', name: 'X-Environment', value: 'dev', enabled: true, ...overrides });

test('分组选择仅包含指定条目，保留空字符串与特殊键', () => {
  const original = snapshot();
  const rows = rowsOf(original);
  const filtered = selectSnapshot(original, [rows[0].id, rows[2].id, rows[4].id]);
  assert.deepEqual(filtered.data.localStorage, [original.data.localStorage[0]]);
  assert.deepEqual(filtered.data.sessionStorage, original.data.sessionStorage);
  assert.equal(filtered.data.cookies[0].path, '/');
  assert.equal(rowsOf(original).length, 5);
  assert.equal(rowsOf(filtered).length, 3);
});
test('Cookie 身份区分域、路径和分区，避免同名条目被合并', () => {
  const cookies = [cookie, { ...cookie, path: '/' }, { ...cookie, domain: 'source.test' },
    { ...cookie, partitionKey: { topLevelSite: 'https://source.test' } }];
  assert.equal(new Set(cookies.map(c => entryId('cookies', c))).size, 4);
});
test('仅复制 Local Storage 输出纯键值 JSON，不带元信息且保留特殊键和空值', () => {
  const source = snapshot();
  const selected = selectSnapshot(source, rowsOf(source).filter(row => row.group === 'localStorage').map(row => row.id));
  const result = JSON.parse(JSON.stringify(clipboardPayload(selected)));
  assert.deepEqual(Object.keys(result), ['__proto__', 'empty']);
  assert.equal(result.__proto__, 'safe-string');
  assert.equal(result.empty, '');
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.equal(rowsOf(source).length, 5);
});
test('仅复制 Session Storage 或勾选部分 Local 条目时，仅输出对应键值', () => {
  const source = snapshot(), rows = rowsOf(source);
  assert.deepEqual(clipboardPayload(selectSnapshot(source, [rows[2].id])), { tab: 'one' });
  assert.deepEqual(clipboardPayload(selectSnapshot(source, [rows[1].id])), { empty: '' });
});
test('仅复制 Cookies 输出条目数组，保留同名不同路径与 HttpOnly 属性', () => {
  const source = snapshot();
  const selected = selectSnapshot(source, rowsOf(source).filter(row => row.group === 'cookies').map(row => row.id));
  const result = clipboardPayload(selected);
  assert.equal(result.length, 2);
  assert.equal(result[0].name, result[1].name);
  assert.notEqual(result[0].path, result[1].path);
  assert.equal(result[0].httpOnly, true);
});
test('混合复制保留分组快照，纯键值复制不改变暂存格式', () => {
  const source = snapshot();
  const selected = selectSnapshot(source, rowsOf(source).map(row => row.id));
  assert.equal(clipboardPayload(selected), selected);
  assert.equal(assertSnapshot(selected).format, 'mandarine-storage');
});
test('快照边界拒绝不受支持的格式、来源、类型和 Cookie 路径', () => {
  assert.equal(assertSnapshot(snapshot()).version, 1);
  assert.throws(() => assertSnapshot({ ...snapshot(), version: 2 }));
  assert.throws(() => assertSnapshot({ ...snapshot(), origin: 'file:///tmp/test' }));
  const broken = snapshot(); broken.data.localStorage[0].value = null;
  assert.throws(() => assertSnapshot(broken));
  const badCookie = snapshot(); badCookie.data.cookies[0] = { ...cookie, path: 'api' };
  assert.throws(() => assertSnapshot(badCookie));
});
test('跨域 Cookie 改为目标主机，保留安全属性、路径与有效期', () => {
  const details = cookieDetails(cookie, 'https://source.test', 'https://target.test:8443', 'store-2', undefined, 1000);
  assert.equal(details.url, 'https://target.test:8443/api');
  assert.equal(details.storeId, 'store-2');
  assert.equal(details.domain, undefined);
  assert.equal(details.path, '/api'); assert.equal(details.httpOnly, true);
  assert.equal(details.secure, true); assert.equal(details.sameSite, 'lax');
  assert.equal(details.expirationDate, cookie.expirationDate);
});
test('同主机 Cookie 保留 Domain，host-only Cookie 不变为父域 Cookie', () => {
  assert.equal(cookieDetails(cookie, 'https://source.test', 'https://source.test', '0').domain, '.source.test');
  assert.equal(cookieDetails({ ...cookie, hostOnly: true }, 'https://source.test', 'https://source.test', '0').domain, undefined);
});
test('Secure 与过期 Cookie 不被静默降级或复活', () => {
  assert.throws(() => cookieDetails(cookie, 'https://source.test', 'http://target.test', '0'), /HTTPS/);
  assert.throws(() => cookieDetails({ ...cookie, expirationDate: 10 }, 'https://source.test', 'https://target.test', '0', undefined, 1000), /过期/);
});
test('Partitioned Cookie 使用目标分区，没有分区时明确失败', () => {
  const source = { ...cookie, partitionKey: { topLevelSite: 'https://source.test' } };
  const target = { topLevelSite: 'https://target.test', hasCrossSiteAncestor: false };
  assert.deepEqual(cookieDetails(source, 'https://source.test', 'https://target.test', '0', target).partitionKey, target);
  assert.throws(() => cookieDetails(source, 'https://source.test', 'https://target.test', '0'), /分区/);
});
test('请求头开关实际决定规则，关闭总开关移除全部规则', () => {
  assert.deepEqual(compileHeaderRules({ 'source.test': { enabled: false, headers: [header()] } }), []);
  assert.deepEqual(compileHeaderRules({ 'source.test': { enabled: true, headers: [header({ enabled: false })] } }), []);
  const rules = compileHeaderRules({ 'source.test': { enabled: true, headers: [header(), header({ name: 'Authorization', id: '2', enabled: false })] } });
  assert.equal(rules.length, 2);
  assert.deepEqual(rules[0].action.requestHeaders, [{ header: 'X-Environment', value: 'dev', operation: 'set' }]);
});
test('请求头作用域区分发起网站与主文档目标，覆盖跨域资源而非全局改写', () => {
  const [resources, document] = compileHeaderRules({ 'app.source.test': { enabled: true, headers: [header()] } });
  assert.deepEqual(resources.condition, { initiatorDomains: ['app.source.test'], excludedResourceTypes: ['main_frame'] });
  assert.deepEqual(document.condition, { requestDomains: ['app.source.test'], resourceTypes: ['main_frame'] });
  assert.equal(resources.condition.urlFilter, undefined);
});
test('更具体子域优先，规则编号唯一且输出稳定', () => {
  const profiles = { 'source.test': { enabled: true, headers: [header()] }, 'app.source.test': { enabled: true, headers: [header()] } };
  const rules = compileHeaderRules(profiles);
  assert.equal(new Set(rules.map(r => r.id)).size, 4);
  assert(rules.find(r => r.condition.initiatorDomains?.[0] === 'app.source.test').priority > rules.find(r => r.condition.initiatorDomains?.[0] === 'source.test').priority);
  assert.deepEqual(rules, compileHeaderRules(Object.fromEntries(Object.entries(profiles).reverse())));
});
test('请求头校验阻止重复、CRLF、空名和非法字符', () => {
  for (const headers of [
    [header(), header({ name: 'x-environment', id: '2' })],
    [header({ name: '' })], [header({ name: 'Bad Name' })],
    [header({ value: 'safe\r\nInjected: value' })], [header({ value: '中文' })], [header({ value: '\0' })],
  ]) assert.throws(() => validateProfile({ enabled: true, headers }));
  assert.equal(validateProfile({ enabled: true, headers: [header({ value: '' })] }).headers[0].value, '');
});
test('规则编译拒绝 URL 冒充域名及越界配置', () => {
  for (const domain of ['https://source.test', 'source.test/path', 'source.test:3000', 'source.test?x=1', '']) {
    assert.throws(() => compileHeaderRules({ [domain]: { enabled: true, headers: [header()] } }));
  }
  assert.throws(() => validateProfile({ enabled: true, headers: Array.from({ length: 51 }, (_, i) => header({ name: `X-${i}` })) }));
});

test('编辑副本保留 Cookie 身份、安全属性及未选项，不修改原快照', async () => {
  const { withEditedValue, rowsOf } = await import('../extension/core.mjs');
  const snapshot = { format: 'mandarine-storage', version: 1, origin: 'https://a.test', data: {
    localStorage: [{ key: 'keep', value: 'original' }], sessionStorage: [],
    cookies: [{ name: 'demo', value: 'old', domain: 'a.test', path: '/api', secure: true, httpOnly: true, sameSite: 'strict' }],
  } };
  const row = rowsOf(snapshot).find(item => item.group === 'cookies');
  const next = withEditedValue(snapshot, row.id, '');
  assert.equal(snapshot.data.cookies[0].value, 'old');
  assert.deepEqual(next.data.cookies[0], { ...snapshot.data.cookies[0], value: '' });
  assert.deepEqual(next.data.localStorage, snapshot.data.localStorage);
  assert.throws(() => withEditedValue(snapshot, 'missing', 'x'), /不存在/);
});

test('IndexedDB 身份区分数据库、仓库与主键，兼容旧快照并保留定位信息', async () => {
  const { withEditedValue } = await import('../extension/core.mjs');
  const source = snapshot();
  source.data.indexedDB = [
    { database: 'demo', store: 'settings', key: '1', keyPath: 'id', value: '{"id":1,"enabled":true}' },
    { database: 'demo', store: 'other', key: '1', keyPath: null, value: '"hello"' },
  ];
  assertSnapshot(source);
  const rows = rowsOf(source).filter(row => row.group === 'indexedDB');
  assert.notEqual(rows[0].id, rows[1].id);
  assert.match(rows[0].key, /demo.*settings.*1/);
  const selected = selectSnapshot(source, [rows[0].id]);
  assert.deepEqual(clipboardPayload(selected), source.data.indexedDB.slice(0, 1));
  assert.equal(withEditedValue(source, rows[0].id, '{"id":1,"enabled":false}').data.indexedDB[0].value, '{"id":1,"enabled":false}');
  assert.throws(() => withEditedValue(source, rows[0].id, '{"id":2}'), /主键/);
  assert.throws(() => withEditedValue(source, rows[1].id, 'invalid'), /JSON/);
  const broken = structuredClone(source); broken.data.indexedDB[0].key = 'invalid';
  assert.throws(() => assertSnapshot(broken), /JSON/);
  assertSnapshot(snapshot());
});
