/**
 * Cognify Partners — Core Browser Management
 *
 * Reusable browser lifecycle module for Playwright.
 * Provides launch, context creation, navigation, and cleanup.
 */

import { chromium } from 'playwright';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36';

const DEFAULT_VIEWPORT = { width: 1280, height: 720 };
const DEFAULT_TIMEOUT = 30000;

/**
 * Launch a Chromium browser instance.
 * @param {object} opts
 * @param {boolean} [opts.headless=true]
 * @param {number} [opts.timeout=30000]
 * @returns {Promise<import('playwright').Browser>}
 */
export async function launchBrowser(opts = {}) {
  const headless = opts.headless !== false;
  return chromium.launch({ headless });
}

/**
 * Create a browser context with sensible defaults.
 * @param {import('playwright').Browser} browser
 * @param {object} opts
 * @param {string} [opts.userAgent]
 * @param {object} [opts.viewport]
 * @param {string} [opts.locale='en-GB']
 * @returns {Promise<import('playwright').BrowserContext>}
 */
export async function createContext(browser, opts = {}) {
  return browser.newContext({
    userAgent: opts.userAgent || DEFAULT_USER_AGENT,
    viewport: opts.viewport || DEFAULT_VIEWPORT,
    locale: opts.locale || 'en-GB',
    ignoreHTTPSErrors: true,
  });
}

/**
 * Navigate to a URL and wait for the page to be ready.
 * @param {import('playwright').Page} page
 * @param {string} url
 * @param {object} opts
 * @param {number} [opts.timeout=30000]
 * @param {number} [opts.waitAfter=0] — Additional ms to wait after load
 * @returns {Promise<import('playwright').Page>}
 */
export async function navigateTo(page, url, opts = {}) {
  const timeout = opts.timeout || DEFAULT_TIMEOUT;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout });

  // Wait for network to settle
  try {
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeout, 10000) });
  } catch {
    // networkidle may not fire on some pages — that's ok
  }

  if (opts.waitAfter > 0) {
    await page.waitForTimeout(opts.waitAfter);
  }

  return page;
}

/**
 * Gracefully close browser.
 * @param {import('playwright').Browser} browser
 */
export async function cleanup(browser) {
  if (browser) {
    try {
      await browser.close();
    } catch {
      // already closed
    }
  }
}
