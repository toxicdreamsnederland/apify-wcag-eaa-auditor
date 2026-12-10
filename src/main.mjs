import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createActorSession, safePublicFetch } from './runtime.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ACTOR_ROOT = path.resolve(__dirname, '..');
const HARD_CAP_URLS = 100;
const MAX_INLINE_HTML_CHARS = 250_000;
const MAX_CONSECUTIVE_FAILURES = 5;
const MAX_UNCHARGED_FAILURES = 5;
const MAX_RUN_MS = 180_000;
const PER_ITEM_DEADLINE_MS = 8_000;
const COVERAGE_NOTE = 'Automated static DOM pre-audit covering 8 core WCAG 2.2 A/AA heuristics; does not execute client-side JS or replace full 55-criterion manual accessibility testing.';

export function auditWcagHtml(rawHtml, url, locale = 'en') {
  const html = String(rawHtml || '').slice(0, MAX_INLINE_HTML_CHARS);
  const isNl = String(locale).toLowerCase().startsWith('nl');
  const issues = [];
  let score = 100;

  const pushIssue = (id, wcag, severity, deduction, titleEn, titleNl, fixEn, fixNl) => {
    score -= deduction;
    issues.push({ id, wcag, severity, title: isNl ? titleNl : titleEn, fix: isNl ? fixNl : fixEn });
  };

  if (!/<html[^<>]{0,512}\slang=["'][a-z]{2,}/i.test(html)) {
    pushIssue('wcag-3-1-1', '3.1.1 (A)', 'CRITICAL', 15, 'Missing lang attribute on <html>', 'Ontbrekend lang-attribuut op <html>', 'Specify a valid BCP-47 language tag on the root <html> element', 'Geef een geldig BCP-47 taalattribuut op het <html>-element op');
  }
  const titleMatch = html.match(/<title[^<>]{0,128}>([^<]{0,512})<\/title>/i);
  if (!titleMatch || !titleMatch[1].trim()) {
    pushIssue('wcag-2-4-2', '2.4.2 (A)', 'CRITICAL', 15, 'Missing or empty <title>', 'Ontbrekende of lege <title>', 'Provide a concise, descriptive <title>', 'Geef een duidelijke, beschrijvende <title> op');
  }
  const imgs = html.match(/<img\b[^<>]{0,1024}>/gi) || [];
  const missingAlt = imgs.filter((tag) => !/(?:^|\s)alt\s*=/i.test(tag)).length;
  if (missingAlt > 0) {
    pushIssue('wcag-1-1-1', '1.1.1 (A)', 'CRITICAL', Math.min(20, missingAlt * 5), `${missingAlt} <img> tag(s) missing alt attribute`, `${missingAlt} <img>-tag(s) missen alt-attribuut`, 'Add descriptive alt="text" on informative images and alt="" on purely decorative images', 'Voeg beschrijvende alt="tekst" toe op informatieve afbeeldingen en alt="" op decoratieve');
  }
  if (!/<main\b|role=["']main["']/i.test(html)) {
    pushIssue('wcag-1-3-1-main', '1.3.1 (A)', 'MAJOR', 10, 'Missing <main> landmark', 'Ontbrekend <main> landmark', 'Wrap primary page content inside <main>', 'Plaats hoofdinhoud binnen <main>');
  }
  if (!/<h1\b[^<>]{0,256}>/i.test(html)) {
    pushIssue('wcag-1-3-1-h1', '1.3.1 (A / Best Practice)', 'MAJOR', 10, 'Missing top-level <h1> heading', 'Ontbrekende <h1> hoofdkop', 'Include one top-level <h1> landmark heading', 'Gebruik één top-level <h1> hoofdkop');
  }
  if (/<meta[^<>]{0,512}name=["']viewport["'][^<>]{0,512}user-scalable\s*=\s*["']?(?:no|0)/i.test(html)) {
    pushIssue('wcag-1-4-4', '1.4.4 (AA)', 'CRITICAL', 15, 'Pinch-to-zoom disabled via user-scalable=no', 'Inzoomen geblokkeerd via user-scalable=no', 'Remove user-scalable=no from viewport meta tag', 'Verwijder user-scalable=no uit viewport meta-tag');
  }
  const badClickables = (html.match(/<(div|span)\b[^<>]{0,512}\bonclick=/gi) || []).filter(
    (tag) => !(/role=["']button["']/i.test(tag) && /tabindex=["']0["']/i.test(tag))
  ).length;
  if (badClickables > 0) {
    pushIssue('wcag-2-1-1', '2.1.1 (A)', 'CRITICAL', 12, `${badClickables} clickable <div>/<span> without keyboard button semantics`, `${badClickables} klikbare <div>/<span> zonder toetsenbord-knopsemantiek`, 'Use native <button type="button"> for interactive actions', 'Gebruik native <button type="button"> voor acties');
  }
  const emptyBtns = (html.match(/<button\b([^<>]{0,256})>([^<]{0,512})<\/button>/gi) || []).filter((b) => {
    const hasAria = /aria-label\s*=|aria-labelledby\s*=/i.test(b);
    const inner = b.replace(/<[^>]+>/g, '').trim();
    return !hasAria && inner.length === 0;
  }).length;
  if (emptyBtns > 0) {
    pushIssue('wcag-4-1-2-btn', '4.1.2 (A)', 'MAJOR', 10, `${emptyBtns} button(s) lack accessible text/aria-label`, `${emptyBtns} knop(pen) missen label`, 'Add visible text or aria-label on icon buttons', 'Voeg tekst of aria-label toe aan knoppen');
  }

  score = Math.max(0, Math.min(100, score));
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 55 ? 'C' : 'F';
  return {
    url,
    status: 'audited',
    score,
    grade,
    criticalCount: issues.filter((i) => i.severity === 'CRITICAL').length,
    majorCount: issues.filter((i) => i.severity === 'MAJOR').length,
    coverageNote: COVERAGE_NOTE,
    issues
  };
}

export async function runActor({ customFetcher = null, customDnsLookup = null } = {}) {
  const session = await createActorSession(ACTOR_ROOT, { eventPriceUsd: 0.03 });
  const runStartedAt = Date.now();
  let processed = 0;
  let consecutiveFailures = 0;
  let totalUnchargedFailures = 0;
  let cap = 25;
  let runErr = null;

  try {
    const { urls = [], rawHtmlSamples = [], locale = 'en', maxUrls = 25 } = session.input || {};
    cap = Math.max(1, Math.min(HARD_CAP_URLS, Number(maxUrls) || 25));

    const workQueue = [];
    if (Array.isArray(rawHtmlSamples)) {
      for (const s of rawHtmlSamples.slice(0, cap)) {
        if (s && typeof s.html === 'string') {
          workQueue.push({
            kind: 'raw',
            url: String(s.url || 'https://inline-sample.example'),
            tooLarge: s.html.length > MAX_INLINE_HTML_CHARS,
            html: s.html
          });
        }
      }
    }
    if (Array.isArray(urls)) {
      for (const u of urls) {
        if (workQueue.length >= cap) break;
        if (typeof u === 'string' && u.trim()) {
          workQueue.push({ kind: 'url', url: u.trim() });
        }
      }
    }

    for (const item of workQueue) {
      if (Date.now() - runStartedAt > MAX_RUN_MS) break;
      if (!session.hasBudgetFor(1)) break;

      if (item.kind === 'raw') {
        processed++;
        if (item.url.length > 2048 || item.tooLarge) {
          await session.pushData({ url: item.url.slice(0, 200), status: 'rejected', httpStatus: 0, score: null, grade: null, criticalCount: 0, majorCount: 0, coverageNote: COVERAGE_NOTE, issues: [], error: 'Inline sample exceeds URL (2048) or HTML (250k) limit', auditedAt: new Date().toISOString() });
          continue;
        }
        const res = auditWcagHtml(item.html, item.url, locale);
        const chargeRes = await session.charge('url-audited', 1);
        if (chargeRes.charged) {
          await session.pushData({ ...res, httpStatus: 200, error: null, auditedAt: new Date().toISOString() });
        }
        if (chargeRes.eventChargeLimitReached) break;
        continue;
      }

      processed++;
      if (item.url.length > 2048) {
        consecutiveFailures++;
        totalUnchargedFailures++;
        await session.pushData({ url: item.url.slice(0, 200), status: 'rejected', httpStatus: 0, score: null, grade: null, criticalCount: 0, majorCount: 0, coverageNote: COVERAGE_NOTE, issues: [], error: 'URL exceeds 2048 character cap (rejected, not truncated)', auditedAt: new Date().toISOString() });
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES || totalUnchargedFailures >= MAX_UNCHARGED_FAILURES) break;
        continue;
      }

      try {
        const remainingRunMs = Math.max(50, MAX_RUN_MS - (Date.now() - runStartedAt));
        const fetchRes = await safePublicFetch(item.url, {
          maxHops: 4,
          maxBytes: 1_500_000,
          totalDeadlineMs: Math.min(PER_ITEM_DEADLINE_MS, remainingRunMs),
          headers: { 'User-Agent': 'DynoNode-EAA-WCAG-PreAuditor/1.0 (+https://wcag.dynonode.com)' },
          customFetcher,
          customDnsLookup
        });

        if (fetchRes.blocked || fetchRes.error) {
          consecutiveFailures++;
          totalUnchargedFailures++;
          await session.pushData({ url: item.url, status: fetchRes.blocked ? 'blocked' : 'error', httpStatus: fetchRes.status || 0, score: null, grade: null, criticalCount: 0, majorCount: 0, coverageNote: COVERAGE_NOTE, issues: [], error: fetchRes.error, auditedAt: new Date().toISOString() });
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES || totalUnchargedFailures >= MAX_UNCHARGED_FAILURES) break;
          continue;
        }
        if (!fetchRes.ok) {
          consecutiveFailures++;
          totalUnchargedFailures++;
          await session.pushData({ url: fetchRes.finalUrl || item.url, status: 'http-error', httpStatus: fetchRes.status || 0, score: null, grade: null, criticalCount: 0, majorCount: 0, coverageNote: COVERAGE_NOTE, issues: [], error: `HTTP ${fetchRes.status} (zero charge — non-2xx or bot-challenge response)`, auditedAt: new Date().toISOString() });
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES || totalUnchargedFailures >= MAX_UNCHARGED_FAILURES) break;
          continue;
        }

        consecutiveFailures = 0;
        const res = auditWcagHtml(fetchRes.html, fetchRes.finalUrl, locale);
        const chargeRes = await session.charge('url-audited', 1);
        if (chargeRes.charged) {
          await session.pushData({ ...res, httpStatus: fetchRes.status, error: null, auditedAt: new Date().toISOString() });
        }
        if (chargeRes.eventChargeLimitReached) break;
      } catch (err) {
        consecutiveFailures++;
        totalUnchargedFailures++;
        await session.pushData({ url: item.url, status: 'error', httpStatus: 0, score: null, grade: null, criticalCount: 0, majorCount: 0, coverageNote: COVERAGE_NOTE, issues: [], error: err.message, auditedAt: new Date().toISOString() });
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES || totalUnchargedFailures >= MAX_UNCHARGED_FAILURES) break;
      }
    }
  } catch (err) {
    runErr = err;
  }
  const exitOut = await session.exit({ actor: 'eaa-wcag-accessibility-auditor', processed, cap, totalUnchargedFailures, failed: Boolean(runErr), error: runErr ? runErr.message : null });
  if (runErr) throw runErr;
  return exitOut;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runActor().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
