const { test } = require('node:test');
const assert = require('node:assert/strict');
const { employerIdentityIssue } = require('../utils/employerIdentity');
test('challenge pages and unresolved employers cannot enter outreach as companies', () => {
  for (const value of ['Checking your browser before redirecting.', 'Just a moment...', 'Access denied', 'Verify you are human', 'Unknown Company', 'Apply', 'Jobs', '']) assert.ok(employerIdentityIssue(value), value);
  for (const value of ['Example Engineering', 'Cloudflare', 'Direct Recruiter / Agency']) {
    assert.equal(employerIdentityIssue(value), '', value);
  }
});
test('preparation rejects invalid identity within the owner scope before profile or recipient work', async () => {
  const Job = require('../models/Job');
  const original = Job.findOne;
  Job.findOne = filter => {
    assert.equal(filter.userId, 'owner');
    return { lean: async () => ({ company: 'Checking your browser before redirecting.' }) };
  };
  try {
    const router = require('../routes/outreachRoutes');
    const handler = router.stack.find(layer => layer.route?.path === '/prepare').route.stack[0].handle;
    let status;
    await handler({ user: { id: 'owner' }, body: { jobId: 'job' } }, {
      status(value) { status = value; return this; },
      json(value) { assert.equal(status, 422); assert.equal(value.code, 'EMPLOYER_UNRESOLVED'); }
    });
  } finally { Job.findOne = original; }
});
