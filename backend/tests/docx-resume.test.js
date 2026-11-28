const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const word = require('../utils/docxResume');
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
async function fixture() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', '<w:document xmlns:w="' + W + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Test Candidate</w:t></w:r></w:p><w:p><w:r><w:t>Built </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>SQL</w:t></w:r><w:r><w:t> dashboards</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Engineer</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:hyperlink r:id="link1"><w:r><w:t>Portfolio</w:t></w:r></w:hyperlink></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>');
  zip.file('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="link1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid" TargetMode="External"/></Relationships>');
  return zip.generateAsync({ type: 'nodebuffer' });
}
test('Word edits preserve the source, tables, section settings, formatting and hyperlink targets', async () => {
  const source = await fixture(), before = Buffer.from(source);
  const result = await word.edit(source, [{ id: '1', text: 'Built SQL reporting dashboards & tools' }]);
  assert.deepEqual(source, before);
  const text = await word.inspect(result);
  assert.equal(text.find(p => p.id === '1').text, 'Built SQL reporting dashboards & tools');
  const original = await JSZip.loadAsync(source), output = await JSZip.loadAsync(result);
  assert.equal(await output.file('word/_rels/document.xml.rels').async('string'), await original.file('word/_rels/document.xml.rels').async('string'));
  const xml = await output.file('word/document.xml').async('string');
  assert.match(xml, /<w:tbl>/); assert.match(xml, /<w:b\/>/); assert.match(xml, /w:pgSz/);
  assert.match(xml, /&amp;/);
  await assert.rejects(word.edit(source, [{ id: 'missing', text: 'Wrong paragraph' }]), /invalid/);
  await assert.rejects(word.open(Buffer.from('Not a Word file')), /docx/);
  const legacy = word.fromProfile({ resumeFilename: 'Original.docx', resumePdf: source });
  assert.deepEqual(legacy.buffer, source);
  assert.equal(legacy.filename, 'Original.docx');
  const file = await word.attachment({ filename: 'Resume.docx', docx: result });
  assert.equal(file.contentType, word.MIME); assert.deepEqual(file.content, result);
});
