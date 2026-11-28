const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  jobKey: { type: String, required: true }, company: String, role: String, filename: String,
  name: String, contact: String, lines: [{ text: String, section: String }],
  format: { type: String, default: 'pdf' },
  docx: { type: Buffer, select: false },
  jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
  jobSnapshot: String,
  sourceFingerprint: String
}, { timestamps: true });
schema.index({ userId: 1, jobKey: 1, createdAt: -1 });
module.exports = mongoose.model('ResumeVersion', schema);
