const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const PDFDocument = require('pdfkit');
const { convertDocxToPdf, compactSpacing, inspectPdf } = require('../utils/resumePdf');

async function source() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>Experience</w:t></w:r></w:p></w:body></w:document>');
  return zip.generateAsync({ type: 'nodebuffer' });
}
function pdf(pages) {
  return new Promise(resolve => {
    const doc = new PDFDocument(), chunks = [];
    doc.on('data', b => chunks.push(b)); doc.on('end', () => resolve(Buffer.concat(chunks)));
    pages.forEach((text, index) => { if (index) doc.addPage(); doc.text(text); });
    doc.end();
  });
}
test('short overflow can fit on one page without dropping any text or changing the master', async () => {
  const input = await source(), copy = Buffer.from(input);
  const original = await pdf(['Experience', 'Languages']);
  const fitted = await pdf(['Experience Languages']);
  let attempts = 0;
  const output = await convertDocxToPdf(input, { render: async () => ++attempts === 1 ? original : fitted });
  assert.equal((await inspectPdf(output)).count, 1);
  assert.equal(attempts, 2);
  assert.deepEqual(input, copy);
  const zip = await JSZip.loadAsync(await compactSpacing(input, 0.8));
  const xml = await zip.file('word/document.xml').async('string');
  assert.match(xml, /w:before="160"/);
  assert.match(xml, /w:val="22"/);
});
test('failed fitting keeps all original pages and conversion failures never fall back to Word', async () => {
  const input = await source();
  const original = await pdf(['Experience', 'Languages']);
  const incomplete = await pdf(['Experience']);
  let attempts = 0;
  const output = await convertDocxToPdf(input, { render: async () => ++attempts === 1 ? original : incomplete });
  assert.deepEqual(output, original);
  await assert.rejects(convertDocxToPdf(input, { render: async () => { throw new Error('Converter unavailable'); } }), /Converter unavailable/);
  await assert.rejects(convertDocxToPdf(input, { render: async () => Buffer.from('not pdf') }), /did not produce a PDF/);
});
