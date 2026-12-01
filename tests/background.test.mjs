import test from 'node:test';
import assert from 'node:assert/strict';

test('后台规则校验失败不保存；持久化失败恢复原规则；并发更新保留其他站点', async () => {
  const events = {}, state = { profiles: {}, rules: [], failRule: false, failSave: false };
  globalThis.chrome = {
    runtime: { id: 'extension-test', onMessage: { addListener: fn => { events.message = fn; } },
      onInstalled: { addListener: () => {} }, onStartup: { addListener: () => {} } },
    storage: { local: {
      get: async () => ({ headerProfiles: structuredClone(state.profiles) }),
      set: async value => { if (state.failSave) { state.failSave = false; throw new Error('Storage full'); } state.profiles = structuredClone(value.headerProfiles); },
      setAccessLevel: async () => {},
    } },
    declarativeNetRequest: {
      getDynamicRules: async () => structuredClone(state.rules),
      updateDynamicRules: async ({ addRules }) => { if (state.failRule) { state.failRule = false; throw new Error('Unsupported header'); } state.rules = structuredClone(addRules); },
    },
  };
  await import('../extension/background.mjs');
  const profile = name => ({ enabled: true, headers: [{ id: name, name: 'X-Env', value: name, enabled: true }] });
  const save = (domain, next) => new Promise(resolve => events.message({ type: 'saveHeaders', domain, profile: next }, { id: 'extension-test' }, resolve));
  assert.equal((await save('one.test', profile('one'))).ok, true);
  state.failRule = true;
  assert.equal((await save('one.test', profile('bad'))).ok, false);
  assert.equal(state.profiles['one.test'].headers[0].value, 'one');
  state.failSave = true;
  assert.equal((await save('one.test', profile('unpersisted'))).ok, false);
  assert(state.rules.every(rule => rule.action.requestHeaders[0].value === 'one'));
  const responses = await Promise.all([save('two.test', profile('two')), save('three.test', profile('three'))]);
  assert(responses.every(r => r.ok)); assert.equal(Object.keys(state.profiles).length, 3);
  assert.equal(state.rules.length, 6);
  const rejected = events.message({ type: 'saveHeaders', domain: 'outside.test', profile: profile('outside') }, { id: 'other-extension' }, () => assert.fail('外部调用不应被处理'));
  assert.equal(rejected, undefined);
});
