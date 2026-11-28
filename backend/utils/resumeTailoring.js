const crypto = require('node:crypto');
function jobKey(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Use a valid job page URL');
  const id = url.searchParams.get('currentJobId') || url.searchParams.get('jobId') || url.searchParams.get('gh_jid');
  return url.origin + url.pathname.replace(/\/$/, '') + (id ? `?job=${encodeURIComponent(id)}` : '');
}
function preview(profile, job, email = '') {
  const terms = new Set(job.jobDescription.toLowerCase().match(/[\p{L}\p{N}+#.]{2,}/gu) || []);
  const relevance = value => [...new Set(value.toLowerCase().match(/[\p{L}\p{N}+#.]{2,}/gu) || [])].filter(word => terms.has(word)).length;
  const lines = [], add = (section, text) => { if (text?.trim()) lines.push({ section, text: text.trim() }); };
  const skills = [...(profile.skills || [])].sort((a, b) => relevance(b) - relevance(a));
  if (skills.length) add('Skills', skills.join(', '));
  for (const work of profile.workExperience || []) {
    add('Experience', [work.title, work.company, work.location, [work.startDate, work.isCurrent ? 'Present' : work.endDate].filter(Boolean).join(' – '), work.description].filter(Boolean).join(' · '));
  }
  for (const achievement of profile.achievements || []) add('Achievements', achievement);
  for (const repo of profile.githubInsights?.repos || []) if (!profile.selectedRepoNames?.length || profile.selectedRepoNames.includes(repo.name)) add('Projects', [repo.name, repo.description, repo.url].filter(Boolean).join(' · '));
  for (const education of profile.education || []) add('Education', [education.degree, education.fieldOfStudy, education.institution, [education.startYear, education.endYear].filter(Boolean).join(' – '), education.grade].filter(Boolean).join(' · '));
  if (!lines.length && profile.resumeText) {
    for (const line of profile.resumeText.split(/\r?\n/).filter(line => line.trim()).slice(0, 80)) add('Background', line);
  }
  // Rank within each section; retain every fact and never invent a skill or claim.
  lines.sort((a, b) => a.section === b.section ? relevance(b.text) - relevance(a.text) : 0);
  const name = profile.name || '', contact = [email, profile.phone, profile.linkedin, profile.portfolio, profile.github].filter(Boolean).join(' · ');
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ name, contact, lines, job })).digest('hex');
  return { name, contact, lines, fingerprint, jobKey: jobKey(job.url) };
}
function selectLines(prepared, indices) {
  if (!Array.isArray(indices) || !indices.length || indices.some(i => !Number.isInteger(i) || i < 0 || i >= prepared.lines.length)) throw new Error('Select at least one valid resume entry');
  return [...new Set(indices)].sort((a, b) => a - b).map(i => prepared.lines[i]);
}
function pdf(version) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 44, info: { Title: `${version.name} – ${version.role}` } }), chunks = [];
    doc.on('data', chunk => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    doc.font('Helvetica-Bold').fontSize(21).fillColor('#1b4d3e').text(version.name);
    doc.moveDown(.5).font('Helvetica').fontSize(9).fillColor('#333333').text(version.contact);
    let section;
    for (const line of version.lines) {
      if (line.section !== section) { section = line.section; doc.moveDown(1).font('Helvetica-Bold').fontSize(12).fillColor('#1b4d3e').text(section); }
      doc.moveDown(.45).font('Helvetica').fontSize(10).fillColor('#1a1d1e').text(line.text, { lineGap: 3 });
    }
    doc.end();
  });
}
module.exports = { jobKey, preview, selectLines, pdf };
