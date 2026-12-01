import { GROUPS, entryId, withEditedValue, validateProfile, rowsOf } from './core.mjs';

// 仅供本地 HTTP 预览；扩展包不包含此文件，不访问真实网站或浏览器存储。
export class DemoAPI {
  async init() {
    this.url = new URL(new URLSearchParams(location.search).get('target') === '1'
      ? 'https://staging.coconut.dev' : 'https://app.coconut.dev');
    this.snapshot = {
      format: 'mandarine-storage', version: 1, origin: this.url.origin, capturedAt: new Date().toISOString(),
      data: {
        localStorage: [
          { key: 'access_token', value: 'eyJhbGciOiJIUzI1NiJ9.demo-token' },
          { key: 'user_profile', value: '{"name":"Guo","role":"developer"}' },
          { key: 'theme', value: 'light' },
          { key: 'language', value: 'zh-CN' },
          { key: 'workspace_id', value: 'coconut-design' },
        ],
        sessionStorage: [{ key: 'redirect_path', value: '/dashboard' }, { key: 'active_project', value: 'mandarine-dev-tools' }],
        cookies: [
          { name: 'session_id', value: 'demo_session_4a82', domain: this.url.hostname, path: '/', hostOnly: true, secure: true, httpOnly: true, sameSite: 'lax', session: true },
          { name: 'locale', value: 'zh-CN', domain: this.url.hostname, path: '/', hostOnly: true, secure: true, httpOnly: false, sameSite: 'lax', session: true },
          { name: 'device_id', value: 'demo_device_9b3c', domain: this.url.hostname, path: '/', hostOnly: true, secure: true, httpOnly: false, sameSite: 'lax', session: true },
        ],
      }, errors: [],
    };
    return this.url;
  }
  async hasAccess() { return true; }
  async grantAccess() { return true; }
  async grantHeaders() { return true; }
  async hasHeaderAccess() { return true; }
  async read() { return structuredClone(this.snapshot); }
  async readIndexedDB() {
    this.snapshot.data.indexedDB ??= [{ database: 'mandarine-demo', store: 'preferences', key: '"theme"', keyPath: null, value: '{"color":"orange","compact":true}' }];
    return { entries: structuredClone(this.snapshot.data.indexedDB), errors: [] };
  }
  async edit(row, value) { this.snapshot = withEditedValue(this.snapshot, row.id, value); }
  async remove(snapshot) {
    const selected = new Set(rowsOf(snapshot).map(row => row.id));
    let removed = 0;
    for (const group of GROUPS) {
      if (!this.snapshot.data[group]) continue;
      this.snapshot.data[group] = this.snapshot.data[group].filter(entry => {
        if (!selected.has(entryId(group, entry))) return true;
        removed++; return false;
      });
    }
    return { removed, errors: [] };
  }
  async getStorageGroup() {
    const group = localStorage.getItem(`mandarine-demo-group:${this.url.origin}`);
    return ['all', ...GROUPS].includes(group) ? group : 'localStorage';
  }
  async saveStorageGroup(group) {
    if (!['all', ...GROUPS].includes(group)) throw new Error('无效的存储分组');
    localStorage.setItem(`mandarine-demo-group:${this.url.origin}`, group);
  }
  async getStash() { return JSON.parse(sessionStorage.getItem('mandarine-demo-stash') || 'null'); }
  async setStash(stash) { sessionStorage.setItem('mandarine-demo-stash', JSON.stringify(stash)); }
  async clearStash() { sessionStorage.removeItem('mandarine-demo-stash'); }
  async write(stash) {
    for (const group of Object.keys(stash.data)) {
      const identify = e => entryId(group, e);
      const incoming = stash.data[group];
      if (!incoming.length) continue;
      this.snapshot.data[group] ??= [];
      this.snapshot.data[group] = [...this.snapshot.data[group].filter(e => !incoming.some(i => identify(i) === identify(e))), ...incoming];
    }
    return { written: rowsOf(stash).length, errors: [] };
  }
  async getHeaders() {
    return JSON.parse(sessionStorage.getItem('mandarine-demo-headers') || 'null') ?? {
      enabled: true, headers: [
        { id: 'demo-1', name: 'X-Environment', value: 'staging', enabled: true },
        { id: 'demo-2', name: 'Authorization', value: 'Bearer demo_access_token', enabled: false },
      ],
    };
  }
  async saveHeaders(profile) { validateProfile(profile); sessionStorage.setItem('mandarine-demo-headers', JSON.stringify(profile)); return profile; }
}
