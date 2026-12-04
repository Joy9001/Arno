# Glossary

This glossary defines the financial, regulatory, and technical abbreviations used across
[`plan.md`](plan.md), [`product-spec.md`](planning/product-spec.md),
[`PRODUCT.md`](../../PRODUCT.md), and Arno's subsystem specifications.

## Financial and India-specific terms

The following table defines financial and India-locale abbreviations referenced in Arno's product
and domain specifications.

| Term | Expansion | Meaning in Arno |
|---|---|---|
| AMFI | Association of Mutual Funds in India | Official industry body publishing daily mutual fund net asset values (`NAV`) |
| APR | Annual percentage rate | True annualized cost of borrowing, including interest and mandatory fees |
| BSE / NSE | Bombay Stock Exchange / National Stock Exchange | India's primary equity exchanges |
| CAS | Consolidated Account Statement | Single PDF listing mutual fund and demat holdings across Indian registrars |
| CTC | Cost to Company | Gross annual employer compensation package before statutory deductions and variable pay |
| EMI | Equated Monthly Installment | Fixed monthly loan or card-installment payment covering principal and interest |
| EPFO | Employees' Provident Fund Organisation | Statutory Indian retirement provident fund body (issues Universal Account Numbers and processes claims) |
| FBP | Flexible Benefit Plan | Employer-provided tax-exempt allowance and reimbursement structure |
| FX | Foreign exchange | Currency conversion rate between two ISO-4217 currencies |
| GST | Goods and Services Tax | Indirect consumption tax in India (18% applies to card interest, processing fees, and bank charges) |
| IBAN | International Bank Account Number | Standardized international bank account identifier |
| ITR | Income Tax Return | Annual tax filing submitted to the Indian Income Tax Department |
| KFS | Key Fact Statement | Mandatory upfront loan disclosure showing all-in APR, fees, and cooling-off terms |
| KYC | Know Your Customer | Identity and account verification records (such as Aadhaar and PAN linkage) |
| LTCG / STCG | Long-Term / Short-Term Capital Gains | Investment profits taxed at special statutory rates based on holding period |
| MAD | Minimum Amount Due | Smallest credit card payment (typically 5%) that avoids a late fee while forfeiting the interest-free window |
| NACH / ECS | National Automated Clearing House / Electronic Clearing Service | Bank auto-debit rails used for EMIs, SIPs, and recurring mandates |
| NAV | Net asset value | Daily per-unit market price of a mutual fund scheme |
| NPS | National Pension System | Voluntary and employer-routed (`Section 124(1)/(2)` / `80CCD(2)`) retirement account |
| PAN | Permanent Account Number | Ten-character Indian taxpayer identification number |
| RBI | Reserve Bank of India | India's central bank and banking/payments regulator |
| SIP | Systematic Investment Plan | Scheduled recurring mutual fund investment |
| ULIP | Unit-Linked Insurance Plan | Bundled insurance-and-investment product with lock-in periods and allocation charges |
| UPI | Unified Payments Interface | India's real-time interbank mobile payment rail |
| XIRR | Extended Internal Rate of Return | Annualized return calculation accounting for irregular cashflow dates |

## Security, privacy, and technical terms

The following table defines technical, authentication, and privacy abbreviations used in Arno's
product and architecture documents.

| Term | Expansion | Meaning in Arno |
|---|---|---|
| BYOC | Bring Your Own Credentials | User supplies personal OAuth client credentials from their own cloud project |
| BYOK | Bring Your Own Key | User supplies their own LLM provider API key |
| BYO-MCP | Bring Your Own MCP | User attaches any custom Model Context Protocol (`MCP`) server |
| CASA | Cloud Application Security Assessment | Paid third-party security audit required by Google for public apps using restricted scopes |
| CVV | Card Verification Value | Three- or four-digit card security code (always scrubbed) |
| DoD | Definition of Done | Measurable exit criteria required before a release ships |
| E2EE | End-to-End Encryption | Encryption where only communicating endpoints can read message contents |
| MCP | Model Context Protocol | Open protocol for connecting AI models to external tools, resources, and prompts |
| NER | Named Entity Recognition | Sequence labeling model used to detect personal names, addresses, and identifiers in text |
| OTP | One-Time Password | Temporary verification code (always scrubbed) |
| PII | Personally identifiable information | Data that can identify an individual (names, emails, phones, account IDs, government IDs) |
| PKCE | Proof Key for Code Exchange | OAuth 2.0 extension securing public-client authorization flows |
| PWA | Progressive Web App | Installable web application supporting mobile home-screen use and share targets |
| SSN | Social Security Number | United States taxpayer/identity number (always scrubbed) |
| TTFT | Time to First Token | Latency from sending a request until the first streamed response event or token arrives |
