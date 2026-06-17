/**
 * Cognify Partners — UX Audit Tool
 *
 * Automated browser-based UI/UX audit with Claude Vision analysis.
 *
 * Usage:
 *   node ux-audit.mjs <url> [options]
 *
 * Options:
 *   --max-pages N     Max pages to audit (default: 20)
 *   --max-depth N     Max crawl depth (default: 3)
 *   --no-ai           Skip Claude Vision analysis
 *   --headed          Run browser visibly
 *   --viewport NAME   Audit only one viewport (mobile/tablet/desktop)
 *   --out DIR         Custom output directory
 *   --help            Show this help
 *
 * Examples:
 *   node ux-audit.mjs https://www.cognifypartners.com
 *   node ux-audit.mjs http://localhost:3000 --max-pages 5 --no-ai
 *   node ux-audit.mjs https://example.com --headed --viewport mobile
 */

import { config as loadEnv } from 'dotenv';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: resolve(__dirname, '.env') });

import { config } from './config.mjs';
import { crawlSite } from './crawler.mjs';
import { auditPage } from './auditor.mjs';
import { resolveAuth, formLogin, injectAuth } from './auth.mjs';
import { initAnalyser, analysePage, analyseOverall } from './ai-analyser.mjs';
import { generateReport } from './reporter.mjs';
import { launchBrowser, cleanup } from './browser.mjs';

// --- Argument parsing ---

const args = process.argv.slice(2);

function hasFlag(name) {
  return args.includes(`--${name}`);
}

function getFlag(name) {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return null;
  return args[idx + 1];
}

function getPositional(index) {
  const positionals = args.filter(a => !a.startsWith('--'));
  return positionals[index] || null;
}

// --- Help ---

if (hasFlag('help') || args.length === 0) {
  console.log(`
Cognify UX Audit Tool
=====================

Automated browser-based UI/UX audit with Claude Vision analysis.

Usage:
  node ux-audit.mjs <url> [options]

Options:
  --max-pages N     Max pages to audit (default: ${config.maxPages})
  --max-depth N     Max crawl depth (default: ${config.maxDepth})
  --no-ai           Skip Claude Vision analysis (DOM-only mode)
  --headed          Run browser visibly (for debugging)
  --viewport NAME   Audit only one viewport (mobile/tablet/desktop)
  --out DIR         Custom output directory
  --help            Show this help

Auth Options:
  --auth TYPE          Auth method: "supabase" or "form"
  --supabase-url URL   Supabase project URL (or AUTH_SUPABASE_URL env)
  --supabase-key KEY   Supabase anon key (or AUTH_SUPABASE_KEY env)
  --auth-email EMAIL   Login email (or AUTH_EMAIL env)
  --auth-password PWD  Login password (or AUTH_PASSWORD env)
  --login-url URL      Login page URL for form auth (or AUTH_LOGIN_URL env)

Examples:
  node ux-audit.mjs https://www.cognifypartners.com
  node ux-audit.mjs http://localhost:3000 --max-pages 5 --no-ai
  node ux-audit.mjs https://example.com --headed --viewport mobile

  # Supabase auth (reads protected pages)
  node ux-audit.mjs http://localhost:3000 --auth supabase

  # Form-based login
  node ux-audit.mjs http://localhost:3000 --auth form --login-url http://localhost:3000/login
`);
  process.exit(0);
}

// --- Main ---

async function main() {
  const startUrl = getPositional(0);
  if (!startUrl) {
    console.error('Error: URL is required. Usage: node ux-audit.mjs <url>');
    process.exit(1);
  }

  // Validate URL
  let parsedUrl;
  try {
    parsedUrl = new URL(startUrl);
  } catch {
    console.error(`Error: Invalid URL: ${startUrl}`);
    process.exit(1);
  }

  const maxPages = parseInt(getFlag('max-pages')) || config.maxPages;
  const maxDepth = parseInt(getFlag('max-depth')) || config.maxDepth;
  const noAi = hasFlag('no-ai');
  const headed = hasFlag('headed');
  const viewportFilter = getFlag('viewport');

  // Build flags object for auth resolution
  const authFlags = {
    auth: getFlag('auth'),
    'supabase-url': getFlag('supabase-url'),
    'supabase-key': getFlag('supabase-key'),
    'auth-email': getFlag('auth-email'),
    'auth-password': getFlag('auth-password'),
    'login-url': getFlag('login-url'),
  };

  // Resolve auth (may sign in to Supabase via API)
  let authState = null;
  try {
    authState = await resolveAuth(authFlags);
  } catch (err) {
    console.error(`Auth error: ${err.message}`);
    process.exit(1);
  }

  // Determine viewports
  let viewports = config.viewports;
  if (viewportFilter) {
    const filtered = config.viewports.filter(v => v.name === viewportFilter);
    if (filtered.length === 0) {
      console.error(`Error: Unknown viewport "${viewportFilter}". Options: mobile, tablet, desktop`);
      process.exit(1);
    }
    viewports = filtered;
  }

  // Check for API key if AI is enabled
  if (!noAi && !process.env.ANTHROPIC_API_KEY) {
    console.warn('Warning: ANTHROPIC_API_KEY not set. Running in DOM-only mode (--no-ai).');
    // Fall through — noAi will be checked later
  }
  const aiEnabled = !noAi && !!process.env.ANTHROPIC_API_KEY;

  // Create output directory
  const domain = parsedUrl.hostname.replace(/^www\./, '');
  const date = new Date().toISOString().split('T')[0];
  const outputDir = getFlag('out')
    ? resolve(getFlag('out'))
    : resolve(config.paths.outputDir, `${domain}-${date}`);
  const screenshotDir = join(outputDir, 'screenshots');

  if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });
  if (!existsSync(screenshotDir)) mkdirSync(screenshotDir, { recursive: true });

  console.log('');
  console.log('='.repeat(60));
  console.log('  Cognify UX Audit Tool');
  console.log('='.repeat(60));
  console.log(`  URL:        ${startUrl}`);
  console.log(`  Max pages:  ${maxPages}`);
  console.log(`  Max depth:  ${maxDepth}`);
  console.log(`  Viewports:  ${viewports.map(v => v.name).join(', ')}`);
  console.log(`  AI:         ${aiEnabled ? 'Enabled' : 'Disabled'}`);
  console.log(`  Auth:       ${authState ? authState.type : 'None'}`);
  console.log(`  Output:     ${outputDir}`);
  console.log('='.repeat(60));
  console.log('');

  // --- Phase 1: Crawl ---
  console.log('[1/4] Crawling site...');
  // Handle form-based auth (needs a browser to fill login form)
  if (authState && authState.type === 'form-pending') {
    console.log('  [auth] Performing form-based login...');
    const tempBrowser = await launchBrowser({ headless: !headed });
    try {
      const tempContext = await tempBrowser.newContext({ ignoreHTTPSErrors: true });
      const tempPage = await tempContext.newPage();
      const loginResult = await formLogin(tempPage, {
        loginUrl: authState.loginUrl,
        email: authState.email,
        password: authState.password,
      });

      // Convert to cookie-based auth state
      authState = { type: 'cookies', cookies: loginResult.cookies };

      // If Supabase tokens were found in localStorage, add them too
      if (Object.keys(loginResult.supabaseTokens).length > 0) {
        const [key, value] = Object.entries(loginResult.supabaseTokens)[0];
        authState.type = 'supabase';
        authState.storageKey = key;
        authState.storageValue = value;
      }

      console.log(`  [auth] Login successful. ${loginResult.cookies.length} cookies captured.`);
    } finally {
      await cleanup(tempBrowser);
    }
  }

  const pages = await crawlSite(startUrl, {
    maxPages,
    maxDepth,
    headless: !headed,
    authState,
    onPageFound: (url, count, max) => {
      console.log(`  Found page ${count}/${max}: ${url}`);
    },
  });
  console.log(`  Discovered ${pages.length} pages.`);
  console.log('');

  if (pages.length === 0) {
    console.error('Error: No pages found. Check the URL is accessible.');
    process.exit(1);
  }

  // --- Phase 2: Audit each page ---
  console.log('[2/4] Auditing pages...');
  const auditResults = [];
  let browser;

  try {
    browser = await launchBrowser({ headless: !headed });

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      console.log(`  [${i + 1}/${pages.length}] ${page.url}`);

      try {
        const result = await auditPage(browser, page.url, screenshotDir, { viewports, authState });
        auditResults.push(result);

        // Quick status
        const errCount = result.consoleErrors.length + result.networkErrors.length;
        const a11yCount = result.accessibility.missingAlt + result.accessibility.missingLabels;
        console.log(`    -> ${Object.keys(result.screenshots).length} screenshots, ${errCount} errors, ${a11yCount} a11y issues, ${result.interactions.tested} interactions`);
      } catch (err) {
        console.warn(`    -> FAILED: ${err.message}`);
      }
    }
  } finally {
    await cleanup(browser);
  }

  console.log(`  Audited ${auditResults.length}/${pages.length} pages.`);
  console.log('');

  // --- Phase 3: AI Analysis ---
  let aiAnalyses = [];
  let overallAnalysis = null;

  if (aiEnabled && auditResults.length > 0) {
    console.log('[3/4] Running AI analysis...');
    initAnalyser();

    for (let i = 0; i < auditResults.length; i++) {
      const result = auditResults[i];
      console.log(`  [${i + 1}/${auditResults.length}] Analysing: ${result.url}`);

      try {
        const analysis = await analysePage(result);
        aiAnalyses.push({ url: result.url, analysis });

        if (analysis.overallScore) {
          console.log(`    -> Score: ${analysis.overallScore}/10`);
        }
      } catch (err) {
        console.warn(`    -> AI analysis failed: ${err.message}`);
        aiAnalyses.push({ url: result.url, analysis: { error: err.message } });
      }
    }

    // Overall summary
    console.log('  Generating overall summary...');
    overallAnalysis = await analyseOverall(aiAnalyses);
    console.log('');
  } else {
    console.log('[3/4] AI analysis skipped.');
    console.log('');
  }

  // --- Phase 4: Generate Report ---
  console.log('[4/4] Generating report...');
  const reportPath = generateReport(auditResults, aiAnalyses, overallAnalysis, outputDir, startUrl);
  console.log(`  Report saved: ${reportPath}`);
  console.log('');

  // --- Summary ---
  console.log('='.repeat(60));
  console.log('  Audit Complete');
  console.log('='.repeat(60));
  console.log(`  Pages audited:    ${auditResults.length}`);

  const validScores = aiAnalyses.filter(a => a.analysis?.overallScore).map(a => a.analysis.overallScore);
  if (validScores.length > 0) {
    const avg = (validScores.reduce((a, b) => a + b, 0) / validScores.length).toFixed(1);
    console.log(`  Overall score:    ${avg}/10`);
  }

  const totalErrors = auditResults.reduce((sum, r) => sum + r.consoleErrors.length + r.networkErrors.length, 0);
  const totalA11y = auditResults.reduce((sum, r) => sum + r.accessibility.missingAlt + r.accessibility.missingLabels + r.accessibility.emptyLinks, 0);
  const totalInterFail = auditResults.reduce((sum, r) => sum + r.interactions.failed, 0);

  console.log(`  Total errors:     ${totalErrors}`);
  console.log(`  A11y issues:      ${totalA11y}`);
  console.log(`  Failed interactions: ${totalInterFail}`);
  console.log(`  Report:           ${reportPath}`);
  console.log('='.repeat(60));
}

main().catch(err => {
  console.error(`Fatal error: ${err.message}`);
  console.error(err.stack);
  process.exit(1);
});
