// scripts/flow.mjs — decide the next browser action from the current page.
//
// The browser work itself is done by the agent through claude-chrome. This
// module is the deterministic brain of the loop: given the visible text, the URL
// and the extracted fields, it says whether the page is an application form, a
// login, an account-creation step, an email-verification step, or a park.
import { classifyAccountStep, classifyChallenge, classifyPage } from './classify.mjs';
import { accountHost } from './account.mjs';

/** Build a park decision with a stable code and an operator-facing reason. */
function park(code, reason) {
  return { action: 'park', code, reason };
}

/**
 * Decide the next action for the current page.
 *
 * Order matters: undismissable walls (bot wall, captcha, closed posting) win
 * first; then account/verification steps; then an ordinary application form.
 * Text that merely mentions "sign in" does not turn a real form into a login
 * wall — only a password control does, which is how the classifier works.
 *
 * @param {{
 *   pageText?: string,
 *   url?: string,
 *   requestedUrl?: string,
 *   fields?: Array<{kind?: string, label?: string}>,
 *   fieldsKnown?: boolean,
 *   widgetPresent?: boolean,
 *   accountExists?: boolean,
 *   host?: string,
 * }} input
 * @returns {{action: 'fill'|'extract'|'captcha'|'login'|'create_account'|'verify_email'|'park', code?: string, kind?: string, inputId?: string|null, reason?: string, host?: string, fallback?: string}}
 */
export function decideNextStep({
  pageText = '',
  url = '',
  requestedUrl = '',
  fields = [],
  fieldsKnown = false,
  widgetPresent = false,
  accountExists = false,
  host = '',
} = {}) {
  const list = Array.isArray(fields) ? fields : [];
  const where = host || accountHost(url) || url;
  const page = classifyPage({
    text: pageText,
    url,
    requestedUrl,
    hasFormFields: list.length > 0,
  });

  if (page === 'botwall') {
    // Some interstitials are solvable by a person (Cloudflare's challenge);
    // hard denials are not, and handing those off would only strand the run.
    if (/\bchecking your browser\b|\bjust a moment\b|\bcf-chl\b|__cf_chl|please enable (?:js|javascript)/i.test(pageText)) {
      return { action: 'captcha', kind: 'botwall', host: where };
    }
    return park('BOT_WALL', `bot wall at ${where}; complete the check in Chrome, then rerun this job`);
  }
  if (page === 'captcha') {
    return { action: 'captcha', kind: 'text', host: where };
  }
  if (page === 'closed') {
    return park('CLOSED', `posting closed or no longer accepting applications at ${url}`);
  }

  const challenge = classifyChallenge({ text: pageText, fields: list });
  if (challenge) {
    return { action: 'captcha', kind: challenge.kind, inputId: challenge.inputId, host: where };
  }
  if (widgetPresent) {
    return { action: 'captcha', kind: 'widget', host: where };
  }

  const account = classifyAccountStep({ text: pageText, fields: list });

  if (account === 'phone_verify') {
    return park(
      'PHONE_VERIFICATION',
      `phone/SMS verification at ${url}; this skill reads email only, so verify the phone yourself and rerun`,
    );
  }

  if (account === 'sso_only') {
    return park(
      'SSO_ONLY',
      `social sign-in only at ${url}; sign in yourself, then rerun this job`,
    );
  }

  if (account === 'verify_email') {
    return { action: 'verify_email', host: where };
  }

  if (account === 'create_account') {
    // An account this skill already knows about means sign in, never a second
    // registration on the same board.
    if (accountExists) {
      return { action: 'login', host: where, fallback: null, reason: 'account already recorded for this host' };
    }
    return { action: 'create_account', host: where };
  }

  if (account === 'login') {
    // Try the stored credentials first. When the skill has no record yet, a
    // failed sign-in may mean the board already has an account made outside the
    // skill, so the caller may then attempt account creation.
    return {
      action: 'login',
      host: where,
      fallback: accountExists ? null : 'create_account',
    };
  }

  if (list.length > 0) return { action: 'fill', host: where };

  // Before extraction, an empty field list proves nothing: the page may still
  // hold a login form or an application the text does not describe. Only after
  // a real extraction can an empty list mean "no form".
  if (!fieldsKnown) return { action: 'extract', host: where };

  return park('NO_FORM', `no application form or account step found at ${url}; inspect the page, then rerun this job`);
}
