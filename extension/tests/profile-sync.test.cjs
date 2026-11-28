const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { JSDOM } = require('jsdom');

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const web = 'https://ai-job-finder-alpha.vercel.app';
const api = 'https://ai-job-finder-7dr8.onrender.com';

async function popupFixture(status = 200) {
  const token = crypto.randomUUID();
  const saved = { name: crypto.randomUUID() + ' ' + crypto.randomUUID(), title: crypto.randomUUID(), emailUser: crypto.randomUUID() + '@example.invalid', phone: String(crypto.randomInt(10000)), githubToken: crypto.randomUUID() };
  const storage = { ai_job_token: crypto.randomUUID(), ai_job_api_base: 'http://localhost:5000' };
  const tabs = [{ id: 1, active: false, url: 'http://localhost:5173/' }, { id: 2, active: true, url: web + '/profile' }];
  const calls = [];
  let listener;
  const chrome = {
    runtime: {
      onMessage: { addListener(fn) { listener = fn; } }, onInstalled: { addListener() {} },
      sendMessage(msg) { return new Promise(resolve => listener(msg, {}, resolve)); }
    },
    storage: { local: {
      get(keys, cb) { cb(Object.fromEntries(keys.map(key => [key, storage[key]]))); },
      async set(data, cb) { Object.assign(storage, data); cb?.(); },
      async remove(key) { delete storage[key]; }
    } },
    contextMenus: { onClicked: { addListener() {} } },
    tabs: { async query(filter) { return filter.active ? tabs.filter(tab => tab.active) : tabs; } },
    scripting: { async executeScript({ target, func, args }) {
      assert.equal(target.tabId, 2);
      const result = vm.runInNewContext('(' + func.toString() + ')(origin)', { origin: args[0], location: new URL(tabs[1].url), localStorage: { getItem: key => key === 'token' ? token : null } });
      return [{ result }];
    } }
  };
  const worker = vm.createContext({ chrome, crypto: crypto.webcrypto, TextEncoder, URL, AbortController, setTimeout, clearTimeout,
    async fetch(url, options) {
      calls.push(url);
      assert.equal(options.headers.Authorization, 'Bearer ' + token);
      return { ok: status === 200, status, json: async () => status === 200 ? saved : { error: 'Request failed' } };
    }
  });
  vm.runInContext(source('background.js'), worker);
  const account = await worker.accountStorage(token, api);
  account.set({ ai_copilot_local_profile: { fullName: crypto.randomUUID(), phone: crypto.randomUUID() } });
  const dom = new JSDOM(source('popup.html'), { runScripts: 'outside-only' });
  dom.window.chrome = chrome;
  dom.window.eval(source('popup.js'));
  const doc = dom.window.document;
  for (let i = 0; i < 100 && !['Profile synced', 'Sync needed'].includes(doc.getElementById('statusText').textContent); i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  return { dom, doc, calls, saved, storage, chrome, account };
}

test('opening the popup on the dashboard replaces the old session and displays fresh dashboard fields', async () => {
  const { dom, doc, calls, saved, account } = await popupFixture();
  try {
    assert.deepEqual(calls, [api + '/api/profile']);
    assert.equal(doc.querySelector('#statusText').textContent, 'Profile synced');
    assert.equal(doc.querySelector('#profileName').textContent, saved.name);
    assert.equal(doc.querySelector('#profileEmail').textContent, saved.emailUser);
    assert.equal(doc.querySelector('#profileRole').textContent, saved.title);
    assert.equal(doc.querySelector('#profilePhone').textContent, saved.phone);
    account.get(['ai_copilot_local_profile'], result => {
      assert.equal(result.ai_copilot_local_profile.githubToken, undefined);
      assert.equal(result.ai_copilot_local_profile.firstName, saved.name.split(' ')[0]);
    });
  } finally { dom.window.close(); }
});

for (const status of [401, 503]) {
  test('a profile request returning ' + status + ' shows a recovery action and hides the synced card', async () => {
    const { dom, doc, calls } = await popupFixture(status);
    try {
      assert.equal(doc.querySelector('#statusText').textContent, 'Sync needed');
      assert.equal(doc.querySelector('#profileSection').style.display, 'none');
      assert.equal(doc.querySelector('#authSection').style.display, 'block');
      assert.ok(doc.querySelector('#noticeBanner').textContent);
      assert.equal(doc.querySelector('#btnAutoSync').disabled, false);
      assert.equal(calls.length, status === 401 ? 1 : 2);
    } finally { dom.window.close(); }
  });
}

test('toolbar opens an ordinary page in its top frame and opens a workspace for browser pages', async () => {
  for (const url of ['https://example.invalid/article', 'chrome://settings/']) {
    const dom = new JSDOM(source('popup.html'), { runScripts: 'outside-only' });
    const created = [], messages = [];
    const closeWindow = dom.window.close.bind(dom.window);
    dom.window.close = () => {};
    dom.window.chrome = {
      storage: { local: { get(keys, cb) { cb({}); } } },
      runtime: {
        getURL: file => 'chrome-extension://test/' + file,
        sendMessage: async () => ({ success: false, noDashboard: true, error: 'Sign in to sync' })
      },
      tabs: {
        query: async filter => filter.active ? [{ id: 1, url }] : [],
        sendMessage: async (id, msg, options) => { messages.push(options); return { opened: true }; },
        create: async options => created.push(options)
      }
    };
    try {
      dom.window.eval(source('popup.js'));
      await new Promise(resolve => setTimeout(resolve, 10));
      const button = dom.window.document.getElementById('btnOpenSidebarCurrentTab');
      assert.equal(button.closest('#actionsSection'), null);
      button.click();
      await new Promise(resolve => setTimeout(resolve, 10));
      if (url.startsWith('https:')) {
        assert.equal(messages[0].frameId, 0);
        assert.equal(created.length, 0);
      } else {
        assert.equal(created[0].url, 'chrome-extension://test/workspace.html');
      }
    } finally { closeWindow(); }
  }
});
