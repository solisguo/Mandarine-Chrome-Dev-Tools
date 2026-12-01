import { GROUPS, GROUP_LABELS, rowsOf, selectSnapshot, clipboardPayload, withEditedValue, validateProfile } from './core.mjs';
import { makeAPI, isDemo } from './api.mjs';

// HTTP 演示适应普通网页视口；真实扩展保留不依赖初始视口的固定弹窗尺寸。
document.documentElement.classList.toggle('preview', isDemo);

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = { view: 'current', group: 'localStorage', selected: new Set(), query: '', reveal: true,
  current: null, stash: null, profile: { enabled: false, headers: [] }, access: false,
  headerAccess: false, ready: false, busy: false };
let api, toastTimer;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`); svg.append(use); return svg;
}
function iconButton(name, label, callback) {
  const button = node('button', 'icon-button');
  button.title = label; button.setAttribute('aria-label', label);
  button.append(icon(name)); button.addEventListener('click', callback); return button;
}
function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').classList.toggle('error', error); $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4000);
}
function notice(message, error = false) {
  $('#notice').textContent = message; $('#notice').hidden = !message;
  $('#notice').classList.toggle('error', error);
}
async function busy(action) {
  if (state.busy) return;
  state.busy = true; render();
  try { return await action(); }
  catch (error) { toast(error.message, true); }
  finally { state.busy = false; render(); }
}
function source() { return state.view === 'stash' ? state.stash : state.current; }
function visibleRows() {
  const query = state.query.toLowerCase();
  return rowsOf(source()).filter(row => (state.group === 'all' || row.group === state.group) &&
    (!query || row.key.toLowerCase().includes(query) || row.value.toLowerCase().includes(query)));
}
function selectedSnapshot() { return selectSnapshot(source(), state.selected); }
function selectVisible() { state.selected = new Set(visibleRows().map(row => row.id)); }
function changeView(view) {
  if (state.busy) return;
  state.view = view; state.query = ''; $('#search').value = '';
  selectVisible(); render();
  if (view === 'current' && state.group === 'indexedDB' && state.access && !state.current?.data.indexedDB) busy(ensureIndexedDB);
}

function render() {
  $$('.main-tab').forEach(button => {
    const active = button.dataset.view === state.view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  const showStorage = state.view !== 'headers';
  $('#access-panel').hidden = state.view !== 'current' || state.access || !state.ready;
  $('#storage-panel').hidden = !showStorage || (state.view === 'current' && !state.access);
  $('#headers-panel').hidden = showStorage;
  $('#header-dot').hidden = !state.profile.enabled || !state.profile.headers.some(h => h.enabled);
  $('#stash-count').textContent = rowsOf(state.stash).length;
  $('#footer-note').textContent = state.view === 'headers' ? '请求头配置自动保存在本机' : '暂存随浏览器关闭清除';
  $('#refresh').disabled = state.busy || !state.access;
  $('#grant').disabled = state.busy;
  if (showStorage) renderStorage(); else renderHeaders();
}

function renderStorage() {
  $('#storage-panel').dataset.group = state.group;
  const snapshot = source();
  const all = rowsOf(snapshot), visible = visibleRows();
  $$('.group').forEach(button => {
    const group = button.dataset.group;
    button.classList.toggle('active', group === state.group);
    button.querySelector('span').textContent = group === 'indexedDB' && state.view === 'current' && !state.current?.data.indexedDB ? '—' : group === 'all' ? all.length : all.filter(r => r.group === group).length;
    button.disabled = state.busy || !state.ready;
  });
  $('.group.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#reveal').setAttribute('aria-pressed', String(state.reveal));
  $('#reveal').title = state.reveal ? '隐藏值' : '显示值';
  $('#reveal').setAttribute('aria-label', $('#reveal').title);
  const selected = all.filter(row => state.selected.has(row.id));
  $('#selected-count').textContent = selected.length;
  $('#clear-selection').hidden = selected.length === 0;
  $('#row-count').textContent = `${visible.length} 个条目`;
  $('#select-all').checked = visible.length > 0 && visible.every(row => state.selected.has(row.id));
  $('#select-all').indeterminate = visible.some(row => state.selected.has(row.id)) && !$('#select-all').checked;
  $('#select-all').disabled = state.busy || !visible.length;
  $('#storage-rows').replaceChildren(...visible.map(row => {
    const tr = node('tr', state.selected.has(row.id) ? 'selected' : '');
    const checkCell = node('td', 'check-cell');
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', `选择 ${GROUP_LABELS[row.group]} ${row.key}`);
    checkbox.checked = state.selected.has(row.id); checkbox.disabled = state.busy;
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.selected.add(row.id); else state.selected.delete(row.id); renderStorage();
    }); checkCell.append(checkbox);
    const keyCell = node('td'); const key = node('button', 'key-button', row.key || '（空键名）');
    key.title = `查看 ${row.key || '空键名'} 的完整内容`;
    key.addEventListener('click', () => showDetail(row)); keyCell.append(key);
    const valueCell = node('td');
    const value = node('span', `value${state.reveal ? '' : ' masked'}`, state.reveal ? (row.value || '（空字符串）') : '••••••••');
    valueCell.append(value);
    const typeCell = node('td', 'type-cell'); typeCell.append(node('span', 'type-tag', GROUP_LABELS[row.group]));
    const action = node('td', 'row-action');
    action.append(iconButton('edit', `编辑 ${row.key}`, () => editDialog(row)), iconButton('copy', `复制 ${row.key} 的值`, () => copyText(row.value, '已复制条目值')));
    tr.append(checkCell, keyCell, valueCell, typeCell, action); return tr;
  }));
  $('#storage-empty').hidden = visible.length > 0;
  if (state.view === 'stash' && !state.stash) {
    $('#empty-title').textContent = '暂存箱还空着';
    $('#empty-copy').textContent = '先在“网站存储”中勾选条目，再点击“暂存所选”。';
  } else {
    $('#empty-title').textContent = state.query ? '没有匹配的条目' : '这里还没有存储';
    $('#empty-copy').textContent = state.query ? '试试其他键名或值。' : '当前分组没有可用数据。';
  }
  $('#stage').hidden = state.view === 'stash'; $('#apply').hidden = state.view !== 'stash';
  $('#stage').disabled = !selected.length || state.busy;
  $('#apply').disabled = !selected.length || state.busy || !state.access;
  $('#apply').title = !state.access ? '请先到网站存储中授权并读取目标网站' : '预览并写入所选存储';
  $('#remove-selected').hidden = state.view !== 'current';
  $('#remove-selected').disabled = !selected.length || state.busy || !state.access;
  $('#copy').disabled = !selected.length || state.busy;
  $('#clear-selection').disabled = state.busy;
  const stashRows = rowsOf(state.stash);
  $('#stash-summary').textContent = state.stash
    ? `${new URL(state.stash.origin).hostname} · 已暂存 ${stashRows.length} 项` : '暂存后，切换网站即可按需写入。';
  $('#open-stash').disabled = !state.stash || state.busy;
  $('#transfer-strip').hidden = state.view === 'stash';
  $('#stash-source').hidden = state.view !== 'stash' || !state.stash;
  if (state.stash && state.view === 'stash') {
    const strip = $('#stash-source');
    strip.replaceChildren(node('span', '', '来源'), node('strong', '', new URL(state.stash.origin).hostname),
      node('span', '', new Date(state.stash.capturedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })));
    const clear = node('button', 'text-button', '清空暂存');
    clear.disabled = state.busy;
    clear.addEventListener('click', () => confirmDialog('清空暂存箱', '清除这份暂存后，将无法继续用它写入其他网站。', '清空暂存', async () => {
      await busy(async () => { await api.clearStash(); state.stash = null; state.selected.clear(); toast('暂存已清空'); });
    })); strip.append(clear);
  }
}

function switchButton(label, enabled, callback) {
  const button = node('button', 'switch');
  button.setAttribute('role', 'switch'); button.setAttribute('aria-checked', String(enabled));
  button.setAttribute('aria-label', label); button.disabled = state.busy; button.append(node('span'));
  button.addEventListener('click', callback); return button;
}
function renderHeaders() {
  const profile = state.profile;
  const master = $('#headers-master'); master.setAttribute('aria-checked', String(profile.enabled));
  master.disabled = state.busy || !state.ready;
  $('#header-scope').textContent = api?.url ? `${api.url.hostname} 及其子域发出的请求，包含跨域 API 请求。` : '请在普通网页打开此扩展。';
  const active = profile.enabled ? profile.headers.filter(h => h.enabled).length : 0;
  $('#headers-summary').textContent = active ? `${active} 条规则已启用，同名请求头将被覆盖。` : '新增字段，或覆盖请求中已有的同名字段。';
  $('#headers-state').textContent = state.busy ? '正在保存…' : '更改后自动保存';
  $('#add-header').disabled = state.busy || !state.ready;
  const rows = profile.headers.map(header => {
    const row = node('div', 'header-row');
    row.append(switchButton(`启用请求头 ${header.name}`, header.enabled, () => saveProfile({
      ...profile, headers: profile.headers.map(h => h.id === header.id ? { ...h, enabled: !h.enabled } : h),
    })));
    const content = node('div', 'header-info');
    content.append(node('div', 'header-name', header.name),
      node('div', 'header-value', /authorization|cookie|token|key|secret/i.test(header.name) ? '••••••••' : (header.value || '（空值）')));
    row.append(content,
      iconButton('edit', `编辑请求头 ${header.name}`, () => headerDialog(header)),
      iconButton('trash', `删除请求头 ${header.name}`, () => confirmDialog('删除请求头', `删除 ${header.name} 后，此字段将恢复为网站原始请求值。`, '删除', () => saveProfile({
        ...profile, headers: profile.headers.filter(h => h.id !== header.id),
      }))));
    row.querySelectorAll('button').forEach(b => { b.disabled = state.busy; });
    return row;
  });
  if (!rows.length) {
    const empty = node('div', 'empty compact');
    empty.append(node('h2', '', '给请求加一点配置'), node('p', '', '例如 X-Environment、Authorization 或自定义调试字段。'));
    rows.push(empty);
  }
  $('#header-list').replaceChildren(...rows);
}

function openDialog(markup) { $('#dialog-body').innerHTML = markup; $('#dialog').showModal(); }
function confirmDialog(title, description, actionLabel, action) {
  openDialog('<h2></h2><p class="description"></p><div class="dialog-actions"><button class="button secondary" data-cancel>取消</button><button class="button primary" data-confirm></button></div>');
  $('#dialog h2').textContent = title; $('#dialog .description').textContent = description;
  $('#dialog [data-confirm]').textContent = actionLabel;
  $('#dialog [data-cancel]').onclick = () => $('#dialog').close();
  $('#dialog [data-confirm]').onclick = () => { $('#dialog').close(); action(); };
}
async function copyText(text, message = '已复制到剪贴板') {
  try { await navigator.clipboard.writeText(text); toast(message); }
  catch { toast('剪贴板写入失败，请检查浏览器权限', true); }
}
function showDetail(row) {
  openDialog('<h2></h2><p class="detail-group"></p><pre></pre><div class="dialog-actions"><button class="button secondary" data-close>关闭</button><button class="button secondary" data-edit>编辑值</button><button class="button primary" data-copy>复制值</button></div>');
  $('#dialog h2').textContent = row.key || '（空键名）';
  $('#dialog .detail-group').textContent = row.group === 'cookies'
    ? `Cookie · ${row.entry.domain}${row.entry.path}${row.entry.httpOnly ? ' · HttpOnly' : ''}${row.entry.secure ? ' · Secure' : ''}${row.entry.partitionKey ? ' · Partitioned' : ''}` : row.group;
  $('#dialog pre').textContent = row.value;
  $('#dialog [data-close]').onclick = () => $('#dialog').close();
  $('#dialog [data-edit]').onclick = () => { $('#dialog').close(); editDialog(row); };
  $('#dialog [data-copy]').onclick = () => copyText(row.value, '已复制条目值');
}

function editDialog(row) {
  if (state.busy) return;
  const view = state.view;
  openDialog('<h2>编辑存储值</h2><p class="description" id="edit-scope"></p><form id="entry-form"><label class="field">键名<input id="entry-key" readonly></label><label class="field">值<textarea id="entry-value" rows="8" spellcheck="false"></textarea></label><p class="field-error" role="alert"></p><div class="dialog-actions"><button type="button" class="button secondary" data-cancel>取消</button><button type="submit" class="button primary">保存修改</button></div></form>');
  $('#edit-scope').textContent = view === 'stash' ? '仅修改暂存副本，不改变来源网站；键名与属性保持不变。' : `保存到 ${api.url.origin}；键名与安全属性保持不变。`;
  if (row.group === 'indexedDB') $('#edit-scope').textContent += ' IndexedDB 使用 JSON，主键字段不可更改。';
  $('#entry-key').value = row.key; $('#entry-value').value = row.value;
  $('#dialog [data-cancel]').onclick = () => $('#dialog').close();
  $('#entry-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (state.busy) return;
    const value = $('#entry-value').value;
    const controls = [...$('#entry-form').querySelectorAll('button,textarea')];
    controls.forEach(control => { control.disabled = true; });
    let saved = false;
    await busy(async () => {
      try {
        if (view === 'stash') {
          const next = withEditedValue(state.stash, row.id, value);
          await api.setStash(next); state.stash = next;
        } else {
          const next = withEditedValue(state.current, row.id, value);
          await api.edit(row, rowsOf(next).find(item => item.id === row.id).value);
          // 写入已经完成；重新读取失败时仍保留明确的保存结果。
          state.current = next;
        }
        saved = true; toast(view === 'stash' ? '暂存条目已更新' : '网站条目已更新');
      } catch (error) { $('#entry-form .field-error').textContent = error.message; }
    });
    if (saved) $('#dialog').close();
    else controls.forEach(control => { control.disabled = false; });
  });
  $('#entry-value').focus();
}

async function saveProfile(next) {
  if (state.busy) return;
  try { validateProfile(next); } catch (error) { toast(error.message, true); return; }
  if (next.enabled && next.headers.some(h => h.enabled) && !state.headerAccess) {
    try {
      const granted = await api.grantHeaders();
      if (!granted) { toast('未获得请求头修改所需的网站访问权限', true); return; }
      state.headerAccess = true;
    } catch (error) { toast(error.message, true); return; }
  }
  await busy(async () => { state.profile = await api.saveHeaders(next); toast('请求头配置已保存'); });
}
function headerDialog(existing) {
  openDialog('<h2></h2><p>设置同名字段会覆盖原值，不存在的字段会自动添加。</p><form id="header-form"><label class="field">请求头名称<input id="header-name" placeholder="X-Environment" autocomplete="off" required maxlength="256"></label><label class="field">请求头值<input id="header-value" placeholder="staging" autocomplete="off" maxlength="8192"></label><p class="field-error" role="alert"></p><div class="dialog-actions"><button class="button secondary" type="button" data-cancel>取消</button><button class="button primary" type="submit">保存请求头</button></div></form>');
  $('#dialog h2').textContent = existing ? '编辑请求头' : '添加请求头';
  $('#header-name').value = existing?.name ?? ''; $('#header-value').value = existing?.value ?? '';
  $('#dialog [data-cancel]').onclick = () => $('#dialog').close();
  $('#header-form').addEventListener('submit', event => {
    event.preventDefault();
    const header = { id: existing?.id ?? crypto.randomUUID(), name: $('#header-name').value.trim(),
      value: $('#header-value').value, enabled: existing?.enabled ?? true };
    const headers = existing ? state.profile.headers.map(h => h.id === existing.id ? header : h) : [...state.profile.headers, header];
    const next = { ...state.profile, headers };
    try { validateProfile(next); } catch (error) { $('#dialog .field-error').textContent = error.message; return; }
    $('#dialog').close(); saveProfile(next);
  });
  $('#header-name').focus();
}

async function ensureIndexedDB() {
  if (state.view !== 'current' || !state.access || state.current?.data.indexedDB) return;
  const result = await api.readIndexedDB();
  state.current.data.indexedDB = result.entries;
  state.current.errors = [...(state.current.errors ?? []), ...result.errors];
  notice(state.current.errors.join('；'), Boolean(result.errors.length));
  selectVisible();
}
async function readCurrent() {
  state.current = await api.read();
  if (state.group === 'indexedDB') await ensureIndexedDB();
  notice(state.current.errors?.join('；') ?? '');
  if (state.view === 'current') selectVisible();
}
function removeSelected() {
  if (state.busy || state.view !== 'current' || !state.access || !state.selected.size) return;
  const snapshot = selectedSnapshot();
  const summary = GROUPS.filter(group => snapshot.data[group]?.length)
    .map(group => `${GROUP_LABELS[group]} ${snapshot.data[group].length} 项`).join('、');
  confirmDialog('清空所选存储', `网站：${api.url.origin}。将删除 ${summary}，保留未勾选的数据。此操作无法撤销，可能使网站退出登录。`, '确认清空', () => busy(async () => {
    const result = await api.remove(snapshot);
    // 先展示删除结果，重新读取失败时仍保留已经发生的操作与逐项错误。
    const message = result.errors.length
      ? `已清空 ${result.removed} 项；${result.errors.join('；')}` : `已清空 ${result.removed} 项`;
    notice(message, Boolean(result.errors.length));
    toast(message, Boolean(result.errors.length));
    try { await readCurrent(); }
    finally { notice(message, Boolean(result.errors.length)); }
  }));
  $('#dialog [data-confirm]').classList.add('danger');
}

async function writeStash() {
  if (!state.access) { toast('请先授权并读取目标网站', true); return; }
  const snapshot = selectedSnapshot();
  const currentRows = rowsOf(state.current);
  const incoming = rowsOf(snapshot);
  const conflicts = incoming.filter(row => currentRows.some(target => target.group === row.group && target.key === row.key &&
    (row.group !== 'cookies' || (target.entry.path === row.entry.path && target.entry.domain.replace(/^\./, '') === api.url.hostname)))).length;
  openDialog('<h2>写入当前网站</h2><div class="dialog-summary"><p id="write-from"></p><p id="write-to"></p></div><p id="write-summary"></p><p>仅覆盖所选的同名键，保留其他数据。跨域 Cookie 保留安全属性；IndexedDB 仅写入目标已有的同名数据库与仓库，不创建或修改结构。</p><div class="dialog-actions"><button class="button secondary" data-cancel>取消</button><button class="button primary" data-confirm>确认写入</button></div>');
  $('#write-from').textContent = `来源：${snapshot.origin}`;
  $('#write-to').textContent = `目标：${api.url.origin}`;
  $('#write-summary').textContent = `准备写入 ${incoming.length} 项，检测到 ${conflicts} 个可能覆盖的同名条目。`;
  $('#dialog [data-cancel]').onclick = () => $('#dialog').close();
  $('#dialog [data-confirm]').onclick = () => {
    $('#dialog').close();
    busy(async () => {
      const result = await api.write(snapshot);
      await readCurrent();
      if (result.errors.length) notice(`已写入 ${result.written} 项；${result.errors.join('；')}`, true);
      toast(result.errors.length ? `已写入 ${result.written} 项，${result.errors.length} 处失败，详见上方` : `已写入 ${result.written} 项；刷新目标网页后生效`, Boolean(result.errors.length));
    });
  };
}

$$('.main-tab').forEach(button => button.addEventListener('click', () => changeView(button.dataset.view)));
$$('.group').forEach(button => button.addEventListener('click', () => {
  if (state.busy || !state.ready) return;
  state.group = button.dataset.group; selectVisible();
  busy(async () => {
    if (state.group === 'indexedDB') await ensureIndexedDB();
    try { await api.saveStorageGroup(state.group); }
    catch (error) { toast(`分组记忆保存失败：${error.message}`, true); }
  });
}));
$('#search').addEventListener('input', event => { state.query = event.target.value; selectVisible(); renderStorage(); });
$('#select-all').addEventListener('change', event => {
  for (const row of visibleRows()) {
    if (event.target.checked) state.selected.add(row.id); else state.selected.delete(row.id);
  } renderStorage();
});
$('#clear-selection').addEventListener('click', () => { state.selected.clear(); renderStorage(); });
$('#reveal').addEventListener('click', () => { state.reveal = !state.reveal; renderStorage(); });
$('#copy').addEventListener('click', () => copyText(JSON.stringify(clipboardPayload(selectedSnapshot()), null, 2), '已复制所选存储的 JSON'));
$('#open-stash').addEventListener('click', () => changeView('stash'));
$('#stage').addEventListener('click', () => {
  const stash = selectedSnapshot();
  const save = () => busy(async () => { await api.setStash(stash); state.stash = stash; toast(`已暂存 ${rowsOf(stash).length} 项，可以切换网站了`); });
  if (state.stash) confirmDialog('替换暂存内容', '暂存箱保留一份快照，继续操作将替换上一份。', '替换暂存', save); else save();
});
$('#apply').addEventListener('click', writeStash);
$('#remove-selected').addEventListener('click', removeSelected);
$('#refresh').addEventListener('click', () => busy(async () => { await readCurrent(); toast('网站存储已更新'); }));
$('#grant').addEventListener('click', async () => {
  try {
    if (await api.grantAccess()) await busy(async () => { state.access = true; state.headerAccess = true; await readCurrent(); });
    else toast('尚未获得自动读取所需的网站访问权限');
  } catch (error) { toast(error.message, true); }
});
$('#headers-master').addEventListener('click', () => saveProfile({ ...state.profile, enabled: !state.profile.enabled }));
$('#add-header').addEventListener('click', () => headerDialog());
$('#help').addEventListener('click', () => {
  openDialog('<h2>更轻松地切换调试环境</h2><ol class="help-list"><li>选择全部、Local、Session、Cookies 或 IndexedDB；IndexedDB 点击后读取。</li><li>勾选条目，复制 JSON 或暂存所选。</li><li>打开目标网站，在暂存箱中预览并写入。</li><li>请求头中添加或编辑字段，通过逐条开关和总开关控制。</li></ol><p>暂存仅在当前浏览器会话有效；请求头配置会持久保存在本机。受浏览器保护的页面和 Chrome 扩展商店无法读取。</p><p>Cookie 或令牌复制后，网站服务端仍可能拒绝登录。请求头仅修改后续网络请求，不改变网站自身的安全策略。</p><div class="dialog-actions"><button class="button primary" data-close>知道了</button></div>');
  $('#dialog [data-close]').onclick = () => $('#dialog').close();
});

async function init() {
  $('#demo-badge').hidden = !isDemo;
  try {
    const manifest = isDemo ? await (await fetch('manifest.json')).json() : chrome.runtime.getManifest();
    $('#version').textContent = `v${manifest.version}`;
    api = await makeAPI(); const url = await api.init();
    $('#site-host').textContent = url.hostname; $('#site-host').title = url.origin;
    const [access, stash, profile, headerAccess] = await Promise.all([api.hasAccess(), api.getStash(), api.getHeaders(), api.hasHeaderAccess()]);
    try { state.group = await api.getStorageGroup(); }
    catch (error) { toast(`分组记忆读取失败，使用 Local：${error.message}`, true); }
    Object.assign(state, { access, stash, profile, headerAccess, ready: true });
    if (access) await readCurrent();
  } catch (error) { $('#site-host').textContent = '此页面暂不可用'; notice(error.message, true); }
  render();
}
window.addEventListener('resize', () => $('.group.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
$('#dialog').addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
init();
