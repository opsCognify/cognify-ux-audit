/**
 * Cognify Partners — UX Audit Reporter
 *
 * Assembles audit findings and AI analysis into a structured markdown report.
 */

import { writeFileSync } from 'fs';
import { join, relative, basename } from 'path';
import { config } from './config.mjs';

/**
 * Format a pass/fail status based on threshold comparison.
 */
function status(value, threshold, lowerIsBetter = true) {
  if (value === undefined || value === null) return 'N/A';
  if (lowerIsBetter) {
    return value <= threshold ? 'PASS' : 'FAIL';
  }
  return value >= threshold ? 'PASS' : 'FAIL';
}

/**
 * Generate the performance table for a page.
 */
function formatPerformanceTable(perf) {
  const rows = [];
  rows.push('| Metric | Value | Threshold | Status |');
  rows.push('|--------|-------|-----------|--------|');

  if (perf.loadTime !== undefined) {
    rows.push(`| Load Time | ${perf.loadTime}ms | ${config.thresholds.loadTime}ms | ${status(perf.loadTime, config.thresholds.loadTime)} |`);
  }
  if (perf.fcp !== undefined) {
    rows.push(`| First Contentful Paint | ${perf.fcp}ms | ${config.thresholds.fcp}ms | ${status(perf.fcp, config.thresholds.fcp)} |`);
  }
  if (perf.lcp !== undefined) {
    rows.push(`| Largest Contentful Paint | ${perf.lcp}ms | ${config.thresholds.lcp}ms | ${status(perf.lcp, config.thresholds.lcp)} |`);
  }
  if (perf.cls !== undefined) {
    rows.push(`| Cumulative Layout Shift | ${perf.cls} | ${config.thresholds.cls} | ${status(perf.cls, config.thresholds.cls)} |`);
  }
  if (perf.ttfb !== undefined) {
    rows.push(`| Time to First Byte | ${perf.ttfb}ms | — | — |`);
  }
  if (perf.domContentLoaded !== undefined) {
    rows.push(`| DOM Content Loaded | ${perf.domContentLoaded}ms | — | — |`);
  }

  return rows.join('\n');
}

/**
 * Format the accessibility section for a page.
 */
function formatAccessibilitySection(a11y) {
  const lines = [];
  lines.push(`- Images missing alt text: **${a11y.missingAlt}** / ${a11y.totalImages}`);
  lines.push(`- Empty/invalid links: **${a11y.emptyLinks}** / ${a11y.totalLinks}`);
  lines.push(`- Inputs missing labels: **${a11y.missingLabels}**`);
  lines.push(`- Viewport meta tag: ${a11y.hasViewportMeta ? 'Present' : '**MISSING**'}`);

  if (a11y.headingIssues.length > 0) {
    for (const issue of a11y.headingIssues) {
      lines.push(`- Heading issue: **${issue}**`);
    }
  } else {
    lines.push('- Heading structure: OK');
  }

  lines.push(`- Interactive elements: ${a11y.totalButtons} buttons, ${a11y.totalForms} forms`);

  return lines.join('\n');
}

/**
 * Format the interaction test results table.
 */
function formatInteractionsTable(interactions) {
  if (interactions.details.length === 0) {
    return '_No interactive elements tested._';
  }

  const rows = [];
  rows.push('| Element | Action | Result | Note |');
  rows.push('|---------|--------|--------|------|');

  for (const d of interactions.details) {
    const icon = d.result === 'pass' ? 'PASS' : 'FAIL';
    rows.push(`| ${d.element} | ${d.action} | ${icon} | ${d.note} |`);
  }

  return rows.join('\n');
}

/**
 * Format the AI UX assessment for a page.
 */
function formatAiAssessment(analysis) {
  if (!analysis || analysis.error) {
    return `_AI analysis unavailable: ${analysis?.error || 'unknown error'}_`;
  }

  const lines = [];

  if (analysis.scores) {
    const dimensionNames = {
      visualHierarchy: 'Visual Hierarchy',
      layoutSpacing: 'Layout & Spacing',
      readability: 'Readability',
      navigation: 'Navigation',
      responsiveQuality: 'Responsive Quality',
      interactiveElements: 'Interactive Elements',
      overallPolish: 'Overall Polish',
    };

    lines.push('| Dimension | Score | Assessment | Fix |');
    lines.push('|-----------|-------|------------|-----|');

    for (const [key, label] of Object.entries(dimensionNames)) {
      const dim = analysis.scores[key];
      if (dim) {
        const fix = dim.fix && dim.fix !== 'null' ? dim.fix : '—';
        lines.push(`| ${label} | **${dim.score}/10** | ${dim.rationale} | ${fix} |`);
      }
    }
  }

  if (analysis.summary) {
    lines.push('');
    lines.push(`> ${analysis.summary}`);
  }

  if (analysis.topFixes && analysis.topFixes.length > 0) {
    lines.push('');
    lines.push('**Priority Fixes:**');
    for (const fix of analysis.topFixes) {
      lines.push(`1. ${fix}`);
    }
  }

  return lines.join('\n');
}

/**
 * Generate the full UX audit report.
 * @param {Array<object>} auditResults — Array of per-page audit results
 * @param {Array<{ url: string, analysis: object }>} aiAnalyses — AI analysis per page
 * @param {object|null} overallAnalysis — Overall summary analysis
 * @param {string} outputDir — Directory to write the report
 * @param {string} startUrl — The original audit URL
 * @returns {string} — Path to the generated report
 */
export function generateReport(auditResults, aiAnalyses, overallAnalysis, outputDir, startUrl) {
  const date = new Date().toISOString().split('T')[0];
  const screenshotRel = 'screenshots';

  // Map AI analyses by URL for easy lookup
  const aiByUrl = {};
  for (const a of (aiAnalyses || [])) {
    aiByUrl[a.url] = a.analysis;
  }

  // Calculate overall score
  const validScores = (aiAnalyses || [])
    .filter(a => a.analysis && a.analysis.overallScore)
    .map(a => a.analysis.overallScore);
  const avgScore = validScores.length > 0
    ? (validScores.reduce((a, b) => a + b, 0) / validScores.length).toFixed(1)
    : 'N/A';

  // Count issues
  let totalConsoleErrors = 0;
  let totalNetworkErrors = 0;
  let totalMissingAlt = 0;
  let totalMissingLabels = 0;
  let totalEmptyLinks = 0;
  let totalInteractionsFailed = 0;

  for (const r of auditResults) {
    totalConsoleErrors += r.consoleErrors.length;
    totalNetworkErrors += r.networkErrors.length;
    totalMissingAlt += r.accessibility.missingAlt;
    totalMissingLabels += r.accessibility.missingLabels;
    totalEmptyLinks += r.accessibility.emptyLinks;
    totalInteractionsFailed += r.interactions.failed;
  }

  // Build report
  const sections = [];

  // Header
  sections.push(`# UX Audit Report`);
  sections.push('');
  sections.push(`**URL:** ${startUrl}`);
  sections.push(`**Date:** ${date}`);
  sections.push(`**Pages audited:** ${auditResults.length}`);
  sections.push(`**Overall Score:** ${avgScore}/10`);
  sections.push('');
  sections.push('---');
  sections.push('');

  // Executive Summary
  sections.push('## Executive Summary');
  sections.push('');

  if (overallAnalysis && overallAnalysis.summary) {
    sections.push(overallAnalysis.summary);
    sections.push('');

    if (overallAnalysis.strengths && overallAnalysis.strengths.length > 0) {
      sections.push('### Strengths');
      for (const s of overallAnalysis.strengths) {
        sections.push(`- ${s}`);
      }
      sections.push('');
    }

    if (overallAnalysis.weaknesses && overallAnalysis.weaknesses.length > 0) {
      sections.push('### Weaknesses');
      for (const w of overallAnalysis.weaknesses) {
        sections.push(`- ${w}`);
      }
      sections.push('');
    }

    if (overallAnalysis.recommendations && overallAnalysis.recommendations.length > 0) {
      sections.push('### Top Recommendations');
      for (let i = 0; i < overallAnalysis.recommendations.length; i++) {
        sections.push(`${i + 1}. ${overallAnalysis.recommendations[i]}`);
      }
      sections.push('');
    }
  } else {
    sections.push(`Automated audit of ${auditResults.length} pages. ${avgScore !== 'N/A' ? `Average UX score: ${avgScore}/10.` : 'AI analysis was not enabled.'}`);
    sections.push('');
  }

  // Aggregate stats
  sections.push('### Aggregate Statistics');
  sections.push('');
  sections.push('| Metric | Count |');
  sections.push('|--------|-------|');
  sections.push(`| Console errors | ${totalConsoleErrors} |`);
  sections.push(`| Network errors | ${totalNetworkErrors} |`);
  sections.push(`| Images missing alt text | ${totalMissingAlt} |`);
  sections.push(`| Inputs missing labels | ${totalMissingLabels} |`);
  sections.push(`| Empty/invalid links | ${totalEmptyLinks} |`);
  sections.push(`| Failed interaction tests | ${totalInteractionsFailed} |`);
  sections.push('');
  sections.push('---');
  sections.push('');

  // Page-by-page analysis
  sections.push('## Page-by-Page Analysis');
  sections.push('');

  for (const result of auditResults) {
    const analysis = aiByUrl[result.url];
    const pageScore = analysis?.overallScore ? `${analysis.overallScore}/10` : 'N/A';

    sections.push(`### ${result.title || 'Untitled'} — ${result.url}`);
    sections.push(`**Score:** ${pageScore}`);
    sections.push('');

    // Screenshots
    sections.push('#### Screenshots');
    sections.push('');
    const screenshotLinks = [];
    for (const vpName of ['mobile', 'tablet', 'desktop']) {
      const path = result.screenshots[vpName];
      if (path) {
        const relPath = `${screenshotRel}/${basename(path)}`;
        screenshotLinks.push(`![${vpName}](${relPath})`);
      }
    }
    if (screenshotLinks.length > 0) {
      sections.push(`| Mobile | Tablet | Desktop |`);
      sections.push(`|--------|--------|---------|`);
      sections.push(`| ${screenshotLinks.join(' | ')} |`);
    }
    sections.push('');

    // Performance
    sections.push('#### Performance');
    sections.push('');
    sections.push(formatPerformanceTable(result.performance));
    sections.push('');

    // Accessibility
    sections.push('#### Accessibility');
    sections.push('');
    sections.push(formatAccessibilitySection(result.accessibility));
    sections.push('');

    // Console/Network Errors
    if (result.consoleErrors.length > 0) {
      sections.push('#### Console Errors');
      sections.push('');
      for (const err of result.consoleErrors.slice(0, 10)) {
        sections.push(`- \`${err.text}\``);
      }
      if (result.consoleErrors.length > 10) {
        sections.push(`- _... and ${result.consoleErrors.length - 10} more_`);
      }
      sections.push('');
    }

    if (result.networkErrors.length > 0) {
      sections.push('#### Network Errors');
      sections.push('');
      for (const err of result.networkErrors.slice(0, 10)) {
        sections.push(`- \`${err.method} ${err.url}\` — ${err.error}`);
      }
      sections.push('');
    }

    // UX Assessment
    if (analysis) {
      sections.push('#### UX Assessment');
      sections.push('');
      sections.push(formatAiAssessment(analysis));
      sections.push('');
    }

    // Interaction Tests
    sections.push('#### Interaction Tests');
    sections.push('');
    sections.push(formatInteractionsTable(result.interactions));
    sections.push('');
    sections.push('---');
    sections.push('');
  }

  // Performance Summary Table
  sections.push('## Performance Summary');
  sections.push('');
  sections.push('| Page | Load Time | FCP | LCP | CLS | Console Errors |');
  sections.push('|------|-----------|-----|-----|-----|----------------|');
  for (const r of auditResults) {
    const p = r.performance;
    sections.push(`| ${r.title || r.url} | ${p.loadTime ?? '—'}ms | ${p.fcp ?? '—'}ms | ${p.lcp ?? '—'}ms | ${p.cls ?? '—'} | ${r.consoleErrors.length} |`);
  }
  sections.push('');

  // Footer
  sections.push('---');
  sections.push('');
  sections.push(`_Generated by Cognify UX Audit Tool on ${date}_`);

  // Write report
  const reportContent = sections.join('\n');
  const reportPath = join(outputDir, 'ux-audit-report.md');
  writeFileSync(reportPath, reportContent, 'utf-8');

  return reportPath;
}
