import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const [product, origin, path, scope] of [
  ['docs', 'docs.googleapis.com', '/v1/documents', 'documents'],
  ['drive', 'www.googleapis.com', '/drive/v3', 'drive'],
  ['sheets', 'sheets.googleapis.com', '/v4/spreadsheets', 'spreadsheets'],
]) test(product + ' only requests its own API and one access level at a time', async () => {
  const dir = new URL('../plugins/google-' + product + '/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('plugin.json', dir), 'utf8'));
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.main, 'isolated.ts');
  const { default: describe } = await import(new URL(manifest.main, dir).href);
  assert.deepEqual(describe({}, { action: 'describe' }), { name: manifest.name });
  assert.throws(() => describe({}, { action: 'request' }));
  assert.equal(manifest.permissions.required.length, 1);
  const [grant] = manifest.permissions.required;
  assert.equal(grant.type, 'network.http');
  assert.equal(grant.rules.length, 1);
  const [rule] = grant.rules;
  assert.equal(rule.origin, 'https://' + origin);
  assert.equal(rule.path, path);
  assert.equal(rule.hostApi.identityOrigin, 'https://openidconnect.googleapis.com');
  assert.equal(rule.hostApi.identityPath, '/v1/userinfo');
  const auth = rule.hostApi.signIn;
  assert.equal(auth.tokenUrl, 'https://oauth2.googleapis.com/token');
  assert.equal(auth.authorizeUrl, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual(auth.scopes, ['openid']);
  const prefix = 'https://www.googleapis.com/auth/' + scope;
  assert.deepEqual(auth.access, [
    { scope: prefix + '.readonly', readOnly: true },
    ...(product === 'drive' ? [{ scope: prefix + '.file' }] : []),
    { scope: prefix },
  ]);
});
