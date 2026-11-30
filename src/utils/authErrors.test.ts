import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyGoogleSignInError, extractFirebaseAuthCode } from './authErrors';

test('extractFirebaseAuthCode reads code property or message tag', () => {
  assert.equal(extractFirebaseAuthCode({ code: 'auth/unauthorized-domain' }), 'auth/unauthorized-domain');
  assert.equal(
    extractFirebaseAuthCode(new Error('Firebase: Error (auth/popup-blocked).')),
    'auth/popup-blocked'
  );
});

test('classifyGoogleSignInError provides actionable domain guidance on deployed preview URL', () => {
  const info = classifyGoogleSignInError(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    {
      hostname: 'ais-pre-fy4ahnzye4fudgkllawezu-963907323857.europe-west2.run.app',
      inIframe: false,
      projectId: 'tranquil-adapter-ng33w',
    }
  );
  assert.equal(info.actionType, 'unauthorized_domain');
  assert.equal(info.hostname, 'ais-pre-fy4ahnzye4fudgkllawezu-963907323857.europe-west2.run.app');
  assert.match(info.message, /Authorized domains/i);
  assert.equal(
    info.consoleUrl,
    'https://console.firebase.google.com/project/tranquil-adapter-ng33w/authentication/settings'
  );
});

test('classifyGoogleSignInError triggers redirect fallback outside iframe when popup is blocked', () => {
  const standalone = classifyGoogleSignInError(
    { code: 'auth/popup-blocked' },
    { hostname: 'ais-pre.example.run.app', inIframe: false }
  );
  assert.equal(standalone.actionType, 'retry_redirect');

  const embedded = classifyGoogleSignInError(
    { code: 'auth/popup-blocked' },
    { hostname: 'ais-pre.example.run.app', inIframe: true }
  );
  assert.equal(embedded.actionType, 'popup_blocked_iframe');
});
