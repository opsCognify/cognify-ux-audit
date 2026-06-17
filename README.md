# UX Audit

An instant UX audit of any website. Point it at a URL and it crawls the pages, captures screenshots across mobile, tablet and desktop, checks performance and accessibility, then uses Claude Vision to tell you what to fix and why.

Built and used by [Cognify Partners](https://cognifypartners.com) on our own and client sites. Open source as part of [Cognify Labs](https://labs.cognifypartners.ai/tools/ux-audit).

## What it does

- Crawls a site from a starting URL (same-origin, breadth-first)
- Captures screenshots at mobile, tablet and desktop viewports
- Measures load time and Web Vitals (FCP, LCP, CLS)
- Flags accessibility issues (missing alt text, unlabelled inputs, empty links)
- Captures console errors, network failures, and tests basic interactions
- Runs a Claude Vision review of each page and an overall summary
- Outputs a single self-contained HTML report with a prioritised fix list

## Requirements

- Node.js 18+
- An [Anthropic API key](https://console.anthropic.com/) for the AI analysis (optional, see `--no-ai`)

## Install

```bash
git clone https://github.com/opsCognify/cognify-ux-audit.git
cd cognify-ux-audit
npm install
```

`npm install` downloads the Chromium browser Playwright needs automatically.

Then copy the environment template and add your key:

```bash
cp .env.example .env
# open .env and set ANTHROPIC_API_KEY
```

## Usage

```bash
node ux-audit.mjs <url> [options]
```

Examples:

```bash
# Full audit with AI analysis
node ux-audit.mjs https://example.com

# Quick DOM-only audit, no AI, first 5 pages
node ux-audit.mjs https://example.com --max-pages 5 --no-ai

# Single viewport, visible browser (for debugging)
node ux-audit.mjs https://example.com --headed --viewport mobile
```

### Options

| Flag | Description |
|---|---|
| `--max-pages N` | Max pages to audit (default: 20) |
| `--max-depth N` | Max crawl depth (default: 3) |
| `--no-ai` | Skip Claude Vision analysis (DOM-only mode) |
| `--headed` | Run the browser visibly |
| `--viewport NAME` | Audit only one viewport: `mobile`, `tablet`, or `desktop` |
| `--out DIR` | Custom output directory |
| `--help` | Show help |

### Auditing pages behind a login

UX Audit can sign in first, so it can review protected pages.

```bash
# Supabase auth (signs in via the Supabase REST API)
node ux-audit.mjs http://localhost:3000 --auth supabase

# Form-based login
node ux-audit.mjs http://localhost:3000 --auth form --login-url http://localhost:3000/login
```

Credentials can be passed as flags (`--auth-email`, `--auth-password`, etc.) or set in `.env`. See `.env.example` for every variable.

## Output

Each run writes to `output/<domain>-<date>/`:

- `report.html` — the full report, ready to open in a browser
- `screenshots/` — every captured screenshot

Run without an API key (or with `--no-ai`) and you still get the crawl, screenshots, performance and accessibility data, just without the AI commentary.

## How the AI analysis works

The default model is Claude Sonnet. Override it without changing code:

```bash
CLAUDE_MODEL_STANDARD=claude-sonnet-4-6 node ux-audit.mjs https://example.com
```

## Licence

MIT — see [LICENSE](LICENSE). Use it freely.
