const jwt = require('jsonwebtoken');
function directUrl(value) {
  let current = String(value || '').trim();
  for (let depth = 0; depth < 6; depth++) {
    let url;
    try { url = new URL(current); } catch { return current; }
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    if (!/^\/api\/track-click\/[^/]+\/?$/.test(url.pathname)) return current;
    let destination = url.searchParams.get('url');
    if (!destination) {
      const claims = jwt.decode(url.searchParams.get('token') || '');
      if (claims?.purpose === 'click') destination = claims.url;
    }
    if (typeof destination !== 'string' || !/^https?:\/\//i.test(destination)) return '';
    current = destination;
  }
  return '';
}
function directText(value) {
  return String(value || '')
    .replace(/\[You can view my (?:CV|resume) here\.?\]\([^)]*\)\.?/gi, '')
    .replace(/You can view my (?:CV|resume) here\.?/gi, '')
    .replace(/https?:\/\/[^\s<>"')\]]+/g, url => directUrl(url));
}
function directHtml(value) {
  const $ = require('cheerio').load(String(value || ''), null, false);
  $('img[src]').each((_, element) => {
    try { if (/^\/api\/track-open\//.test(new URL($(element).attr('src')).pathname)) $(element).remove(); }
    catch { /* Keep unrelated inline images. */ }
  });
  $('a[href]').each((_, element) => {
    if (/^You can view my (?:CV|resume) here\.?$/i.test($(element).text().trim())) { $(element).remove(); return; }
    const url = directUrl($(element).attr('href'));
    if (url) $(element).attr('href', url); else $(element).removeAttr('href');
  });
  const walk = node => {
    if (node.type === 'text') node.data = directText(node.data);
    for (const child of node.children || []) walk(child);
  };
  walk($.root()[0]);
  return $.html();
}
function removeEmailTracking(mail) {
  if (typeof mail.text === 'string') mail.text = directText(mail.text);
  if (typeof mail.html === 'string') mail.html = directHtml(mail.html);
}
module.exports = { directUrl, directText, directHtml, removeEmailTracking };
