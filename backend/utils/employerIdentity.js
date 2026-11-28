function employerIdentityIssue(company) {
  const name = String(company || '').trim();
  if (!name || /^(unknown(?: employer| company)?|tech company|company|jobs?|apply(?: now)?|careers?)$/i.test(name)) return 'Employer name is unresolved. Open the official posting and correct the company before outreach.';
  if (/checking (?:your )?browser|before redirecting|just a moment|verify (?:you are|that you are)|access denied|attention required|security (?:check|verification)|enable javascript|cloudflare (?:challenge|verification)|captcha required/i.test(name)) return 'A browser security page was captured instead of the employer. Open the official posting and correct the company before outreach.';
  return '';
}
module.exports = { employerIdentityIssue };
