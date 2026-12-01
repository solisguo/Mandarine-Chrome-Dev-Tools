import { compileHeaderRules, validateProfile } from './core.mjs';

let queue = Promise.resolve();

async function replaceRules(profiles) {
  const rules = compileHeaderRules(profiles);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: existing.map(r => r.id), addRules: rules });
}

async function updateProfile(domain, profile) {
  validateProfile(profile);
  const { headerProfiles = {} } = await chrome.storage.local.get('headerProfiles');
  const next = { ...headerProfiles, [domain]: profile };
  // 先让浏览器校验并安装规则；不接受的字段不显示为“已启用”。
  await replaceRules(next);
  try {
    await chrome.storage.local.set({ headerProfiles: next });
  } catch (error) {
    await replaceRules(headerProfiles);
    throw error;
  }
  return profile;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'saveHeaders') return;
  queue = queue.catch(() => {}).then(() => updateProfile(message.domain, message.profile));
  queue.then(profile => sendResponse({ ok: true, profile }), error => sendResponse({ ok: false, error: error.message }));
  return true;
});

async function reconcile() {
  const { headerProfiles = {} } = await chrome.storage.local.get('headerProfiles');
  await replaceRules(headerProfiles);
}

chrome.runtime.onInstalled.addListener(() => { queue = queue.catch(() => {}).then(reconcile).catch(console.error); });
chrome.runtime.onStartup.addListener(() => { queue = queue.catch(() => {}).then(reconcile).catch(console.error); });
// 请求头可能包含令牌，仅允许扩展自己的可信页面访问配置。
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(console.error);
