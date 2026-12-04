// test/classify.test.mjs — page and submission classification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPage, classifySubmission } from '../scripts/classify.mjs';

test('recognizes closed postings, captchas and bot walls', () => {
  assert.equal(classifyPage({ text:'This job posting is no longer available', url:'https://x/jobs/1' }), 'closed');
  assert.equal(classifyPage({ text:'Please verify you are human', url:'https://x' }), 'captcha');
  assert.equal(classifyPage({ text:'Checking your browser before accessing', url:'https://x' }), 'botwall');
  assert.equal(classifyPage({ text:'Enter your email to sign in', url:'https://x/login' }), 'auth');
  assert.equal(classifyPage({ text:'', url:'https://acme.com/jobs/search', requestedUrl:'https://acme.com/jobs/1' }), 'closed');
  assert.equal(classifyPage({ text:'', url:'https://x/apply', hasFormFields:true }), 'form');
});

test('classifies submission outcomes', () => {
  assert.equal(classifySubmission({ pageText:'Thank you for applying!', url:'https://x/done', emailSubject:null, visibleErrors:[] }), 'confirmed');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/form', emailSubject:null, visibleErrors:[] }), 'unconfirmed');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/form', emailSubject:null, visibleErrors:['Email is required'] }), 'errors');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/form', emailSubject:'Application received', visibleErrors:[] }), 'confirmed');
});
