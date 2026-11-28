const Profile = require('../models/Profile');
const word = require('./docxResume');
async function uploadWordSource(req, res) {
  const filename = req.file?.originalname || req.body?.filename;
  if (typeof filename !== 'string' || !/\.docx$/i.test(filename)) return res.status(400).json({ error: 'Choose a Word .docx resume.' });
  const encoded = typeof req.body?.base64 === 'string' ? req.body.base64.split(',').pop() : null;
  const buffer = req.file?.buffer || (typeof encoded === 'string' ? Buffer.from(encoded, 'base64') : null);
  const paragraphs = await word.inspect(buffer);
  if (paragraphs.length > 250) return res.status(400).json({ error: 'Use a resume with at most 250 paragraphs.' });
  const profile = await Profile.findOneAndUpdate({ userId: req.user.id },
    { $set: { resumeDocx: buffer, resumeDocxFilename: filename.replace(/[\\/\r\n]/g, '_'), resumeText: paragraphs.map(p => p.text).join('\n') } },
    { upsert: true, new: true, runValidators: true });
  res.json({ success: true, message: 'Word resume uploaded. Open a job and choose Tailor to this job.',
    profile: { name: profile.name, hasResumePdf: true, resumeFilename: profile.resumeDocxFilename, skills: profile.skills || [],
      workExperience: profile.workExperience || [], education: profile.education || [] },
    resumeData: { hasResumePdf: true, format: 'docx', resumeFilename: profile.resumeDocxFilename,
      mimeType: word.MIME, resumePdfBase64: buffer.toString('base64') } });
}
module.exports = { uploadWordSource };
