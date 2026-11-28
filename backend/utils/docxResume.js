const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const crypto = require('node:crypto');
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const fail = message => Object.assign(new Error(message), { status: 400 });
async function open(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > 6 * 1024 * 1024 || buffer.subarray(0, 2).toString() !== 'PK') throw fail('Upload a Word .docx file up to 6 MB.');
  let zip;
  try { zip = await JSZip.loadAsync(buffer); } catch { throw fail('The Word file could not be opened. Save it as .docx and try again.'); }
  const entries = Object.values(zip.files);
  if (entries.length > 1500 || entries.reduce((sum, file) => sum + (file._data?.uncompressedSize || 0), 0) > 30 * 1024 * 1024) throw fail('This Word file is too large to edit.');
  if (entries.some(file => /vbaProject|embeddings\/|activeX\//i.test(file.name))) throw fail('Use a .docx file without macros or embedded objects.');
  if (!zip.file('[Content_Types].xml') || !zip.file('word/document.xml')) throw fail('This is not a Word .docx document.');
  const xml = await zip.file('word/document.xml').async('string');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw fail('Unsupported Word document structure.');
  let document;
  try { document = new DOMParser({ onError: (level, message) => { if (level !== 'warning') throw new Error(message); } }).parseFromString(xml, 'application/xml'); }
  catch { throw fail('The Word document contains invalid XML.'); }
  const nodes = Array.from(document.getElementsByTagNameNS(WORD, 'p'));
  const paragraphs = nodes.map((node, index) => {
    const textNodes = Array.from(node.getElementsByTagNameNS(WORD, 't'));
    const text = textNodes.map(textNode => textNode.textContent).join('');
    const editable = !!text.trim() && text.length <= 6000 && !node.getElementsByTagNameNS(WORD, 'p').length &&
      !['fldChar', 'instrText', 'tab', 'br', 'del', 'ins'].some(tag => node.getElementsByTagNameNS(WORD, tag).length);
    return { id: String(index), text, editable, node, textNodes };
  }).filter(paragraph => paragraph.text.trim());
  if (!paragraphs.some(paragraph => paragraph.editable)) throw fail('No editable text was found in this Word file.');
  return { zip, document, paragraphs };
}
async function inspect(buffer) {
  const { paragraphs } = await open(buffer);
  return paragraphs.map(({ id, text, editable }) => ({ id, text, editable }));
}
function fingerprint(buffer, job) {
  return crypto.createHash('sha256').update(buffer).update(JSON.stringify(job)).digest('hex');
}
function replaceText(paragraph, replacement) {
  const original = paragraph.text;
  let start = 0, suffix = 0;
  while (start < original.length && start < replacement.length && original[start] === replacement[start]) start++;
  while (suffix < original.length - start && suffix < replacement.length - start &&
    original[original.length - suffix - 1] === replacement[replacement.length - suffix - 1]) suffix++;
  const end = original.length - suffix, inserted = replacement.slice(start, replacement.length - suffix);
  let offset = 0, written = false;
  for (const node of paragraph.textNodes) {
    const text = node.textContent, next = offset + text.length;
    if (next >= start && offset <= end) {
      const left = text.slice(0, Math.max(0, start - offset));
      const right = text.slice(Math.min(text.length, Math.max(0, end - offset)));
      node.textContent = left + (written ? '' : inserted) + right;
      node.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      written = true;
    }
    offset = next;
  }
}
async function edit(buffer, edits) {
  if (!Array.isArray(edits) || edits.length > 250) throw fail('Provide at most 250 paragraph edits.');
  const data = await open(buffer), seen = new Set();
  let total = 0;
  for (const change of edits) {
    const paragraph = data.paragraphs.find(item => item.id === change?.id);
    if (!paragraph?.editable || seen.has(change.id) || typeof change.text !== 'string' || !change.text.trim() || change.text.length > 6000 ||
      /[\u0000-\u001f]/.test(change.text)) throw fail('One of the paragraph edits is invalid.');
    seen.add(change.id); total += change.text.length;
    if (total > 100000) throw fail('The edited resume is too large.');
    if (change.text !== paragraph.text) replaceText(paragraph, change.text);
  }
  data.zip.file('word/document.xml', new XMLSerializer().serializeToString(data.document));
  return data.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value?.buffer && value.constructor?.name === 'Binary') return Buffer.from(value.buffer);
  if (value?.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
  throw fail('The Word source is unavailable. Upload it again.');
}
function fromProfile(profile) {
  if (profile?.resumeDocx) return { buffer: asBuffer(profile.resumeDocx), filename: profile.resumeDocxFilename };
  // Older extension uploads put Word bytes in the PDF field. Read those without renaming them as PDFs.
  if (profile?.resumePdf) {
    const buffer = asBuffer(profile.resumePdf);
    if (buffer.subarray(0, 2).toString() === 'PK') {
      const stem = String(profile.resumeFilename || 'Resume').replace(/(?:\.(?:pdf|docx))+$/gi, '');
      return { buffer, filename: stem + '.docx' };
    }
  }
  return null;
}
async function attachment(version) {
  return { filename: version.filename, content: asBuffer(version.docx), contentType: MIME };
}
module.exports = { MIME, open, inspect, fingerprint, edit, asBuffer, attachment, fromProfile };
