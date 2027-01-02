import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const rx = require('rxjs');
const source = readFileSync(new URL('../src/app/@core/interceptors/error-handler.interceptor.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness() {
  const notices = [];
  const refresh = new rx.Subject();
  const auth = {
    sessionRevision: 1, getToken: 'session-a|1', getRefreshToken: 'refresh-a', renewals: 0, logouts: 0,
    setToken(value) { this.getToken = value; },
    setRefreshToken(value) { this.getRefreshToken = value; },
    refreshToken() { this.renewals++; return refresh; },
    logOut() { this.logouts++; this.sessionRevision++; this.getToken = null; this.getRefreshToken = null; },
  };
  const tokens = { auth: Symbol(), toast: Symbol(), router: Symbol(), features: Symbol(), live: Symbol() };
  const values = new Map([
    [tokens.auth, auth], [tokens.toast, { showNotification: (...args) => notices.push(args) }],
    [tokens.router, {}], [tokens.features, {}], [tokens.live, { refreshing: null }],
  ]);
  const mockRequire = (name) => {
    if (name === 'rxjs') return rx;
    if (name === '@angular/common/http') return { HttpStatusCode: { Unauthorized: 401, Forbidden: 403 } };
    if (name === '@angular/core') return { inject: (token) => values.get(token) };
    if (name === '@angular/router') return { Router: tokens.router };
    if (name === '@auth0/angular-jwt') return { JwtHelperService: class {
      decodeToken(token) { return { sid: token.split('|')[0] }; }
    } };
    if (name === '../live-data') return { LiveData: tokens.live };
    if (name.endsWith('/auth.service')) return { AuthenticationService: tokens.auth };
    if (name.endsWith('/toast.service')) return { ToastService: tokens.toast };
    if (name.endsWith('/features.service')) return { FeaturesService: tokens.features };
    return {};
  };
  const out = { exports: {} };
  vm.runInNewContext(compiled, { module: out, exports: out.exports, require: mockRequire, Date, Set, Error });
  const run = (url, next) => {
    const req = {
      url, method: 'GET', headers: { has: () => false },
      clone: (options) => ({ ...req, ...options }),
    };
    const result = { values: [], errors: [] };
    out.exports.errorHandlerInterceptor(req, next).subscribe({
      next: (value) => result.values.push(value), error: (error) => result.errors.push(error),
    });
    return result;
  };
  return { auth, refresh, notices, run };
}

const unauthorized = { status: 401, error: {} };
const fail = (error = unauthorized) => rx.throwError(() => error);
let h = harness();
h.auth.logOut();
h.run('/auth/logout', () => fail());
assert.equal(h.auth.logouts, 1);
assert.equal(h.notices.length, 0);
assert.equal(h.auth.renewals, 0);

h = harness();
const pending = new rx.Subject();
h.run('/staff/data', () => pending);
h.auth.logOut();
pending.error(unauthorized);
assert.equal(h.auth.logouts, 1);
assert.equal(h.notices.length, 0);

h = harness();
const original = new rx.Subject();
h.run('/staff/data', () => original);
h.auth.logOut();
h.auth.getToken = 'session-b|1';
h.auth.getRefreshToken = 'refresh-b';
original.error(unauthorized);
assert.equal(h.auth.logouts, 1);
assert.equal(h.notices.length, 0);

h = harness();
h.run('/staff/data', () => fail());
assert.equal(h.auth.renewals, 1);
h.auth.logOut();
h.refresh.next({ data: { accessToken: 'session-a|2', refreshToken: 'refresh-a2' } });
h.refresh.complete();
assert.equal(h.auth.getToken, null);
assert.equal(h.notices.length, 0);

h = harness();
const retry = (req) => req.setHeaders ? rx.of('retried') : fail();
const first = h.run('/staff/one', retry);
const second = h.run('/staff/two', retry);
assert.equal(h.auth.renewals, 1);
h.refresh.next({ data: { accessToken: 'session-a|2', refreshToken: 'refresh-a2' } });
h.refresh.complete();
assert.deepEqual(first.values, ['retried']);
assert.deepEqual(second.values, ['retried']);
assert.equal(h.auth.logouts, 0);

h = harness();
h.run('/staff/data', (req) => req.setHeaders ? fail({ status: 500 }) : fail());
h.refresh.next({ data: { accessToken: 'session-a|2', refreshToken: 'refresh-a2' } });
h.refresh.complete();
assert.equal(h.auth.logouts, 0);
assert.equal(h.notices.length, 0);

h = harness();
h.run('/staff/one', () => fail());
h.run('/staff/two', () => fail());
h.refresh.error(unauthorized);
assert.equal(h.auth.logouts, 1);
assert.equal(h.notices.length, 1);

h = harness();
const late = new rx.Subject();
const lateResult = h.run('/staff/data', (req) => req.setHeaders ? rx.of('retried') : late);
h.auth.getToken = 'session-a|2';
late.error(unauthorized);
assert.deepEqual(lateResult.values, ['retried']);
assert.equal(h.auth.renewals, 0);

h = harness();
const crossTab = new rx.Subject();
const crossTabResult = h.run('/staff/data', () => crossTab);
h.auth.getToken = 'session-b|1';
h.auth.getRefreshToken = 'refresh-b';
crossTab.error(unauthorized);
assert.equal(crossTabResult.errors.length, 1);
assert.equal(h.auth.renewals, 0);
assert.equal(h.auth.logouts, 0);

h = harness();
h.run('/staff/data', () => fail());
h.refresh.next({ data: { accessToken: 'session-a|2', refreshToken: 'refresh-a2' } });
h.refresh.complete();
assert.equal(h.auth.logouts, 1);
assert.equal(h.notices.length, 1);

console.log('Passed 10 staff session and logout scenarios.');
