/**
 * Cognify Partners — AI UX Analyser
 *
 * Sends screenshots + DOM context to Claude Vision for subjective UX assessment.
 * Scores pages across 7 UX dimensions and provides actionable recommendations.
 */

import Anthropic from '@anthropic-ai/sdk';
import { readFileSync } from 'fs';
import { config } from './config.mjs';

let anthropic;

/**
 * Initialise the Anthropic client with optional AI Gateway routing.
 */
export function initAnalyser() {
  const gatewayUrl = process.env.CLOUDFLARE_AI_GATEWAY_URL;
  anthropic = new Anthropic(
    gatewayUrl ? { baseURL: `${gatewayUrl}/anthropic` } : {}
  );
}

/**
 * Read a screenshot file and convert to base64 for the API.
 * @param {string} filepath
 * @returns {{ type: 'image', source: { type: 'base64', media_type: string, data: string } }}
 */
function imageBlock(filepath) {
  const data = readFileSync(filepath);
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: 'image/jpeg',
      data: data.toString('base64'),
    },
  };
}

/**
 * Build the technical context summary for a page's audit data.
 * @param {object} pageResult — Audit result from auditor.mjs
 * @returns {string}
 */
function buildTechnicalContext(pageResult) {
  const { performance, accessibility, consoleErrors, networkErrors, interactions } = pageResult;
  const lines = [];

  lines.push('## Technical Audit Data\n');

  // Performance
  lines.push('### Performance');
  if (performance.loadTime) lines.push(`- Load Time: ${performance.loadTime}ms (threshold: ${config.thresholds.loadTime}ms)`);
  if (performance.fcp) lines.push(`- First Contentful Paint: ${performance.fcp}ms (threshold: ${config.thresholds.fcp}ms)`);
  if (performance.lcp) lines.push(`- Largest Contentful Paint: ${performance.lcp}ms (threshold: ${config.thresholds.lcp}ms)`);
  if (performance.cls !== undefined) lines.push(`- Cumulative Layout Shift: ${performance.cls} (threshold: ${config.thresholds.cls})`);
  if (performance.ttfb) lines.push(`- Time to First Byte: ${performance.ttfb}ms`);
  lines.push('');

  // Accessibility
  lines.push('### Accessibility');
  lines.push(`- Images missing alt text: ${accessibility.missingAlt}/${accessibility.totalImages}`);
  lines.push(`- Empty/invalid links: ${accessibility.emptyLinks}/${accessibility.totalLinks}`);
  lines.push(`- Inputs missing labels: ${accessibility.missingLabels}`);
  lines.push(`- Viewport meta tag: ${accessibility.hasViewportMeta ? 'Present' : 'MISSING'}`);
  if (accessibility.headingIssues.length > 0) {
    lines.push(`- Heading issues: ${accessibility.headingIssues.join('; ')}`);
  }
  lines.push(`- Forms: ${accessibility.totalForms}, Buttons: ${accessibility.totalButtons}`);
  lines.push('');

  // Errors
  if (consoleErrors.length > 0) {
    lines.push('### Console Errors');
    for (const err of consoleErrors.slice(0, 5)) {
      lines.push(`- ${err.text}`);
    }
    if (consoleErrors.length > 5) lines.push(`- ... and ${consoleErrors.length - 5} more`);
    lines.push('');
  }

  if (networkErrors.length > 0) {
    lines.push('### Network Errors');
    for (const err of networkErrors.slice(0, 5)) {
      lines.push(`- ${err.method} ${err.url} — ${err.error}`);
    }
    if (networkErrors.length > 5) lines.push(`- ... and ${networkErrors.length - 5} more`);
    lines.push('');
  }

  // Interactions
  lines.push('### Interaction Tests');
  lines.push(`- Tested: ${interactions.tested}, Passed: ${interactions.passed}, Failed: ${interactions.failed}`);
  for (const detail of interactions.details.slice(0, 10)) {
    const icon = detail.result === 'pass' ? 'PASS' : 'FAIL';
    lines.push(`- [${icon}] ${detail.element} (${detail.action}) — ${detail.note}`);
  }

  return lines.join('\n');
}

/**
 * Analyse a single page using Claude Vision.
 * Sends all viewport screenshots + technical context in one API call.
 * @param {object} pageResult — Full audit result from auditor.mjs
 * @returns {Promise<object>} — Parsed UX assessment
 */
export async function analysePage(pageResult) {
  if (!anthropic) initAnalyser();

  const technicalContext = buildTechnicalContext(pageResult);
  const content = [];

  // Add screenshot images
  for (const vpName of ['mobile', 'tablet', 'desktop']) {
    const screenshotPath = pageResult.screenshots[vpName];
    if (screenshotPath) {
      content.push({ type: 'text', text: `**${vpName.charAt(0).toUpperCase() + vpName.slice(1)} viewport:**` });
      content.push(imageBlock(screenshotPath));
    }
  }

  // Add technical context and analysis prompt
  content.push({
    type: 'text',
    text: `${technicalContext}

---

You are a senior UX/UI analyst auditing a web application page. Above are screenshots at mobile (375px), tablet (768px), and desktop (1280px) viewports, along with technical audit data.

Assess and score (1-10) each dimension. Respond in this exact JSON format:

{
  "scores": {
    "visualHierarchy": { "score": N, "rationale": "one line", "fix": "specific fix or null" },
    "layoutSpacing": { "score": N, "rationale": "one line", "fix": "specific fix or null" },
    "readability": { "score": N, "rationale": "one line", "fix": "specific fix or null" },
    "navigation": { "score": N, "rationale": "one line", "fix": "specific fix or null" },
    "responsiveQuality": { "score": N, "rationale": "one line", "fix": "specific fix or null" },
    "interactiveElements": { "score": N, "rationale": "one line", "fix": "specific fix or null" },
    "overallPolish": { "score": N, "rationale": "one line", "fix": "specific fix or null" }
  },
  "overallScore": N,
  "summary": "2-3 sentence overall assessment",
  "topFixes": ["fix 1", "fix 2", "fix 3"]
}

Scoring guide:
- 9-10: Excellent, professional quality
- 7-8: Good, minor improvements possible
- 5-6: Adequate but noticeable issues
- 3-4: Below standard, needs attention
- 1-2: Serious issues, needs redesign

Be specific and actionable. Reference exact elements when possible.`,
  });

  try {
    const response = await anthropic.messages.create({
      model: config.model,
      max_tokens: config.maxTokens,
      messages: [{ role: 'user', content }],
    });

    const text = response.content[0]?.text || '';

    // Extract JSON from response (handle markdown code blocks)
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }

    return { error: 'Could not parse AI response', rawText: text.substring(0, 500) };
  } catch (err) {
    return { error: `AI analysis failed: ${err.message}` };
  }
}

/**
 * Generate an overall summary analysis across all pages.
 * Text-only (no images) — just aggregates the per-page scores.
 * @param {Array<{ url: string, analysis: object }>} allResults
 * @returns {Promise<object>}
 */
export async function analyseOverall(allResults) {
  if (!anthropic) initAnalyser();

  const validResults = allResults.filter(r => r.analysis && !r.analysis.error);
  if (validResults.length === 0) {
    return { summary: 'No pages were successfully analysed.', recommendations: [] };
  }

  const pageSummaries = validResults.map(r => {
    const a = r.analysis;
    return `- **${r.url}** — Overall: ${a.overallScore}/10. ${a.summary}`;
  }).join('\n');

  const avgScore = validResults.reduce((sum, r) => sum + (r.analysis.overallScore || 0), 0) / validResults.length;

  try {
    const response = await anthropic.messages.create({
      model: config.model,
      max_tokens: 1500,
      messages: [{
        role: 'user',
        content: `You are a senior UX consultant writing an executive summary for a UX audit report.

Here are the per-page results:
${pageSummaries}

Average score: ${avgScore.toFixed(1)}/10
Pages audited: ${validResults.length}

Write a concise executive summary (3-4 sentences) covering:
1. Overall quality assessment
2. Most consistent strengths
3. Most common weaknesses
4. Top 3 priority recommendations across the whole site

Respond in JSON format:
{
  "overallScore": ${avgScore.toFixed(1)},
  "summary": "executive summary text",
  "strengths": ["strength 1", "strength 2"],
  "weaknesses": ["weakness 1", "weakness 2"],
  "recommendations": ["rec 1", "rec 2", "rec 3"]
}`,
      }],
    });

    const text = response.content[0]?.text || '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    return { summary: text.substring(0, 500), recommendations: [] };
  } catch (err) {
    return {
      overallScore: avgScore,
      summary: `Automated analysis of ${validResults.length} pages. Average score: ${avgScore.toFixed(1)}/10.`,
      recommendations: [],
    };
  }
}
