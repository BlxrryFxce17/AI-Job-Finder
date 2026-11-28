const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { XMLSerializer } = require('@xmldom/xmldom');
const word = require('./docxResume');
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

async function renderDocx(buffer) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jobfinder-pdf-'));
  try {
    const input = path.join(directory, 'resume.docx');
    await fs.writeFile(input, buffer, { mode: 0o600 });
    if (process.platform === 'win32' && !process.env.LIBREOFFICE_PATH) {
      await execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'wordPdf.ps1'), input, path.join(directory, 'resume.pdf')], { timeout: 60000, windowsHide: true });
    } else {
      await execFile(process.env.LIBREOFFICE_PATH || 'libreoffice', [
        '-env:UserInstallation=' + pathToFileURL(path.join(directory, 'office-profile')).href,
        '--headless', '--nologo', '--nodefault', '--norestore', '--convert-to', 'pdf:writer_pdf_Export', '--outdir', directory, input
      ], { timeout: 60000, windowsHide: true, maxBuffer: 1024 * 1024 });
    }
    return await fs.readFile(path.join(directory, 'resume.pdf'));
  } catch (error) {
    throw Object.assign(new Error('Resume PDF conversion failed. Install LibreOffice on the backend (or Microsoft Word on Windows), then retry. No email was sent.'), { cause: error, status: 503 });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function inspectPdf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('Resume conversion did not produce a PDF.');
  const pages = [];
  const result = await require('pdf-parse/lib/pdf-parse')(new Uint8Array(buffer), { pagerender: async page => {
    const content = await page.getTextContent();
    const text = content.items.map(item => item.str).join(' ');
    pages.push(text);
    return text;
  } });
  if (!result.numpages || !pages.join('').trim()) throw new Error('Resume PDF is empty or unreadable.');
  return { count: result.numpages, pages };
}

// Change spacing only on a temporary export copy. Preserve all words, font sizes,
// page dimensions and the editable master. Never crop or discard a PDF page.
async function compactSpacing(buffer, factor) {
  const { zip, document } = await word.open(buffer);
  const files = ['word/document.xml', 'word/styles.xml'];
  for (const filename of files) {
    if (!zip.file(filename)) continue;
    const doc = filename === 'word/document.xml' ? document : new (require('@xmldom/xmldom').DOMParser)().parseFromString(await zip.file(filename).async('string'), 'application/xml');
    for (const spacing of Array.from(doc.getElementsByTagNameNS(W, 'spacing'))) {
      for (const key of ['before', 'after']) {
        const value = Number(spacing.getAttributeNS(W, key));
        if (value > 0) spacing.setAttributeNS(W, 'w:' + key, String(Math.round(value * factor)));
      }
    }
    zip.file(filename, new XMLSerializer().serializeToString(doc));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function convertDocxToPdf(buffer, { render = renderDocx } = {}) {
  await word.open(buffer);
  const original = await render(buffer);
  const layout = await inspectPdf(original);
  // Only repair a short orphaned tail, not a genuinely multi-page resume.
  if (layout.count === 2 && layout.pages[1].trim().length <= 300) {
    for (const factor of [0.8, 0.6]) {
      const candidate = await render(await compactSpacing(buffer, factor));
      const adjusted = await inspectPdf(candidate);
      const normalize = text => text.replace(/\s/g, '');
      if (adjusted.count === 1 && normalize(adjusted.pages.join('')) === normalize(layout.pages.join(''))) return candidate;
    }
  }
  return original;
}
module.exports = { convertDocxToPdf, inspectPdf, compactSpacing };
