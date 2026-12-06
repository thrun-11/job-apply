// test/flow.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyAccountStep } from '../scripts/classify.mjs';
import { decideNextStep } from '../scripts/flow.mjs';

const field = (label, kind = 'text') => ({ id: label, label, kind });

test('classifies sign-in, sign-up and email verification steps', () => {
  assert.equal(
    classifyAccountStep({ text: 'Sign in to your account', fields: [field('Email', 'email'), field('Password', 'password')] }),
    'login',
  );
  assert.equal(
    classifyAccountStep({
      text: 'Create an account',
      fields: [field('Email', 'email'), field('Password', 'password'), field('Confirm password', 'password')],
    }),
    'create_account',
  );
  assert.equal(
    classifyAccountStep({ text: 'We sent a verification code to your email', fields: [field('Code')] }),
    'verify_email',
  );
  assert.equal(
    classifyAccountStep({ text: 'Verify your phone number', fields: [field('SMS code')] }),
    'phone_verify',
  );
  assert.equal(
    classifyAccountStep({ text: 'Continue with Google', fields: [] }),
    'sso_only',
  );
});

test('fills an ordinary application form', () => {
  assert.deepEqual(
    decideNextStep({
      pageText: 'Apply for this job',
      url: 'https://boards.greenhouse.io/acme/jobs/1',
      fields: [field('First name'), field('Email', 'email')],
    }),
    { action: 'fill', host: 'boards.greenhouse.io' },
  );
});

test('a header sign-in link does not turn a form into a login wall', () => {
  const decision = decideNextStep({
    pageText: 'Sign in  Apply for this job  First name  Email',
    url: 'https://jobs.lever.co/acme/1/apply',
    fields: [field('First name'), field('Email', 'email')],
  });
  assert.equal(decision.action, 'fill');
});

test('creates an account only when none is recorded, otherwise signs in', () => {
  const page = {
    pageText: 'Create your candidate profile',
    url: 'https://acme.wd1.myworkdayjobs.com/apply',
    fields: [field('Email', 'email'), field('Password', 'password'), field('Confirm password', 'password')],
  };
  assert.equal(decideNextStep({ ...page, accountExists: false }).action, 'create_account');
  assert.equal(decideNextStep({ ...page, accountExists: true }).action, 'login');
});

test('an unknown login wall falls back to account creation after a failed sign-in', () => {
  const decision = decideNextStep({
    pageText: 'Sign in',
    url: 'https://jobs.smartrecruiters.com/acme/1',
    fields: [field('Email', 'email'), field('Password', 'password')],
    accountExists: false,
  });
  assert.equal(decision.action, 'login');
  assert.equal(decision.fallback, 'create_account');
});

test('asks for email verification when the page prompts for a code', () => {
  const decision = decideNextStep({
    pageText: 'Check your email. We sent you a verification code.',
    url: 'https://acme.keka.com/verify',
    fields: [field('Verification code')],
  });
  assert.equal(decision.action, 'verify_email');
});

test('hands solvable challenges to the human and parks hard walls', () => {
  const captchaText = decideNextStep({
    pageText: 'Verify you are human',
    url: 'https://x.example/apply',
    fields: [],
  });
  assert.equal(captchaText.action, 'captcha');
  assert.equal(captchaText.kind, 'text');

  const botCheck = decideNextStep({
    pageText: 'Checking your browser before accessing',
    url: 'https://x.example/apply',
    fields: [],
  });
  assert.equal(botCheck.action, 'captcha');
  assert.equal(botCheck.kind, 'botwall');

  const denied = decideNextStep({
    pageText: 'Access to this page has been denied',
    url: 'https://x.example/apply',
    fields: [],
  });
  assert.equal(denied.action, 'park');
  assert.equal(denied.code, 'BOT_WALL');

  assert.equal(
    decideNextStep({ pageText: 'We sent an SMS code to verify your phone', url: 'https://x.example/apply', fields: [] }).code,
    'PHONE_VERIFICATION',
  );
  assert.equal(
    decideNextStep({ pageText: 'Continue with Google to apply', url: 'https://x.example/apply', fields: [] }).code,
    'SSO_ONLY',
  );
  assert.equal(
    decideNextStep({ pageText: 'This job is no longer accepting applications', url: 'https://x.example/apply', fields: [] }).code,
    'CLOSED',
  );
});

test('a captcha control is a handoff, even when the page text never says captcha', () => {
  const decision = decideNextStep({
    pageText: 'Apply for this job',
    url: 'https://identixweb.keka.com/careers/applyjob/98602',
    fields: [field('First Name'), field('Captcha', 'text')],
    fieldsKnown: true,
  });
  assert.equal(decision.action, 'captcha');
  assert.equal(decision.kind, 'field');
  assert.equal(decision.inputId, 'Captcha');
});

test('parks a page with neither a form nor an account step once fields are known', () => {
  const decision = decideNextStep({
    pageText: 'Welcome',
    url: 'https://x.example/apply',
    fields: [],
    fieldsKnown: true,
  });
  assert.equal(decision.action, 'park');
  assert.equal(decision.code, 'NO_FORM');
});

test('asks for extraction when fields have not been read yet', () => {
  const decision = decideNextStep({ pageText: 'Welcome', url: 'https://x.example/apply' });
  assert.equal(decision.action, 'extract');
});

test('a DOM captcha widget is a handoff', () => {
  const decision = decideNextStep({
    pageText: 'Apply for this job',
    url: 'https://acme.example/apply',
    fields: [field('First Name')],
    fieldsKnown: true,
    widgetPresent: true,
  });
  assert.equal(decision.action, 'captcha');
  assert.equal(decision.kind, 'widget');
});

test('a confirm-your-email field on a form is not a verification step', () => {
  const decision = decideNextStep({
    pageText: 'Easy Apply. Personal information. First name, Last name, Email, Confirm your email, City, Phone number.',
    url: 'https://jobs.smartrecruiters.com/acme/1',
    fields: [field('First name'), field('Email', 'email'), field('Confirm your email', 'email')],
    fieldsKnown: true,
  });
  assert.equal(decision.action, 'fill');
});
