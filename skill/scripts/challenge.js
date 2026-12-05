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

  const frames = Array.from(document.querySelectorAll('iframe[src]'))
    .map(function (frame) { return frame.getAttribute('src') || ''; })
    .filter(function (src) { return WIDGET_SRC.test(src); });

  const widgets = Array.from(
    document.querySelectorAll('.g-recaptcha, [data-sitekey], .h-captcha, .cf-turnstile'),
  );

  const submits = Array.from(document.querySelectorAll('button, input[type="submit"]'));
  const submit = submits.find(function (el) {
    const text = String(el.textContent || '') + ' ' + String(el.value || '');
    return /submit|apply/i.test(text);
  }) || null;

  const captchaInput = Array.from(document.querySelectorAll('input')).find(function (el) {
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
