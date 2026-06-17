/**
 * Cognify Partners — UX Audit Authentication
 *
 * Handles Supabase Auth sign-in and browser session injection.
 * Signs in via the Supabase REST API, then injects session tokens
 * into Playwright browser contexts so the audit can access protected pages.
 *
 * Supports two modes:
 *   1. Supabase API auth (--auth supabase) — signs in via REST API, injects localStorage tokens
 *   2. Form-based login (--auth form) — navigates to login page and fills credentials
 */

/**
 * Sign in to Supabase via the REST API.
 * @param {object} opts
 * @param {string} opts.supabaseUrl — e.g. https://abc123.supabase.co
 * @param {string} opts.supabaseKey — anon/public key
 * @param {string} opts.email
 * @param {string} opts.password
 * @returns {Promise<object>} — { session, ref, storageKey }
 */
export async function supabaseSignIn({ supabaseUrl, supabaseKey, email, password }) {
  const url = `${supabaseUrl}/auth/v1/token?grant_type=password`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'apikey': supabaseKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Supabase auth failed (${response.status}): ${body}`);
  }

  const session = await response.json();

  // Extract project ref from URL (e.g. https://abc123.supabase.co → abc123)
  const ref = new URL(supabaseUrl).hostname.split('.')[0];
  const storageKey = `sb-${ref}-auth-token`;

  return { session, ref, storageKey };
}

/**
 * Build the auth state object that gets injected into browser contexts.
 * @param {object} authResult — Result from supabaseSignIn()
 * @returns {object} — { storageKey, storageValue, origin }
 */
export function buildAuthState(authResult, supabaseUrl) {
  return {
    type: 'supabase',
    storageKey: authResult.storageKey,
    storageValue: JSON.stringify(authResult.session),
    supabaseUrl,
  };
}

/**
 * Inject auth state into a Playwright browser context.
 * Must be called BEFORE navigating to any pages.
 *
 * For Supabase: sets the session token in localStorage so the
 * Supabase JS client picks it up on page load.
 *
 * @param {import('playwright').BrowserContext} context
 * @param {object} authState — From buildAuthState()
 * @param {string} targetOrigin — The origin of the app being audited (e.g. http://localhost:3000)
 */
export async function injectAuth(context, authState, targetOrigin) {
  if (!authState) return;

  if (authState.type === 'supabase') {
    // Use addInitScript to set localStorage before any page JS runs.
    // This runs in every new page/navigation within the context.
    await context.addInitScript(({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // localStorage may not be available in some contexts
      }
    }, { key: authState.storageKey, value: authState.storageValue });
  }

  if (authState.type === 'cookies' && authState.cookies) {
    await context.addCookies(authState.cookies);
  }
}

/**
 * Perform form-based login by navigating to a login page and filling credentials.
 * Returns cookies from the authenticated session.
 *
 * @param {import('playwright').Page} page
 * @param {object} opts
 * @param {string} opts.loginUrl — URL of the login page
 * @param {string} opts.email
 * @param {string} opts.password
 * @param {string} [opts.emailSelector='input[type="email"], input[name="email"], #email']
 * @param {string} [opts.passwordSelector='input[type="password"], input[name="password"], #password']
 * @param {string} [opts.submitSelector='button[type="submit"], input[type="submit"]']
 * @param {number} [opts.timeout=10000]
 * @returns {Promise<object>} — Auth state with cookies
 */
export async function formLogin(page, opts) {
  const {
    loginUrl,
    email,
    password,
    emailSelector = 'input[type="email"], input[name="email"], #email',
    passwordSelector = 'input[type="password"], input[name="password"], #password',
    submitSelector = 'button[type="submit"], input[type="submit"]',
    timeout = 10000,
  } = opts;

  await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  try {
    await page.waitForLoadState('networkidle', { timeout: 10000 });
  } catch {}

  // Fill email
  const emailInput = await page.waitForSelector(emailSelector, { timeout });
  await emailInput.fill(email);

  // Fill password
  const passwordInput = await page.waitForSelector(passwordSelector, { timeout });
  await passwordInput.fill(password);

  // Submit
  const submitBtn = await page.waitForSelector(submitSelector, { timeout });
  await submitBtn.click();

  // Wait for navigation or network settle after login
  try {
    await page.waitForNavigation({ timeout: 15000 });
  } catch {
    // Some SPAs don't trigger navigation — wait for network instead
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  }

  // Grab cookies from the authenticated session
  const cookies = await page.context().cookies();

  // Also grab any Supabase localStorage tokens (SPA auth)
  const supabaseTokens = await page.evaluate(() => {
    const tokens = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
        tokens[key] = localStorage.getItem(key);
      }
    }
    return tokens;
  });

  return { cookies, supabaseTokens };
}

/**
 * Resolve auth configuration from CLI flags and environment variables.
 * @param {object} flags — Parsed CLI flags
 * @returns {Promise<object|null>} — Auth state ready for injection, or null if no auth
 */
export async function resolveAuth(flags) {
  const authType = flags.auth;
  if (!authType) return null;

  if (authType === 'supabase') {
    const supabaseUrl = flags['supabase-url'] || process.env.AUTH_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = flags['supabase-key'] || process.env.AUTH_SUPABASE_KEY || process.env.SUPABASE_ANON_KEY;
    const email = flags['auth-email'] || process.env.AUTH_EMAIL;
    const password = flags['auth-password'] || process.env.AUTH_PASSWORD;

    if (!supabaseUrl || !supabaseKey || !email || !password) {
      const missing = [];
      if (!supabaseUrl) missing.push('AUTH_SUPABASE_URL or --supabase-url');
      if (!supabaseKey) missing.push('AUTH_SUPABASE_KEY or --supabase-key');
      if (!email) missing.push('AUTH_EMAIL or --auth-email');
      if (!password) missing.push('AUTH_PASSWORD or --auth-password');
      throw new Error(`Supabase auth requires: ${missing.join(', ')}`);
    }

    console.log(`  [auth] Signing in to Supabase as ${email}...`);
    const result = await supabaseSignIn({ supabaseUrl, supabaseKey, email, password });
    console.log(`  [auth] Authenticated. Session injected as ${result.storageKey}`);

    return buildAuthState(result, supabaseUrl);
  }

  if (authType === 'form') {
    // Form auth is handled differently — needs a browser page.
    // Return a marker so the CLI can handle it during the browser phase.
    const loginUrl = flags['login-url'] || process.env.AUTH_LOGIN_URL;
    const email = flags['auth-email'] || process.env.AUTH_EMAIL;
    const password = flags['auth-password'] || process.env.AUTH_PASSWORD;

    if (!loginUrl || !email || !password) {
      const missing = [];
      if (!loginUrl) missing.push('AUTH_LOGIN_URL or --login-url');
      if (!email) missing.push('AUTH_EMAIL or --auth-email');
      if (!password) missing.push('AUTH_PASSWORD or --auth-password');
      throw new Error(`Form auth requires: ${missing.join(', ')}`);
    }

    return {
      type: 'form-pending',
      loginUrl,
      email,
      password,
    };
  }

  throw new Error(`Unknown auth type: "${authType}". Use "supabase" or "form".`);
}
