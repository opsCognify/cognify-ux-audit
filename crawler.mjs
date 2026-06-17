/**
 * Cognify Partners — Site Crawler
 *
 * Auto-discovers all same-origin pages from a starting URL using BFS.
 * Returns a list of { url, depth, parentUrl } for the auditor to process.
 */

import { launchBrowser, createContext, navigateTo, cleanup } from './browser.mjs';
import { injectAuth } from './auth.mjs';
import { config } from './config.mjs';

/**
 * Normalise a URL by stripping fragments and trailing slashes.
 * @param {string} url
 * @returns {string}
 */
function normaliseUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    // Remove trailing slash (except for root)
    let pathname = parsed.pathname;
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    parsed.pathname = pathname;
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * Extract all same-origin links from a page.
 * @param {import('playwright').Page} page
 * @param {URL} baseUrl — Parsed base URL for origin comparison
 * @returns {Promise<string[]>}
 */
async function extractLinks(page, baseUrl) {
  const hrefs = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('a[href]'))
      .map(a => a.href)
      .filter(href => href && !href.startsWith('javascript:') && !href.startsWith('mailto:') && !href.startsWith('tel:'));
  });

  const sameOrigin = [];
  for (const href of hrefs) {
    try {
      const parsed = new URL(href);
      if (parsed.origin === baseUrl.origin) {
        const normalised = normaliseUrl(href);
        // Skip assets and anchors
        if (!normalised.match(/\.(pdf|png|jpg|jpeg|gif|svg|css|js|ico|woff|woff2|ttf|eot|zip|tar|gz)$/i)) {
          sameOrigin.push(normalised);
        }
      }
    } catch {
      // Invalid URL — skip
    }
  }

  return [...new Set(sameOrigin)];
}

/**
 * Crawl a site starting from the given URL using BFS.
 * @param {string} startUrl
 * @param {object} opts
 * @param {number} [opts.maxPages]
 * @param {number} [opts.maxDepth]
 * @param {number} [opts.crawlDelay]
 * @param {boolean} [opts.headless]
 * @param {object} [opts.authState] — Auth state to inject into browser context
 * @param {function} [opts.onPageFound] — Callback when a new page is found
 * @returns {Promise<Array<{ url: string, depth: number, parentUrl: string | null }>>}
 */
export async function crawlSite(startUrl, opts = {}) {
  const maxPages = opts.maxPages ?? config.maxPages;
  const maxDepth = opts.maxDepth ?? config.maxDepth;
  const crawlDelay = opts.crawlDelay ?? config.crawlDelay;

  const baseUrl = new URL(startUrl);
  const normalisedStart = normaliseUrl(startUrl);

  const visited = new Set();
  const queue = [{ url: normalisedStart, depth: 0, parentUrl: null }];
  const pages = [];

  let browser;
  try {
    browser = await launchBrowser({ headless: opts.headless !== false });
    const context = await createContext(browser);

    // Inject auth if provided
    if (opts.authState) {
      await injectAuth(context, opts.authState, normalisedStart);
    }

    const page = await context.newPage();

    while (queue.length > 0 && pages.length < maxPages) {
      const current = queue.shift();
      if (visited.has(current.url)) continue;
      visited.add(current.url);

      try {
        await navigateTo(page, current.url, { timeout: config.timeout });

        pages.push({
          url: current.url,
          depth: current.depth,
          parentUrl: current.parentUrl,
        });

        if (opts.onPageFound) {
          opts.onPageFound(current.url, pages.length, maxPages);
        }

        // Discover links if we haven't hit max depth
        if (current.depth < maxDepth) {
          const links = await extractLinks(page, baseUrl);
          for (const link of links) {
            if (!visited.has(link) && pages.length + queue.length < maxPages * 2) {
              queue.push({
                url: link,
                depth: current.depth + 1,
                parentUrl: current.url,
              });
            }
          }
        }

        // Polite delay between pages
        if (crawlDelay > 0 && queue.length > 0) {
          await page.waitForTimeout(crawlDelay);
        }
      } catch (err) {
        console.warn(`  [crawler] Failed to load: ${current.url} — ${err.message}`);
        // Still record it as visited but don't add to pages
      }
    }

    return pages;
  } finally {
    await cleanup(browser);
  }
}
