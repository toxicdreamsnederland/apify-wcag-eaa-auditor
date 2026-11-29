import fs from 'node:fs';

async function loadApifyActor() {
  try {
    const mod = await import('apify');
    return mod.Actor;
  } catch {
    return null;
  }
}

export function analyzeHtmlWcag22(url, html) {
  const issues = [];
  const hasHtmlLang = /<html[^>]*\blang=["'][a-zA-Z-]{2,}["']/i.test(html);
  if (!hasHtmlLang) issues.push({ rule: 'WCAG 3.1.1', severity: 'critical', message: 'Missing lang attribute on <html> element.', fix: '<html lang="en">' });

  const zoomBlocked = /<meta[^>]*name=["']viewport["'][^>]*(user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b)/i.test(html);
  if (zoomBlocked) issues.push({ rule: 'WCAG 1.4.4', severity: 'critical', message: 'Viewport meta blocks pinch-to-zoom for low-vision users.', fix: '<meta name="viewport" content="width=device-width, initial-scale=1.0">' });

  const hasMain = /<main\b|role=["']main["']/i.test(html);
  if (!hasMain) issues.push({ rule: 'WCAG 1.3.1 / 2.4.1', severity: 'serious', message: 'Missing <main> landmark region.', fix: 'Wrap primary content in <main id="main-content">...</main>' });

  const h1Count = (html.match(/<h1\b/gi) || []).length;
  if (h1Count === 0) issues.push({ rule: 'WCAG 1.3.1 / 2.4.6', severity: 'serious', message: 'No <h1> heading found on page.', fix: 'Add a single descriptive <h1> heading.' });

  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  let missingAlt = 0;
  for (const tag of imgs) {
    if (!/\balt\s*=/i.test(tag)) missingAlt++;
  }
  if (missingAlt > 0) issues.push({ rule: 'WCAG 1.1.1', severity: 'critical', message: `${missingAlt} <img> element(s) missing alt attribute.`, fix: 'Add descriptive alt="..." or alt="" for decorative images.' });

  const links = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  let emptyLinks = 0;
  for (const a of links) {
    const hasAria = /aria-label\s*=\s*["'][^"']+["']|aria-labelledby|title\s*=\s*["'][^"']+["']/i.test(a);
    const innerText = a.replace(/<[^>]+>/g, '').trim();
    const hasImgAlt = /<img[^>]*alt\s*=\s*["'][^"']+["']/i.test(a);
    if (!innerText && !hasAria && !hasImgAlt) emptyLinks++;
  }
  if (emptyLinks > 0) issues.push({ rule: 'WCAG 2.4.4 / 4.1.2', severity: 'serious', message: `${emptyLinks} link(s) have no accessible name (empty/icon-only link).`, fix: 'Add aria-label="Describe link destination" to icon-only anchors.' });

  const score = Math.max(0, 100 - issues.reduce((acc, i) => acc + (i.severity === 'critical' ? 20 : 12), 0));
  return {
    url,
    staticDomScore: score,
    passed: issues.length === 0,
    issuesCount: issues.length,
    issues,
    fullReportUpgradeUrl: 'https://wcag.dynonode.com/'
  };
}

if (process.argv.includes('--self-test')) {
  const sample = analyzeHtmlWcag22('https://example.com', '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><h1>Hello</h1><img src="x.jpg" alt="Hero"></main></body></html>');
  if (sample.staticDomScore !== 100) throw new Error('Self-test failed');
  console.log('SELF_TEST_OK:', JSON.stringify(sample));
  process.exit(0);
}

const Actor = await loadApifyActor();
if (Actor) await Actor.init();

const input = Actor ? ((await Actor.getInput()) || {}) : JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
const urls = (Array.isArray(input.urls) ? input.urls : ['https://example.com']).slice(0, 50);
const timeoutMs = Math.min(Math.max(Number(input.timeoutMs) || 10000, 2000), 30000);

const results = [];
for (const rawUrl of urls) {
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'DynoNode-WCAG22-Auditor/1.0 (+https://wcag.dynonode.com)' }
    });
    const html = (await res.text()).slice(0, 350000);
    results.push({ httpStatus: res.status, ...analyzeHtmlWcag22(url, html) });
  } catch (err) {
    results.push({ url, httpStatus: 0, staticDomScore: 0, passed: false, error: err.message });
  }
}

if (Actor) {
  await Actor.pushData(results);
  await Actor.exit();
} else {
  console.log(JSON.stringify(results, null, 2));
}
