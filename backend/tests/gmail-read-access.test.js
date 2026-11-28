const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { classify, recordIssue, currentIssue, afterConsent } = require('../utils/gmailReadAccess');
const User = require('../models/User');
const { processBounces } = require('../utils/email');

test('only rejected Gmail grants pause scans, scoped to the current account and grant', async t => {
  process.env.GOOGLE_CLIENT_ID = randomUUID();
  const user = { _id: randomUUID(), googleRefreshToken: randomUUID(), googleTokenExpiry: Date.now() };
  t.mock.method(User, 'updateOne', async (filter, update) => {
    assert.deepEqual(filter, { _id: user._id, googleRefreshToken: user.googleRefreshToken, googleTokenExpiry: user.googleTokenExpiry });
    Object.assign(user, update.$set);
  });
  assert.equal(classify(new Error('Rate limit exceeded')), '');
  assert.equal(classify(new Error('Request had insufficient authentication scopes.')), 'missing_read_scope');
  assert.equal(await recordIssue(user, new Error('invalid_grant')), 'invalid_grant');
  assert.equal(await processBounces(user), 'invalid_grant');
  afterConsent(user, { scope: 'https://www.googleapis.com/auth/gmail.send', refresh_token: randomUUID() });
  assert.equal(currentIssue(user), 'missing_read_scope');
  afterConsent(user, { scope: 'https://www.googleapis.com/auth/gmail.readonly', refresh_token: randomUUID() });
  assert.equal(currentIssue(user), '');
});
