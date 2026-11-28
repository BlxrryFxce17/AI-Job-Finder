const User = require('../models/User');

function currentIssue(user) {
  return user && user.gmailReadIssueClient === process.env.GOOGLE_CLIENT_ID ? user.gmailReadIssue || '' : '';
}

function classify(error) {
  const body = error.response?.data?.error;
  if (body === 'invalid_grant' || /\binvalid_grant\b/i.test(error.message)) return 'invalid_grant';
  if (body?.details?.some(item => item.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
      /insufficient (?:authentication )?scopes?|insufficientPermissions/i.test(error.message) ||
      body?.errors?.some(item => item.reason === 'insufficientPermissions')) return 'missing_read_scope';
  return '';
}

async function recordIssue(user, error) {
  const issue = classify(error);
  if (!issue) return '';
  // A late failure from before a reconnect must not disable the replacement grant.
  await User.updateOne({ _id: user._id, googleRefreshToken: user.googleRefreshToken,
    googleTokenExpiry: user.googleTokenExpiry || { $in: [0, null] } },
    { $set: { gmailReadIssue: issue, gmailReadIssueClient: process.env.GOOGLE_CLIENT_ID } });
  return issue;
}

function afterConsent(user, tokens) {
  const scopes = tokens.scope?.split(/\s+/);
  const mayRead = scopes?.some(scope => ['https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.modify', 'https://mail.google.com/'].includes(scope));
  if (scopes && !mayRead) user.gmailReadIssue = 'missing_read_scope';
  else if (tokens.refresh_token || (mayRead && currentIssue(user) === 'missing_read_scope')) user.gmailReadIssue = '';
  else return;
  user.gmailReadIssueClient = process.env.GOOGLE_CLIENT_ID;
}

module.exports = { currentIssue, classify, recordIssue, afterConsent };
