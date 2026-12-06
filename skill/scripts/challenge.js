// skill/scripts/challenge.js
// Browser body script: report whether a human challenge is present and whether
// it looks solved. Used before submit and once per poll while paused.
//
// Completion value:
// { present, widgetCount, submitDisabled, captchaInputFilled, url }
//
// `present` covers reCAPTCHA/hCaptcha/Turnstile widgets and Cloudflare's
// interstitial iframe. A captcha-labelled text field is already reported by
// extract.js and classified by flow.mjs; `captchaInputFilled` covers that case
// while waiting.
(function jaChallenge() {
  const WIDGET_SRC = /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i;

  function jaDeepQueryAll(root, selector) {
    const found = [];
    const visit = (node) => {
      if (!node || typeof node.querySelectorAll !== 'function') return;
      const matches = node.querySelectorAll(selector);
      for (let i = 0; i < matches.length; i++) found.push(matches[i]);
      const all = node.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) visit(all[i].shadowRoot);
      }
    };
    visit(root);
    return found;
  }

  const frames = jaDeepQueryAll(document, 'iframe[src]')
    .map(function (frame) { return frame.getAttribute('src') || ''; })
    .filter(function (src) { return WIDGET_SRC.test(src); });

  const widgets = jaDeepQueryAll(
    document,
    '.g-recaptcha, [data-sitekey], .h-captcha, .cf-turnstile',
  );

  const submits = jaDeepQueryAll(document, 'button, input[type="submit"]');
  const submit = submits.find(function (el) {
    const text = String(el.textContent || '') + ' ' + String(el.value || '');
    return /submit|apply/i.test(text);
  }) || null;

  const captchaInput = jaDeepQueryAll(document, 'input').find(function (el) {
    const haystack = [
      el.getAttribute('aria-label') || '',
      el.getAttribute('name') || '',
      el.getAttribute('id') || '',
    ].join(' ');
    return /captcha|human verification/i.test(haystack);
  }) || null;

  return {
    present: frames.length > 0 || widgets.length > 0,
    widgetCount: frames.length + widgets.length,
    submitDisabled: submit ? Boolean(submit.disabled) : true,
    captchaInputFilled: captchaInput ? String(captchaInput.value || '').trim().length > 0 : false,
    url: location.href,
  };
})();
