export function directEmailUrl(value) {
  let current = String(value || '').trim();
  for (let depth = 0; depth < 6; depth++) {
    let url;
    try { url = new URL(current); } catch { return current; }
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    if (!/^\/api\/track-click\/[^/]+\/?$/.test(url.pathname)) return current;
    let destination = url.searchParams.get('url');
    if (!destination) {
      try {
        const encoded = (url.searchParams.get('token') || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
        const claims = JSON.parse(new TextDecoder().decode(bytes));
        if (claims.purpose === 'click') destination = claims.url;
      } catch { return ''; }
    }
    if (typeof destination !== 'string' || !/^https?:\/\//i.test(destination)) return '';
    current = destination;
  }
  return '';
}
export function directEmailText(value) {
  return String(value || '')
    .replace(/\[You can view my (?:CV|resume) here\.?\]\([^)]*\)\.?/gi, '')
    .replace(/You can view my (?:CV|resume) here\.?/gi, '')
    .replace(/https?:\/\/[^\s<>"')\]]+/g, url => directEmailUrl(url));
}
