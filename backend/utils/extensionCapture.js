const { jobKey } = require('./resumeTailoring');
function createCaptureHandler({ Model = require('../models/Job') } = {}) {
  return async (req, res) => {
    const { company, role, url, jobDescription = '' } = req.body;
    if ([company, role, url, jobDescription].some(v => typeof v !== 'string') || !company.trim() || !role.trim() || company.length > 200 || role.length > 300 || jobDescription.length > 30000) return res.status(400).json({ error: 'Capture a valid job title, employer and page URL' });
    let key; try { key = jobKey(url); } catch { return res.status(400).json({ error: 'Invalid job page URL' }); }
    // Capture is idempotent and never resets a sent/replied application's state.
    const existing = await Model.findOne({ userId: req.user.id, applyLink: key, isDeleted: { $ne: true } });
    if (existing) return res.json({ success: true, job: existing, message: 'Job is already saved' });
    const job = await Model.create({ userId: req.user.id, id: require('node:crypto').randomUUID(), company: company.trim(), role: role.trim(), applyLink: key, jd: jobDescription, status: 'Found', source: 'Browser Extension' });
    return res.json({ success: true, job, message: 'Job saved' });
  };
}
module.exports = { createCaptureHandler };
