const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const jwt = require('jsonwebtoken');
const MailComposer = require('nodemailer/lib/mail-composer');
const { simpleParser } = require('mailparser');
const { resumeAttachment, normalizeResumeAttachments } = require('../utils/resumeAttachment');
const { directUrl, directText, directHtml, removeEmailTracking } = require('../utils/directLinks');
async function docx() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Example resume</w:t></w:r></w:p></w:body></w:document>');
  return zip.generateAsync({ type: 'nodebuffer' });
}
test('legacy .docx.pdf attachments become real PDFs in email', async () => {
  const content = await docx();
  const pdf = await require('../utils/resumeTailoring').pdf({ name: 'Example Candidate', contact: '', role: 'Engineer', lines: [{ section: 'Skills', text: 'SQL' }] });
  const mail = { from: 'sender@example.invalid', to: 'recipient@example.invalid', subject: 'Application',
    text: 'My resume is attached.', attachments: [{ filename: 'Candidate.docx.pdf', content, contentType: 'application/pdf' }] };
  await normalizeResumeAttachments(mail, { render: async () => pdf });
  assert.equal(mail.attachments[0].filename, 'Candidate.pdf');
  assert.equal(mail.attachments[0].contentType, 'application/pdf');
  const raw = await new MailComposer(mail).compile().build();
  const received = await simpleParser(raw);
  assert.equal(received.attachments[0].filename, 'Candidate.pdf');
  assert.deepEqual(received.attachments[0].content, pdf);
  const actualPdf = await resumeAttachment(pdf, 'Candidate.docx.pdf');
  assert.equal(actualPdf.filename, 'Candidate.pdf');
  assert.equal(actualPdf.contentType, 'application/pdf');
  await assert.rejects(resumeAttachment(Buffer.from('broken file'), 'Candidate.pdf'), /not a valid/);
  const legacy = require('../utils/docxResume').fromProfile({ resumePdf: content, resumeFilename: 'Candidate.docx.pdf' });
  assert.equal(legacy.filename, 'Candidate.docx');
});
test('old signed and unsigned click links become direct links and open pixels are removed', () => {
  const target = 'https://github.com/example';
  const token = jwt.sign({ purpose: 'click', userId: 'test', url: target }, 'test-secret', { expiresIn: -1 });
  const tracked = 'https://app.example.invalid/api/track-click/job?token=' + token;
  const nested = 'https://app.example.invalid/api/track-click/job?url=' + encodeURIComponent(tracked);
  assert.equal(directUrl(nested), target);
  assert.equal(directText('[GitHub](' + tracked + ')'), '[GitHub](' + target + ')');
  const html = directHtml('<a href="' + tracked + '">GitHub</a><img width="1" src="https://app.example.invalid/api/track-open/job?token=test"><img src="https://example.invalid/logo.png">');
  assert.ok(html.includes('href="' + target + '"'));
  assert.ok(!html.includes('/api/track-'));
  assert.ok(html.includes('logo.png'));
  const mail = { text: tracked, html };
  removeEmailTracking(mail);
  assert.equal(mail.text, target);
  assert.equal(directUrl('https://app.example.invalid/api/track-click/job?url=javascript%3Aalert(1)'), '');
  assert.equal(directText('Hello. You can view my CV here.'), 'Hello. ');
  assert.equal(directHtml('<a href="https://app.invalid/resume">You can view my CV here.</a>'), '');
});
test('email signatures and markdown links keep the original direct GitHub profile target', () => {
  const email = require('../utils/email');
  const profile = { name: 'Example Candidate', github: 'https://github.com/example', linkedin: 'https://linkedin.com/in/example', portfolio: 'https://example.invalid' };
  assert.ok(email.buildSignatureLinks(profile).includes('href="https://github.com/example"'));
  const html = email.formatEmailTextToHtml('[GitHub](https://github.com/example)');
  assert.ok(html.includes('href="https://github.com/example"'));
  assert.ok(!html.includes('/example/GitHub'));
});
