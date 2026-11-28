const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const User = require('../models/User');
const Profile = require('../models/Profile');
const Versions = require('../models/ResumeVersion');
const tailor = require('../utils/resumeTailoring');
const router = require('../routes/resumeVersionRoutes');
const { createCaptureHandler } = require('../utils/extensionCapture');
const owner = new mongoose.Types.ObjectId();
const email = `${crypto.randomUUID()}@example.invalid`;
const profile = { name: crypto.randomUUID(), phone: '', skills: ['SQL', 'JavaScript'], achievements: ['Delivered an internal reporting tool'], workExperience: [{ title: 'Engineer', company: crypto.randomUUID(), description: 'Built JavaScript dashboards' }], education: [] };
const job = { company: crypto.randomUUID(), role: 'Engineer', jobDescription: 'JavaScript dashboards', url: `https://example.invalid/jobs/${crypto.randomUUID()}` };
User.findOne = filter => ({ select: async () => ({ _id: filter._id }) });
User.findById = id => { assert.equal(String(id), String(owner)); return { select: () => ({ lean: async () => ({ email }) }) }; };
Profile.findOne = filter => { assert.equal(String(filter.userId), String(owner)); return { select: () => ({ lean: async () => profile }) }; };
function invoke(path, method = 'GET', body = {}, query = {}) {
  return new Promise((resolve, reject) => {
    const req = { url: path, originalUrl: path, method, body, query, headers: { authorization: `Bearer ${jwt.sign({ id: String(owner) }, process.env.JWT_SECRET)}` } };
    const res = { statusCode: 200, status(value) { this.statusCode = value; return this; }, set() { return this; }, json(data) { resolve({ status: this.statusCode, data }); } };
    router.handle(req, res, err => reject(err || new Error('Unhandled route')));
  });
}
test('tailoring preserves verified facts, selects valid entries and emits an actual PDF', async () => {
  const before = JSON.stringify(profile), result = tailor.preview(profile, job, email);
  assert.equal(JSON.stringify(profile), before);
  assert.ok(result.lines.some(line => line.text.includes(profile.workExperience[0].description)));
  assert.equal(result.lines.some(line => line.text.includes('Python')), false);
  assert.throws(() => tailor.selectLines(result, [-1]));
  assert.throws(() => tailor.selectLines(result, []));
  assert.equal(tailor.selectLines(result, [0, 0]).length, 1);
  const buffer = await tailor.pdf({ ...result, role: job.role });
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');
  assert.throws(() => tailor.jobKey('javascript:alert(1)'));
});
test('preview and saved copies are scoped to the owner and reject changed source facts', async () => {
  const preview = await invoke('/preview', 'POST', job);
  assert.equal(preview.status, 200);
  assert.equal((await invoke('/', 'POST', { ...job, indices: [0], fingerprint: 'stale' })).status, 409);
  assert.equal((await invoke('/', 'POST', { ...job, indices: [999], fingerprint: preview.data.fingerprint })).status, 400);
  let saved;
  Versions.create = async doc => { assert.equal(String(doc.userId), String(owner)); saved = doc; return { _id: new mongoose.Types.ObjectId() }; };
  const result = await invoke('/', 'POST', { ...job, indices: [0], fingerprint: preview.data.fingerprint });
  assert.equal(result.status, 200); assert.equal(saved.jobKey, job.url); assert.equal(saved.lines.length, 1);
  Versions.findOne = filter => { assert.equal(String(filter.userId), String(owner)); return { select: () => ({ lean: async () => null }) }; };
  assert.equal((await invoke('/' + new mongoose.Types.ObjectId())).status, 404);
  assert.equal((await invoke('/invalid')).status, 404);
});
test('listing versions is restricted to the owner and captured job identity', async () => {
  Versions.find = filter => { assert.equal(String(filter.userId), String(owner)); assert.equal(filter.jobKey, job.url); return { select: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) }; };
  const response = await invoke('/', 'GET', {}, { url: job.url + '?tracking=ignored' });
  assert.deepEqual(response.data.versions, []);
});

test('deleting a version always includes its owner and refuses missing versions', async () => {
  const id = new mongoose.Types.ObjectId();
  Versions.deleteOne = async filter => { assert.equal(String(filter.userId), String(owner)); assert.equal(String(filter._id), String(id)); return { deletedCount: 1 }; };
  assert.equal((await invoke('/' + id, 'DELETE')).status, 200);
  Versions.deleteOne = async () => ({ deletedCount: 0 });
  assert.equal((await invoke('/' + id, 'DELETE')).status, 404);
});

test('capturing a job never resets existing application history or confuses two roles at one employer', async () => {
  let created, response;
  const handler = createCaptureHandler({ Model: {
    async findOne(filter) { assert.equal(filter.userId, String(owner)); assert.equal(filter.applyLink, job.url); return null; },
    async create(value) { created = value; return value; }
  } });
  await handler({ user: { id: String(owner) }, body: job }, { json(value) { response = value; } });
  assert.equal(created.status, 'Found'); assert.equal(created.sentAt, undefined); assert.equal(created.jd, job.jobDescription);
  const existing = { status: 'Replied', role: job.role };
  const repeat = createCaptureHandler({ Model: { findOne: async () => existing, create: async () => assert.fail('Must not recreate a saved job') } });
  await repeat({ user: { id: String(owner) }, body: job }, { json(value) { response = value; } });
  assert.equal(response.job.status, 'Replied');
});
