/**
 * Cognify Partners — UX Audit Configuration
 *
 * Centralised settings for crawling, viewports, thresholds, and AI analysis.
 */

import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { models } from './models.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const config = {
  // Crawling
  maxPages: 20,
  maxDepth: 3,
  crawlDelay: 500,

  // Viewports
  viewports: [
    { name: 'mobile', width: 375, height: 812 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'desktop', width: 1280, height: 720 },
  ],

  // Performance thresholds
  thresholds: {
    loadTime: 3000,
    fcp: 1800,
    lcp: 2500,
    cls: 0.1,
    consoleErrors: 0,
  },

  // AI Analysis
  model: models.standard,
  maxTokens: 2000,

  // Browser
  timeout: 30000,
  headless: true,

  // Paths
  paths: {
    root: __dirname,
    outputDir: resolve(__dirname, 'output'),
  },
};
