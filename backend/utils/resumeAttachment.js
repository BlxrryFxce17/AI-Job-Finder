const JSZip = require('jszip');
const word = require('./docxResume');
async function resumeAttachment(content, filename = 'Resume') {
  const buffer = word.asBuffer(content);
  let extension, contentType;
  if (buffer.subarray(0, 5).toString() === '%PDF-') {
    extension = 'pdf'; contentType = 'application/pdf';
  } else if (buffer.subarray(0, 2).toString() === 'PK') {
    let zip;
    try { zip = await JSZip.loadAsync(buffer); } catch { throw new Error('The Word resume attachment is corrupt. Upload it again.'); }
    if (!zip.file('word/document.xml') || !zip.file('[Content_Types].xml')) throw new Error('The attached file is not a Word document. Upload a PDF or DOCX resume.');
    extension = 'docx'; contentType = word.MIME;
  } else {
    throw new Error('The resume attachment is not a valid PDF or Word document. Upload it again.');
  }
  const stem = String(filename).replace(/[\\/\r\n"]/g, '_').replace(/(?:\.(?:pdf|docx))+$/gi, '').trim() || 'Resume';
  return { filename: stem.slice(0, 180) + '.' + extension, content: buffer, contentType };
}
async function normalizeResumeAttachments(mail, conversionOptions) {
  if (!mail.attachments) return;
  mail.attachments = await Promise.all(mail.attachments.map(async attachment => {
    if (!attachment.content || !(/\.(?:pdf|docx)$/i.test(attachment.filename || '') ||
        /application\/(?:pdf|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)/i.test(attachment.contentType || ''))) return attachment;
    const bytes = typeof attachment.content === 'string'
      ? Buffer.from(attachment.content, attachment.encoding || 'utf8') : attachment.content;
    let detected = await resumeAttachment(bytes, attachment.filename);
    if (detected.contentType === word.MIME) {
      const pdf = await require('./resumePdf').convertDocxToPdf(detected.content, conversionOptions);
      detected = await resumeAttachment(pdf, detected.filename);
    }
    const normalized = { ...attachment, ...detected };
    delete normalized.encoding;
    return normalized;
  }));
}
module.exports = { resumeAttachment, normalizeResumeAttachments };
