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

test('closed detection requires posting context', () => {
  assert.equal(classifyPage({ text:'Located at 404 Main Street. Apply for this role today.', url:'https://acme.com/jobs/1', hasFormFields:true }), 'form');
  assert.equal(classifyPage({ text:'Your cart has expired. Sign in to continue.', url:'https://acme.com/jobs/1' }), 'auth');
  assert.equal(classifyPage({ text:'This job posting has expired', url:'https://acme.com/jobs/1' }), 'closed');
  assert.equal(classifyPage({ text:'HTTP 404 handling experience required', url:'https://acme.com/jobs/1', hasFormFields:true }), 'form');
});

test('classifies submission outcomes', () => {
  assert.equal(classifySubmission({ pageText:'Thank you for applying!', url:'https://x/done', emailSubject:null, visibleErrors:[] }), 'confirmed');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/form', emailSubject:null, visibleErrors:[] }), 'unconfirmed');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/form', emailSubject:null, visibleErrors:['Email is required'] }), 'errors');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/form', emailSubject:'Application received', visibleErrors:[] }), 'confirmed');
});

test('confirmation URLs must be delimited path segments', () => {
  assert.equal(classifySubmission({ pageText:'', url:'https://x/application/thank-you', emailSubject:null, visibleErrors:[] }), 'confirmed');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/success/', emailSubject:null, visibleErrors:[] }), 'confirmed');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/confirm-your-email', emailSubject:null, visibleErrors:[] }), 'unconfirmed');
  assert.equal(classifySubmission({ pageText:'', url:'https://x/confirmation?token=1', emailSubject:null, visibleErrors:[] }), 'confirmed');
});
