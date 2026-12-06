# Domain notes for Waves 2 and 3

This planning document holds domain rules and curated external-feed boundaries for unbuilt Wave 2
(`P6–P8`) and Wave 3 (`P9–P11`) features defined in
[`product-spec.md`](product-spec.md). Entries graduate into dedicated specifications under
[`docs/arno/specs/`](../specs/) when implementation begins.

---

## India Income-tax Act, 2025 (`P9` — future `specs/tax.md`)

- **Budget-parameterized rules:** Keep tax slabs, rebates, deductions, and surcharge rates as
  versioned assessment-year tables rather than hardcoded constants so annual Union Budget updates
  require a data-table addition, not an engine rewrite.
- **Default New Regime thresholds (baseline parameters):**
  - Basic exemption / filing threshold: ₹4,00,000.
  - Section 156 rebate threshold: ₹12,00,000 taxable income (₹12,75,000 effective for salaried
    earners after the ₹75,000 standard deduction).
  - Special-rate capital gains (`STCG` and `LTCG`) are excluded from the Section 156 rebate and
    calculated at their statutory rates.
- **Old vs. New Regime break-even:** Deterministic calculator compares both regimes using actual
  declared deductions (HRA, 80C/80D equivalents, home-loan interest) and reports exact rupee
  break-even thresholds.
- **Employer benefits & retirement:**
  - Corporate `NPS` under Section 124(1)/(2): 14% private-sector employer-contribution cap under
    the default regime, subject to the ₹7,50,000 combined `EPF` + `NPS` + superannuation cap.
  - Flexible Benefit Plan (`FBP`) and `EPFO` contribution/withdrawal tracking readiness.

---

## Browser portal authentication (`P7` — future browser-automation spec)

- **User-owned signed-in session:** For bank, utility, or card portals that lack APIs or official
  MCP servers, `P7` Browser `MCP` attaches only to the user's own signed-in browser session.
- **Zero credential collection:** Arno never collects, sees, prompts for, or stores banking, tax, or
  utility portal passwords or OTPs.
- **Tier-2 submission gate:** Automated statement fetches and cancellation flows pause for explicit
  user approval before any form submission, mandate change, or irreversible portal action.

---

## Curated Wave 2 Finance Feeds, Plugins & MCPs (`P6` — `P8`)

Market and broker integrations inform net worth, `XIRR`, allocation, and strategy under
[`product-spec.md`](product-spec.md). Arno remains product-neutral and never recommends or picks
specific stocks, mutual funds, or policies.

### Core deterministic Python feeds (built-in, zero-key)

- **AMFI Daily NAV:** Official daily Indian mutual fund `NAV` feed across 47,000+ schemes; zero API
  key, runs deterministically in Arno Core.
- **CAMS / KFintech CAS (`casparser`, MIT):** Local deterministic Consolidated Account Statement
  (`CAS`) PDF parsing inside the workspace/core so complete mutual-fund history and `XIRR` work
  with zero broker login.

### Curated Top 10 testable free/freemium/OSS Finance Plugins & MCPs (`agent-plugins.org` v1.0.0)

| # | Plugin / MCP | Pricing & license | Transport & auth | Wave 2 role |
|---|---|---|---|---|
| 1 | Zerodha Kite MCP (`mcp.kite.trade`) | Official, free | Remote Streamable HTTP + daily browser/TOTP login (no silent background sync) | `P6` Indian equity/MF holdings and positions |
| 2 | Groww MCP (`mcp.groww.in`) | Official, free | Remote Streamable HTTP + browser OAuth | `P6` retail equity, mutual fund, and F&O holdings |
| 3 | AMFI Daily NAV + `casparser` | 100% free, zero-key (`casparser` MIT) | Built-in deterministic Python core | `P6` mutual fund `NAV` and `XIRR` without broker auth |
| 4 | Zoho Books MCP | Official, freemium (free tier) | Remote MCP + OAuth | Segment 2 freelancers: GST invoices, expenses, receivables |
| 5 | Razorpay MCP (`razorpay-mcp-server`) | Official, OSS free | Local/Remote MCP + API keys | Optional Segment 2 freelancer plugin: settlements and invoices (not `P11` consumer payments) |
| 6 | St. Louis Fed `FRED` MCP (`mcp.stlouisfed.org`) | Official, free (no API key) | Remote Streamable HTTP | Macro time series (CPI, yields, FX, policy rates) |
| 7 | SEC EDGAR MCP (`sec-edgar-mcp`) | OSS, free, zero-key (`User-Agent` header) | Local Python (`uvx`/Docker) | Exact XBRL 10-K/10-Q/13F filings (US RSUs, ESOPs, US ETFs) |
| 8 | CoinGecko MCP (`mcp.api.coingecko.com`) | Official, keyless free tier | Remote Streamable HTTP | Live and historical crypto prices and market caps |
| 9 | Alpha Vantage MCP | Official & OSS, free API-key tier | Remote OAuth / Local MCP | Global equities, ETFs, FX rates, and commodities |
| 10 | Financial Datasets MCP / OpenBB MCP | MIT / OSS freemium (`mcp.financialdatasets.ai` / `openbb-mcp`) | Remote HTTP / Local Python | Company financials and multi-source market research |

Community and `BYO-MCP` additions—such as **Splitwise MCP** (`P3` group splits), **Microsoft 365
personal Graph MCP**, **Browser MCP** (`P7`), and **Notion / Notes MCP** (`P8`)—plug into the same
[`agent-plugins.org`](https://agent-plugins.org/) runtime.

### Explicitly kept out of core

- **`yfinance` / Yahoo Finance:** Unofficial scraped endpoints with crumb/cookie breakage and ToS
  restrictions; never a core dependency.
- **RBI feeds:** Split across DBIE portals, FBIL forex pages, and authenticated RBIH APIs with no
  single zero-key feed.
- **Paid-only institutional terminals:** Out of scope for core; power users may attach them via
  `BYO-MCP`.
