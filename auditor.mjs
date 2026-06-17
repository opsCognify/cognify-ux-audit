/**
 * Cognify Partners — Page Auditor
 *
 * Per-page analysis: screenshots at multiple viewports, DOM accessibility checks,
 * performance metrics, console/network error capture, and interaction testing.
 */

import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { injectAuth } from './auth.mjs';
import { config } from './config.mjs';

/**
 * Capture screenshots at each configured viewport.
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 * @param {string} url
 * @param {string} screenshotDir
 * @param {Array} viewports
 * @returns {Promise<object>} — { mobile: 'path', tablet: 'path', desktop: 'path' }
 */
async function captureScreenshots(context, page, url, screenshotDir, viewports) {
  const slugify = (s) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  const pathname = new URL(url).pathname;
  const urlSlug = slugify(pathname) || 'home';
  const screenshots = {};

  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    // Wait for layout to settle after resize
    await page.waitForTimeout(500);

    const filename = `${urlSlug}-${vp.name}.jpg`;
    const filepath = join(screenshotDir, filename);

    await page.screenshot({
      path: filepath,
      fullPage: true,
      type: 'jpeg',
      quality: 80,
    });

    screenshots[vp.name] = filepath;
  }

  return screenshots;
}

/**
 * Collect performance metrics using the Performance API.
 * @param {import('playwright').Page} page
 * @returns {Promise<object>}
 */
async function collectPerformanceMetrics(page) {
  return page.evaluate(() => {
    const perf = {};

    // Navigation timing
    const timing = performance.timing || {};
    if (timing.loadEventEnd && timing.navigationStart) {
      perf.loadTime = timing.loadEventEnd - timing.navigationStart;
      perf.domContentLoaded = timing.domContentLoadedEventEnd - timing.navigationStart;
      perf.ttfb = timing.responseStart - timing.navigationStart;
    }

    // Paint timing
    const paintEntries = performance.getEntriesByType('paint');
    for (const entry of paintEntries) {
      if (entry.name === 'first-contentful-paint') {
        perf.fcp = Math.round(entry.startTime);
      }
    }

    // LCP via PerformanceObserver (may not be available)
    const lcpEntries = performance.getEntriesByType('largest-contentful-paint');
    if (lcpEntries.length > 0) {
      perf.lcp = Math.round(lcpEntries[lcpEntries.length - 1].startTime);
    }

    // Layout shift
    const layoutShiftEntries = performance.getEntriesByType('layout-shift');
    let cls = 0;
    for (const entry of layoutShiftEntries) {
      if (!entry.hadRecentInput) {
        cls += entry.value;
      }
    }
    perf.cls = Math.round(cls * 1000) / 1000;

    return perf;
  });
}

/**
 * Run DOM-level accessibility and structure analysis.
 * @param {import('playwright').Page} page
 * @returns {Promise<object>}
 */
async function runDomAnalysis(page) {
  return page.evaluate(() => {
    const results = {
      missingAlt: 0,
      missingAltDetails: [],
      emptyLinks: 0,
      emptyLinkDetails: [],
      missingLabels: 0,
      missingLabelDetails: [],
      headingIssues: [],
      hasViewportMeta: false,
      interactiveElements: [],
      totalImages: 0,
      totalLinks: 0,
      totalForms: 0,
      totalButtons: 0,
    };

    // Images without alt
    const images = document.querySelectorAll('img');
    results.totalImages = images.length;
    images.forEach((img, i) => {
      if (!img.hasAttribute('alt') || img.alt.trim() === '') {
        results.missingAlt++;
        results.missingAltDetails.push({
          src: img.src?.substring(0, 100),
          index: i,
        });
      }
    });

    // Empty or javascript links
    const links = document.querySelectorAll('a');
    results.totalLinks = links.length;
    links.forEach(a => {
      const href = a.getAttribute('href');
      if (!href || href === '#' || href === 'javascript:void(0)' || href === 'javascript:;') {
        results.emptyLinks++;
        results.emptyLinkDetails.push({
          text: a.textContent?.trim().substring(0, 50),
          href,
        });
      }
    });

    // Form inputs without labels
    const inputs = document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, select');
    inputs.forEach(input => {
      const id = input.id;
      const hasLabel = id && document.querySelector(`label[for="${id}"]`);
      const hasAriaLabel = input.hasAttribute('aria-label') || input.hasAttribute('aria-labelledby');
      const hasPlaceholder = input.hasAttribute('placeholder');
      const wrappedInLabel = input.closest('label');

      if (!hasLabel && !hasAriaLabel && !wrappedInLabel) {
        results.missingLabels++;
        results.missingLabelDetails.push({
          type: input.type || input.tagName.toLowerCase(),
          name: input.name,
          placeholder: hasPlaceholder ? input.placeholder : null,
        });
      }
    });

    // Heading hierarchy
    const headings = document.querySelectorAll('h1, h2, h3, h4, h5, h6');
    const headingLevels = Array.from(headings).map(h => parseInt(h.tagName[1]));
    const h1Count = headingLevels.filter(l => l === 1).length;

    if (h1Count === 0) {
      results.headingIssues.push('No h1 element found');
    } else if (h1Count > 1) {
      results.headingIssues.push(`Multiple h1 elements found (${h1Count})`);
    }

    for (let i = 1; i < headingLevels.length; i++) {
      if (headingLevels[i] > headingLevels[i - 1] + 1) {
        results.headingIssues.push(
          `Skipped heading level: h${headingLevels[i - 1]} → h${headingLevels[i]}`
        );
      }
    }

    // Viewport meta tag
    const viewportMeta = document.querySelector('meta[name="viewport"]');
    results.hasViewportMeta = !!viewportMeta;

    // Interactive elements inventory
    const forms = document.querySelectorAll('form');
    results.totalForms = forms.length;

    const buttons = document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]');
    results.totalButtons = buttons.length;
    buttons.forEach(btn => {
      results.interactiveElements.push({
        type: 'button',
        text: btn.textContent?.trim().substring(0, 50) || btn.value || '',
        tag: btn.tagName.toLowerCase(),
        selector: btn.id ? `#${btn.id}` : null,
      });
    });

    return results;
  });
}

/**
 * Test interactive elements on the page.
 * Discovers forms, buttons, and modals and attempts basic interaction.
 * @param {import('playwright').Page} page
 * @returns {Promise<object>}
 */
async function testInteractions(page) {
  const results = {
    tested: 0,
    passed: 0,
    failed: 0,
    details: [],
  };

  // Test non-navigation buttons (modals, accordions, tabs)
  const buttons = await page.$$('button:not([type="submit"]), [role="button"], [data-toggle], [data-bs-toggle]');
  for (const button of buttons.slice(0, 10)) { // Cap at 10 to avoid runaway
    const buttonText = await button.textContent().catch(() => '');
    const isVisible = await button.isVisible().catch(() => false);
    if (!isVisible) continue;

    results.tested++;
    const detail = {
      element: buttonText?.trim().substring(0, 50) || '[unnamed button]',
      action: 'click',
      result: 'pass',
      note: '',
    };

    try {
      // Take a snapshot of DOM state before click
      const beforeHTML = await page.evaluate(() => document.body.innerHTML.length);

      await button.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(500);

      // Check if something changed
      const afterHTML = await page.evaluate(() => document.body.innerHTML.length);
      if (Math.abs(afterHTML - beforeHTML) > 10) {
        detail.note = 'DOM changed after click';
      } else {
        detail.note = 'No visible DOM change';
      }
      results.passed++;
    } catch (err) {
      detail.result = 'fail';
      detail.note = err.message.substring(0, 100);
      results.failed++;
    }

    results.details.push(detail);
  }

  // Test form inputs — check they're fillable
  const textInputs = await page.$$('input[type="text"], input[type="email"], input[type="tel"], input[type="search"], textarea');
  for (const input of textInputs.slice(0, 5)) {
    const isVisible = await input.isVisible().catch(() => false);
    if (!isVisible) continue;

    results.tested++;
    const inputName = await input.getAttribute('name').catch(() => '') || await input.getAttribute('placeholder').catch(() => '') || '[unnamed input]';
    const detail = {
      element: inputName.substring(0, 50),
      action: 'fill',
      result: 'pass',
      note: '',
    };

    try {
      await input.fill('Test input', { timeout: 3000 });
      detail.note = 'Accepted input';
      results.passed++;
    } catch (err) {
      detail.result = 'fail';
      detail.note = err.message.substring(0, 100);
      results.failed++;
    }

    results.details.push(detail);
  }

  // Test select/dropdown elements
  const selects = await page.$$('select');
  for (const select of selects.slice(0, 5)) {
    const isVisible = await select.isVisible().catch(() => false);
    if (!isVisible) continue;

    results.tested++;
    const selectName = await select.getAttribute('name').catch(() => '') || '[unnamed select]';
    const detail = {
      element: selectName.substring(0, 50),
      action: 'open dropdown',
      result: 'pass',
      note: '',
    };

    try {
      const options = await select.$$eval('option', opts => opts.map(o => o.value));
      detail.note = `${options.length} options available`;
      if (options.length > 1) {
        await select.selectOption({ index: 1 }).catch(() => {});
      }
      results.passed++;
    } catch (err) {
      detail.result = 'fail';
      detail.note = err.message.substring(0, 100);
      results.failed++;
    }

    results.details.push(detail);
  }

  return results;
}

/**
 * Run a full audit on a single page.
 * @param {import('playwright').Browser} browser
 * @param {string} url
 * @param {string} screenshotDir
 * @param {object} opts
 * @param {Array} [opts.viewports]
 * @param {object} [opts.authState] — Auth state to inject into browser context
 * @returns {Promise<object>} — Complete audit result for this page
 */
export async function auditPage(browser, url, screenshotDir, opts = {}) {
  const viewports = opts.viewports ?? config.viewports;
  const consoleErrors = [];
  const networkErrors = [];

  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
    viewport: viewports.find(v => v.name === 'desktop') || { width: 1280, height: 720 },
    locale: 'en-GB',
    ignoreHTTPSErrors: true,
  });

  // Inject auth if provided
  if (opts.authState) {
    await injectAuth(context, opts.authState, url);
  }

  const page = await context.newPage();

  // Capture console errors
  page.on('console', msg => {
    if (msg.type() === 'error') {
      consoleErrors.push({
        text: msg.text().substring(0, 200),
        location: msg.location(),
      });
    }
  });

  // Capture network errors
  page.on('requestfailed', request => {
    networkErrors.push({
      url: request.url().substring(0, 200),
      method: request.method(),
      error: request.failure()?.errorText || 'Unknown error',
    });
  });

  try {
    // Navigate
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: config.timeout });
    try {
      await page.waitForLoadState('networkidle', { timeout: 10000 });
    } catch {
      // networkidle may not fire
    }

    const title = await page.title();

    // Collect performance metrics
    const performance = await collectPerformanceMetrics(page);

    // Run DOM analysis
    const accessibility = await runDomAnalysis(page);

    // Test interactions (before screenshots to avoid polluted state)
    const interactions = await testInteractions(page);

    // Navigate again for clean screenshots (interactions may have changed state)
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: config.timeout });
    try {
      await page.waitForLoadState('networkidle', { timeout: 10000 });
    } catch {}

    // Capture screenshots at each viewport
    const screenshots = await captureScreenshots(context, page, url, screenshotDir, viewports);

    return {
      url,
      title,
      screenshots,
      performance,
      accessibility,
      consoleErrors: [...consoleErrors],
      networkErrors: [...networkErrors],
      interactions,
    };
  } finally {
    await context.close();
  }
}
