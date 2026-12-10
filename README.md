# WCAG 2.2 A/AA & EAA HTML Pre-Auditor (MCP Ready)

Deterministic static HTML & URL pre-audit scanner checking **8 core WCAG 2.2 Level A/AA & European Accessibility Act DOM criteria** (`<html lang>`, `<title>`, `<img>` alt coverage, `<main>` landmark, top-level `<h1>`, viewport pinch-zoom locks, keyboard-accessible click controls, and icon button labels) with actionable remediation hints.

> **Scope Disclosure:** Automated static pre-audit covering 8 core structural DOM checkpoints (`coverageNote` in every dataset row); does not execute client-side JavaScript or replace full 55-criterion manual accessibility testing.

## Pay-Per-Event (PPE) Pricing & Bounded Caps
- **Event `url-audited`:** **$0.03 USD per completed `HTTP 2xx` URL/HTML evaluation** (HTTP 4xx/5xx pages, WAF/bot challenges, SSRF/private IPs, >2048-char URLs, DNS failures, timeouts, >1.5 MB responses, and budget halts incur **$0.00 / 0 events** and push an uncharged `'http-error'` / `'blocked'` / `'error'` row).
- **Atomic Budget Enforcement:** Resolves `Actor.charge()` before delivering billed dataset output and breaks immediately on `eventChargeLimitReached` (blocked/non-2xx/failed diagnostics push with `$0.00 / 0 events`).
- **Hard Execution Ceiling:** Strictly bounded to **1 to 100 URLs per run** (`maxUrls` capped at `100`, subject to the `180s` run-level wall-clock cap; inline HTML capped at 250,000 chars; HTTP stream capped at 1.5 MB; bounded linear tag regex guards; `8s` per-item timeout; max `5` consecutive / `5` total uncharged failures per run).
- **Unit Margin Disclosure (`98.15%` item / `~87.3%–90.28%` worst-case paid batch at `$0.40/CU-hr`):** At Apify Starter `$0.40/CU-hr` and `512 MB` max memory, an `8s` worst-case item costs `$0.000444` vs `$0.024` net payout (**`98.15%`**); `1` paid event + `5` full `8s` timeouts + cold start (`42s`–`55s`, cost `$0.00233`–`$0.00306`) retains **`87.27%`–`90.28%` (`>= 75%`)**. Fully-failing runs terminate at the 5-failure circuit breaker.

## IP-Pinned Socket & IPv6-Embedded SSRF Protection
- **IP-Pinned to Validated DNS Result:** Resolves A/AAAA records once and pins the validated public IP directly into `node:http`/`node:https` socket `lookup` (Node 20+ `all:true` compatible), restricting web ports (`80/443/8080/8443`) and rejecting URL credentials.
- **Full IPv6 Transition Decoding:** Blocks IPv4 loopback/RFC1918/CGNAT/link-local/TEST-NET/special-purpose ranges, IPv6 ULA/link-local/site-local/multicast, Teredo (`2001::/32`), NAT64 local-use (`64:ff9b:1::/48`), AND hex-decoded embedded IPv4 in `::ffff:0:0/96`, `::ffff:0:0:0/96`, `::/96`, `64:ff9b::/96`, and `2002::/16` before initial request and every manual redirect hop (`redirect: "manual"`, max 4 hops, blocking `https -> http` downgrades).

Published by **Toxic Dreams (d/b/a DynoNode)** · Deurne, NL · KvK `74716344` · EU VAT `NL002407479B40` · Support: `info@dynonode.com`.
