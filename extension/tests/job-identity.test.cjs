const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');

function page(html, url = 'https://example.invalid/jobs/42') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  dom.window.eval(fs.readFileSync(path.join(__dirname, '../scripts/domUtils.js'), 'utf8'));
  return dom;
}
const posting = (company, title, url) => ({ '@type': 'JobPosting', hiringOrganization: { name: company }, title, url, description: 'Build and maintain useful applications.' });
const schema = nodes => '<script type="application/ld+json">' + JSON.stringify(nodes) + '</script>';

test('generic page headings and URLs never supply fabricated company or role values', () => {
  for (const title of ['Apply', 'Jobs', 'Careers home', 'Application form']) {
    const dom = page('<title>' + title + '</title><h1>' + title + '</h1><header>Acme</header>');
    try {
      const job = dom.window.extractJobDetails();
      assert.equal(job.company, '');
      assert.equal(job.role, '');
      assert.equal(job.identityComplete, false);
    } finally { dom.window.close(); }
  }
});

test('JobPosting metadata beats generic navigation and retains real direct-employer names', () => {
  const dom = page('<title>Apply</title><h1>Apply</h1>' + schema({ '@graph': [posting('Example', 'Engineer – Data Platform')] }));
  try {
    const job = dom.window.extractJobDetails();
    assert.equal(job.company, 'Example');
    assert.equal(job.role, 'Engineer – Data Platform');
    assert.equal(job.identityComplete, true);
  } finally { dom.window.close(); }
});

test('multiple postings need the current posting URL or selected detail pane', () => {
  const nodes = [posting('Alpha', 'Analyst', '/jobs/1'), posting('Beta', 'Scientist', '/jobs/42')];
  const dom = page('<title>Jobs</title>' + schema(nodes));
  try { assert.equal(dom.window.extractJobDetails().company, 'Beta'); }
  finally { dom.window.close(); }
  const search = page('<title>Jobs</title>' + schema(nodes), 'https://example.invalid/jobs');
  try { assert.equal(search.window.extractJobDetails().identityComplete, false); }
  finally { search.window.close(); }
});

test('selected LinkedIn pane stays paired, ignores unrelated cards, and corrects after SPA navigation', () => {
  const dom = page('<div class="job-title">Unrelated title</div><div class="company-name">Other company</div><div class="jobs-search__job-details"><h1 class="job-details-jobs-unified-top-card__job-title">Platform Engineer</h1><div class="job-details-jobs-unified-top-card__company-name">Alpha</div></div>');
  try {
    const w = dom.window;
    assert.equal(w.extractJobDetails().company, 'Alpha');
    w.correctJobIdentity('company', 'Alpha Labs');
    assert.equal(w.extractJobDetails().company, 'Alpha Labs');
    w.document.querySelector('.job-details-jobs-unified-top-card__company-name').textContent = 'Beta';
    assert.equal(w.extractJobDetails().company, 'Beta');
  } finally { dom.window.close(); }
});

test('a Lever posting title is never reused as its employer', () => {
  const dom = page('<h1>Apply</h1><div class="posting-headline"><h2>Backend Developer</h2></div>', 'https://jobs.lever.co/acme/42');
  try {
    const job = dom.window.extractJobDetails();
    assert.equal(job.role, 'Backend Developer');
    assert.equal(job.company, '');
    assert.equal(job.identityComplete, false);
  } finally { dom.window.close(); }
});
