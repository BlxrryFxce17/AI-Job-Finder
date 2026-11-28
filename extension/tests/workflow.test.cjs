const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const core = require('../scripts/workflowCore');
const extension = path.join(__dirname, '..');
const script = name => fs.readFileSync(path.join(extension, name), 'utf8');

function environment(html = '') {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { url: 'https://example.invalid/jobs/' + crypto.randomUUID(), runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.chrome = { runtime: { id: crypto.randomUUID(), lastError: null, sendMessage(message, callback) { const response = { success: true, profile: { firstName: crypto.randomUUID(), name: crypto.randomUUID() }, resumeData: {}, learnedRules: [], versions: [] }; callback?.(response); return Promise.resolve(response); } }, storage: { local: { get(keys, cb) { cb?.({}); }, set() {} } } };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 200, height: 40, top: 10, bottom: 50, left: 0, right: 200 });
  for (const name of ['scripts/workflowCore.js', 'scripts/domUtils.js', 'scripts/coverLetterTemplate.js', 'scripts/formAutofill.js', 'scripts/questionsHandler.js', 'scripts/atsOutreach.js', 'scripts/applicationCopilot.js', 'scripts/sidebarUi.js']) w.eval(script(name));
  return dom;
}

test('job identities retain split-view IDs and answer memory never crosses job-specific scopes', () => {
  const first = `https://example.invalid/jobs?currentJobId=${crypto.randomUUID()}&tracking=one`;
  const second = `https://example.invalid/jobs?currentJobId=${crypto.randomUUID()}`;
  assert.notEqual(core.jobKey(first), core.jobKey(second));
  const salary = { fieldKey: 'Expected salary', domain: core.memoryDomain('Expected salary', first) };
  assert.equal(core.memoryMatches(salary, 'Expected salary', first), true);
  assert.equal(core.memoryMatches(salary, 'Expected salary', second), false);
  assert.equal(core.memoryMatches({ fieldKey: 'LinkedIn URL', domain: '*' }, 'LinkedIn profile', first), true);
  assert.equal(core.memoryMatches({ fieldKey: 'Passport', domain: '*' }, 'Passport', first), false);
});

test('unknown or disabled dropdown answers remain unselected; explicit values fill', async () => {
  const dom = environment('<select required><option value="">Select</option><option value="yes" disabled>Yes</option><option value="no">No</option></select>');
  try {
    const select = dom.window.document.querySelector('select');
    await dom.window.selectOptionHumanLike(select, ['unknown']); assert.equal(select.value, '');
    await dom.window.selectOptionHumanLike(select, ['yes']); assert.equal(select.value, '');
    await dom.window.selectOptionHumanLike(select, ['no']); assert.equal(select.value, 'no');
  } finally { dom.window.close(); }
});

test('the workspace mounts once, escapes job text, and never auto-submits the final application', async () => {
  const dom = environment('<form><button type="submit">Submit application</button></form>');
  try {
    const w = dom.window;
    w.extractJobDetails = () => ({ role: '<img src=x onerror=alert(1)>', company: crypto.randomUUID(), description: 'Engineering role', location: 'Remote' });
    w.injectSidebar(); w.injectSidebar();
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(w.document.querySelectorAll('#ai-copilot-sidebar').length, 1);
    assert.equal(w.document.querySelector('#copilot-job-title img'), null);
    assert.equal(w.document.querySelector('#copilot-job-title').textContent, '<img src=x onerror=alert(1)>');
    let submits = 0; w.document.querySelector('form').addEventListener('submit', event => { submits++; event.preventDefault(); });
    await w.goToNextPage(); assert.equal(submits, 0);
    assert.ok(w.document.querySelector('#copilot-tailor'));
  } finally { dom.window.close(); }
});

test('account caches are partitioned even when earlier requests finish after an account switch', async () => {
  const values = {}, context = { crypto: crypto.webcrypto, TextEncoder, console, setTimeout, clearTimeout, fetch: async () => { throw new Error('No network in test'); } };
  context.chrome = { runtime: { onMessage: { addListener() {} }, onInstalled: { addListener() {} } }, contextMenus: { onClicked: { addListener() {} } }, storage: { local: {
    get(keys, cb) { cb(Object.fromEntries(keys.map(key => [key, values[key]]))); },
    set(data, cb) { Object.assign(values, data); cb?.(); }, remove(keys, cb) { keys.forEach(key => delete values[key]); cb?.(); }
  } } };
  vm.createContext(context); vm.runInContext(script('background.js'), context);
  const owner = await context.accountStorage(crypto.randomUUID(), 'https://example.invalid');
  const another = await context.accountStorage(crypto.randomUUID(), 'https://example.invalid');
  owner.set({ ai_copilot_local_profile: { name: crypto.randomUUID() } });
  another.get(['ai_copilot_local_profile'], result => assert.equal(result.ai_copilot_local_profile, undefined));
  assert.ok(Object.keys(values).every(key => key.startsWith('account:')));
});

test('autofill fills saved facts, reports actual filled fields and leaves unmatched choices alone', async () => {
  const dom = environment('<form><label>First name<input id="firstName" name="firstName" required></label><label>Last name<input id="lastName" name="lastName" required></label><label>Country<select name="country" required><option value="">Select</option><option value="other">Other</option></select></label><label><input type="checkbox" name="consent">I consent to marketing</label></form>');
  try {
    const w = dom.window, firstName = crypto.randomUUID().slice(0, 8), lastName = crypto.randomUUID().slice(0, 8);
    w.safeMsg = async () => ({ success: true, profile: { firstName, lastName, country: 'Unmatched country' }, learnedRules: [], resumeData: {} });
    const result = await w.autofillForm();
    assert.equal(w.document.querySelector('#firstName').value, firstName);
    assert.equal(w.document.querySelector('#lastName').value, lastName);
    assert.equal(w.document.querySelector('select').value, '');
    assert.equal(w.document.querySelector('[name=consent]').checked, false);
    assert.equal(result.fieldsFilled, 2);
    assert.equal(w.isAutofilling, false);
  } finally { dom.window.close(); }
});

test('You syncs the saved profile before the optional resume finishes and handles a missing PDF', async () => {
  const dom = environment();
  try {
    const w = dom.window, title = crypto.randomUUID(), name = crypto.randomUUID();
    const field = id => w.document.getElementById(id);
    let finishResume;
    w.injectSidebar();
    w.safeMsg = async ({ action, payload }) => {
      if (action === 'GET_PROFILE') {
        assert.equal(payload.freshOnly, true);
        return { success: true, profile: { firstName: name, title, skills: ['SQL'] } };
      }
      if (action === 'SYNC_CV_FROM_WEB') return new Promise(resolve => { finishResume = resolve; });
      return { success: true };
    };
    field('ai-btn-sync-cv').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(field('prof-firstName').value, name);
    assert.equal(field('prof-title').value, title);
    assert.match(field('ai-profile-sync-status').textContent, /Profile synced/);
    finishResume({ success: true, resumeData: { hasResumePdf: false } });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(field('ai-cv-status-badge').textContent, /No CV/);
  } finally { dom.window.close(); }
});

test('the toolbar opens a working sidebar on an ordinary page after reload without enabling job detection', async () => {
  const dom = environment('<article>A recipe for tomato soup</article><iframe src="about:blank"></iframe>');
  try {
    dom.reconfigure({ url: 'https://example.invalid/recipes/soup' });
    const w = dom.window;
    let receive;
    w.chrome.runtime.onMessage = { addListener(fn) { receive = fn; } };
    w.chrome.storage.onChanged = { addListener() {} };
    w.eval(script('content.js'));
    assert.equal(w.isJobPortal(), false);
    // Reloading an unpacked extension can leave behind nodes without any live listeners.
    w.document.documentElement.insertAdjacentHTML('beforeend', '<div id="ai-copilot-sidebar"></div><div id="ai-copilot-dock-tab"></div>');
    for (let attempt = 0; attempt < 2; attempt++) {
      let opened = false;
      receive({ action: 'OPEN_SIDEBAR' }, {}, response => { opened = response.opened; });
      assert.equal(opened, true);
      assert.equal(w.document.querySelectorAll('#ai-copilot-sidebar').length, 1);
      assert.ok(w.document.querySelector('#ai-copilot-sidebar.open #ai-sb-close-btn'));
      assert.equal(w.isJobPortal(), false);
      w.document.getElementById('ai-sb-close-btn').click();
      assert.equal(w.document.querySelector('#ai-copilot-sidebar.open'), null);
    }
  } finally { dom.window.close(); }
});

test('email and cover-letter generation wait for employer details and discard a previous job response', async () => {
  const dom = environment();
  try {
    const w = dom.window;
    w.injectSidebar();
    const actions = [];
    w.safeMsg = async message => { actions.push(message.action); return { success: true }; };
    w.extractJobDetails = () => ({ company: '', role: '', identityComplete: false });
    await w.draftOutreachEmail();
    await w.generateCoverLetter();
    assert.equal(actions.includes('DRAFT_OUTREACH_EMAIL'), false);
    assert.equal(actions.includes('GENERATE_COVER_LETTER'), false);
    let current = { company: 'Alpha', role: 'Engineer', identityKey: 'alpha', identityComplete: true };
    w.extractJobDetails = () => current;
    let complete;
    w.safeMsg = async message => {
      if (message.action === 'DRAFT_OUTREACH_EMAIL') return new Promise(resolve => { complete = resolve; });
      return { success: true, profile: { name: 'Test Candidate' } };
    };
    const drafting = w.draftOutreachEmail();
    await new Promise(resolve => setTimeout(resolve, 10));
    current = { company: 'Beta', role: 'Scientist', identityKey: 'beta', identityComplete: true };
    complete({ success: true, subject: 'Alpha application', body: 'Hi Alpha Team' });
    await drafting;
    assert.equal(w.document.getElementById('ai-outreach-body').value, '');
  } finally { dom.window.close(); }
});

test('Word paragraph edits save a separate job copy and select it for attachment', async () => {
  const dom = environment('<label>Resume<input type="file" name="resume" id="resume-upload" accept=".docx"></label>');
  try {
    const w = dom.window, saved = [], job = { company: 'Example Employer', role: 'SQL Engineer', description: 'SQL reporting', identityComplete: true };
    w.extractJobDetails = () => job;
    w.DataTransfer = class { constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; } };
    const upload = w.document.getElementById('resume-upload');
    let attachedFiles = [];
    Object.defineProperty(upload, 'files', { get() { return attachedFiles; }, set(value) { attachedFiles = value; } });
    w.safeMsg = async ({ action, payload }) => {
      if (action === 'PREVIEW_RESUME') return { success: true, format: 'docx', fingerprint: 'source', paragraphs: [{ id: '0', text: 'Built SQL dashboards', editable: true }] };
      if (action === 'SAVE_RESUME_VERSION') { saved.push(payload); return { success: true, id: 'word-copy' }; }
      if (action === 'GET_RESUME_VERSION') return { success: true, company: job.company, role: job.role, jobKey: w.CopilotWorkflow.jobKey(w.location.href), format: 'docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', resumeFilename: 'Tailored.docx', resumePdfBase64: 'UEs=' };
      return { success: true, versions: [], resumeData: null };
    };
    w.injectSidebar();
    await new Promise(resolve => setTimeout(resolve, 20));
    w.document.getElementById('copilot-tailor').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const editor = w.document.querySelector('#copilot-resume-lines textarea');
    assert.ok(editor);
    editor.value = 'Built reporting dashboards with SQL';
    w.document.getElementById('copilot-use-resume').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(saved[0].edits[0].text, editor.value);
    assert.equal(w.__copilotSelectedResume.versionId, 'word-copy');
    assert.equal(w.__copilotSelectedResume.resumeFilename, 'Tailored.docx');
    assert.equal(w.document.getElementById('copilot-file-kind').textContent, 'DOCX');
    for (let count = 0; count < 60 && !attachedFiles.length; count++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(attachedFiles[0].name, 'Tailored.docx');
    assert.equal(attachedFiles[0].type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  } finally { dom.window.close(); }
});

test('Word attachment uses the DOCX type and honors a PDF-only upload field', async () => {
  const dom = environment('<input type="file" id="word" accept=".docx"><input type="file" id="pdf" accept=".pdf">');
  try {
    const w = dom.window;
    w.DataTransfer = class {
      constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; }
    };
    const input = w.document.getElementById('word');
    let files;
    Object.defineProperty(input, 'files', { get() { return files; }, set(value) { files = value; } });
    assert.equal(await w.attachDocumentFile(input, 'UEs=', 'Tailored.docx', 'resume'), true);
    assert.equal(files[0].name, 'Tailored.docx');
    assert.equal(files[0].type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(await w.attachDocumentFile(w.document.getElementById('pdf'), 'UEs=', 'Tailored.docx', 'resume'), false);
  } finally { dom.window.close(); }
});
