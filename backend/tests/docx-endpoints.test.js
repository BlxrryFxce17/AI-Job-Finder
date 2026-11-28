const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const JSZip = require('jszip');
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const User = require('../models/User');
const Profile = require('../models/Profile');
const Versions = require('../models/ResumeVersion');
const ai = require('../utils/ai');
const word = require('../utils/docxResume');
const router = require('../routes/resumeVersionRoutes');
const { uploadWordSource } = require('../utils/resumeSource');
const owner = String(new mongoose.Types.ObjectId()), id = String(new mongoose.Types.ObjectId());
const job = { company: 'Example Employer', role: 'SQL Engineer', jobDescription: 'SQL reporting tools', url: 'https://example.invalid/jobs/42' };
async function source() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Built SQL dashboards</w:t></w:r></w:p></w:body></w:document>');
  return zip.generateAsync({ type: 'nodebuffer' });
}
function invoke(path, method, body) {
  return new Promise((resolve, reject) => {
    const req = { url: path, originalUrl: path, method, body, headers: { authorization: 'Bearer ' + jwt.sign({ id: owner }, process.env.JWT_SECRET) } };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, set() {}, json(data) { resolve({ status: this.statusCode, data }); } };
    router.handle(req, res, error => reject(error || new Error('Route not found')));
  });
}
test('Word upload, preview, suggestions, save and download retain ownership and detect changed sources', async t => {
  const buffer = await source(), profile = { name: 'Test Candidate', resumeDocx: buffer, resumeDocxFilename: 'Resume.docx' };
  t.mock.method(User, 'findOne', filter => ({ select: async () => ({ _id: filter._id }) }));
  t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => ({ email: 'candidate@example.invalid' }) }) }));
  t.mock.method(Profile, 'findOne', filter => {
    assert.equal(filter.userId, owner);
    return { select: () => ({ lean: async () => profile }) };
  });
  t.mock.method(Profile, 'findOneAndUpdate', async (filter, update) => {
    assert.equal(filter.userId, owner);
    assert.deepEqual(update.$set.resumeDocx, buffer);
    return profile;
  });
  let uploaded;
  await uploadWordSource({ user: { id: owner }, body: { filename: 'Resume.docx', base64: buffer.toString('base64') } }, { json: data => { uploaded = data; } });
  assert.equal(uploaded.resumeData.mimeType, word.MIME);
  const preview = await invoke('/preview', 'POST', job);
  assert.equal(preview.data.format, 'docx');
  assert.equal(preview.data.buffer, undefined);
  t.mock.method(ai, 'callAIWithRetry', async () => ({ text: '{"edits":[{"id":"0","text":"Built reporting dashboards with SQL"}]}' }));
  const suggestions = await invoke('/suggestions', 'POST', { ...job, fingerprint: preview.data.fingerprint });
  assert.equal(suggestions.data.edits[0].id, '0');
  let saved;
  t.mock.method(Versions, 'create', async value => { saved = value; return { _id: id }; });
  await invoke('/', 'POST', { ...job, fingerprint: preview.data.fingerprint, edits: suggestions.data.edits });
  assert.equal(saved.userId, owner);
  assert.equal(saved.format, 'docx');
  assert.match(saved.filename, /SQL_Engineer\.docx$/);
  assert.equal((await word.inspect(saved.docx))[0].text, 'Built reporting dashboards with SQL');
  assert.deepEqual(profile.resumeDocx, buffer);
  t.mock.method(Versions, 'findOne', filter => {
    assert.equal(filter.userId, owner);
    return { select: () => ({ lean: async () => saved }) };
  });
  const download = await invoke('/' + id, 'GET');
  assert.equal(download.data.mimeType, word.MIME);
  assert.deepEqual(Buffer.from(download.data.resumePdfBase64, 'base64'), saved.docx);
  profile.resumeDocx = await word.edit(buffer, [{ id: '0', text: 'Built SQL tools' }]);
  assert.equal((await invoke('/', 'POST', { ...job, fingerprint: preview.data.fingerprint, edits: [] })).status, 409);
});

test('outreach attaches the selected Word bytes and refuses another job or owner', async t => {
  const buffer = await source();
  const email = require('../utils/email');
  const Job = require('../models/Job');
  const user = { _id: owner, email: 'candidate@example.invalid' };
  let sent = 0, selected = true, mail;
  t.mock.method(User, 'findOne', filter => ({ select: async () => ({ _id: filter._id }) }));
  t.mock.method(User, 'findById', async () => user);
  t.mock.method(Profile, 'findOne', async filter => { assert.equal(filter.userId, owner); return { name: 'Test Candidate' }; });
  t.mock.method(Versions, 'findOne', filter => {
    assert.equal(filter.userId, owner); assert.equal(String(filter._id), id);
    return { select: () => ({ lean: async () => selected ? { ...job, jobKey: job.url, format: 'docx', filename: 'Job_Resume.docx', docx: buffer } : null }) };
  });
  t.mock.method(email, 'sendEmailViaAPI', async (_, options) => {
    sent++; mail = options;
    return { threadId: 'test-thread', rfcMessageId: '<test@example.invalid>' };
  });
  t.mock.method(Job.prototype, 'save', async function () { return this; });
  const extension = require('../routes/extensionRoutes');
  const send = company => new Promise((resolve, reject) => {
    const req = { url: '/send-outreach-email', originalUrl: '/send-outreach-email', method: 'POST',
      headers: { authorization: 'Bearer ' + jwt.sign({ id: owner }, process.env.JWT_SECRET) },
      body: { ...job, company, to: 'hiring@example.invalid', subject: 'Application', body: 'My resume is attached.', resumeVersionId: id } };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { resolve({ status: this.statusCode, data }); } };
    extension.handle(req, res, error => reject(error || new Error('Route not found')));
  });
  assert.equal((await send(job.company)).status, 200);
  assert.equal(sent, 1);
  assert.deepEqual(mail.attachments[0].content, buffer);
  assert.equal(mail.attachments[0].contentType, word.MIME);
  assert.equal((await send('Another employer')).status, 409);
  selected = false;
  assert.equal((await send(job.company)).status, 409);
  assert.equal(sent, 1);
});

test('web tailoring resolves tenant-owned job details and binds a Word copy to that JD', async t => {
  const Job = require('../models/Job');
  const jobResume = require('../utils/jobResume');
  const buffer = await source();
  const record = { _id: new mongoose.Types.ObjectId(), id: crypto.randomUUID(), userId: owner,
    company: job.company, role: job.role, jd: job.jobDescription, applyLink: '' };
  t.mock.method(User, 'findOne', filter => ({ select: async () => ({ _id: filter._id }) }));
  t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => ({ email: 'candidate@example.invalid' }) }) }));
  t.mock.method(Profile, 'findOne', () => ({ select: () => ({ lean: async () => ({ resumeDocx: buffer, resumeDocxFilename: 'Master.docx' }) }) }));
  t.mock.method(Job, 'findOne', filter => {
    assert.equal(filter.userId, owner); assert.ok(filter.$or.some(value => value.id === record.id));
    return { lean: async () => record };
  });
  let bound, saved;
  t.mock.method(Versions, 'create', async value => { saved = { ...value, _id: id }; return saved; });
  t.mock.method(Job, 'updateOne', async (filter, update) => {
    assert.equal(filter.userId, owner); assert.equal(filter.jd, record.jd);
    bound = update.$set.resumeVersionId;
    return { matchedCount: 1 };
  });
  const preview = await invoke('/preview', 'POST', { jobId: record.id, company: 'Wrong employer', jobDescription: 'Wrong JD' });
  assert.equal(preview.data.jobDescription, record.jd);
  const result = await invoke('/', 'POST', { jobId: record.id, fingerprint: preview.data.fingerprint,
    edits: [{ id: '0', text: 'Built reporting tools with SQL' }] });
  assert.equal(result.status, 200);
  assert.equal(saved.company, record.company);
  assert.equal(saved.jobSnapshot, jobResume.contextFingerprint(record));
  assert.equal(bound, id);
  t.mock.method(Versions, 'findOne', filter => {
    assert.equal(filter.userId, owner);
    return { select: () => ({ lean: async () => saved }) };
  });
  const mail = {};
  assert.equal(await jobResume.attachSelectedJobResume(mail, owner, { ...record, resumeVersionId: id }), true);
  assert.deepEqual(mail.attachments[0].content, saved.docx);
  await assert.rejects(jobResume.attachSelectedJobResume({}, owner, { ...record, jd: 'Changed description', resumeVersionId: id }), /no longer matches/);
  t.mock.method(Job, 'findOne', () => ({ lean: async () => null }));
  await assert.rejects(invoke('/preview', 'POST', { jobId: record.id }), /Job not found/);
});
