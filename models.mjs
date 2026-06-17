/**
 * AI Model Registry
 *
 * The Claude model UX Audit uses for its Vision analysis. Override the default
 * with an environment variable without touching code.
 *
 *   CLAUDE_MODEL_STANDARD=claude-sonnet-4-6
 */

export const models = {
  fast:     process.env.CLAUDE_MODEL_FAST     || 'claude-haiku-4-5-20251001',
  standard: process.env.CLAUDE_MODEL_STANDARD || 'claude-sonnet-4-6',
  powerful: process.env.CLAUDE_MODEL_POWERFUL || 'claude-opus-4-7',
};

/** Log active models at startup — useful for debugging which model a service is actually using */
export function logActiveModels(scriptName) {
  console.log(`[${scriptName}] Models: fast=${models.fast} | standard=${models.standard} | powerful=${models.powerful}`);
}
