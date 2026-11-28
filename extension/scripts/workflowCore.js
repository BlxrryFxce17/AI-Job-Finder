(function (root) {
  'use strict';
  const normalize = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function jobKey(value) {
    try {
      const url = new URL(value);
      const job = url.searchParams.get('currentJobId') || url.searchParams.get('jobId') || url.searchParams.get('gh_jid');
      return url.origin + url.pathname.replace(/\/$/, '') + (job ? `?job=${encodeURIComponent(job)}` : '');
    } catch { return ''; }
  }
  const sensitive = label => /password|passport|social security|\bssn\b|aadhaar|aadhar|bank|credit card|government id|national id|pan number/i.test(label);
  const jobSpecific = label => /salary|compensation|pay expectation|notice|availability|start date|heard|referr|previously|former|worked.*here|sponsor|authori[sz]|eligible.*work/i.test(label);
  function memoryDomain(label, url) { return jobSpecific(label) ? jobKey(url) : '*'; }
  function memoryMatches(rule, label, url) {
    if (sensitive(label)) return false;
    const key = normalize(label), saved = normalize(rule.fieldKey);
    const aliases = [ ['work authorization', 'authorized to work', 'legally authorized to work'], ['notice period', 'notice period in days'], ['linkedin', 'linkedin profile', 'linkedin url'] ];
    const matches = key === saved || aliases.some(group => group.includes(key) && group.includes(saved));
    let host = ''; try { host = new URL(url).hostname; } catch { return false; }
    const scopeMatches = jobSpecific(label) ? String(rule.domain).toLowerCase() === jobKey(url).toLowerCase() : rule.domain === '*' || rule.domain === host || host.endsWith('.' + rule.domain);
    return matches && scopeMatches;
  }
  function optionMatch(options, keywords) {
    const valid = options.filter(o => !o.disabled && normalize(o.textContent || o.text) && !/^(select|choose|please select|no selection)/i.test(o.textContent || o.text || ''));
    for (const word of keywords.map(normalize).filter(Boolean)) {
      const exact = valid.find(o => normalize(o.textContent || o.text) === word || normalize(o.value) === word);
      if (exact) return exact;
    }
    return null;
  }
  function isSubmit(button) {
    const text = normalize([button?.textContent, button?.value, button?.getAttribute?.('aria-label')].filter(Boolean).join(' '));
    return /\b(submit|send application|finish application|complete application|apply now)\b/.test(text) || text === 'send';
  }
  const api = { normalize, jobKey, sensitive, jobSpecific, memoryDomain, memoryMatches, optionMatch, isSubmit };
  root.CopilotWorkflow = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
