const crypto = require('node:crypto');
const Versions = require('../models/ResumeVersion');
const tailor = require('./resumeTailoring');
const word = require('./docxResume');
function contextFingerprint(job) {
  return crypto.createHash('sha256').update(JSON.stringify([job.company, job.role, job.jd || '', job.applyLink || ''])).digest('hex');
}
function resumeJobUrl(job) {
  try { tailor.jobKey(job.applyLink); return job.applyLink; }
  catch { return 'https://jobfinder.local/jobs/' + String(job._id); }
}
async function attachSelectedJobResume(mail, userId, job) {
  if (!job?.resumeVersionId) return false;
  const version = await Versions.findOne({ _id: job.resumeVersionId, userId }).select('+docx').lean();
  const matches = version && version.company === job.company && version.role === job.role &&
    (version.jobSnapshot ? version.jobSnapshot === contextFingerprint(job) : version.jobKey === tailor.jobKey(resumeJobUrl(job)));
  if (!matches) throw Object.assign(new Error('The saved resume no longer matches this job description. Tailor and save a new copy before sending.'), { status: 409 });
  const attachment = version.format === 'docx' ? await word.attachment(version) :
    { filename: version.filename, content: await tailor.pdf(version), contentType: 'application/pdf' };
  mail.attachments ||= [];
  mail.attachments.push(attachment);
  return true;
}
module.exports = { contextFingerprint, resumeJobUrl, attachSelectedJobResume };
