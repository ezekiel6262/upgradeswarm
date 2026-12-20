## UpgradeSwarm report

**5 of 9 upgrades landed** and verified together with `npm run build && npm test`. 2 needed no code changes, 3 were repaired by fix agents, 4 could not be done safely. 0 security advisories resolved. Wall time 5m 28s.

| Package | Upgrade | Type | Security | Result | Code changes | Models |
|---|---|---|---|---|---|---|
| `content-disposition` | 1.0.1 → 3.1.0 | major |  | ❌ not landed | – | deepseek-v4p1-flash-1214-ultrafast |
| `content-type` | 1.0.5 → 3.1.1 | major |  | ❌ not landed | – | glm-5p3, deepseek-v4p1-flash-1214-ultrafast |
| `encodeurl` | 2.0.0 → 3.0.1 | major |  | 🛠️ fixed (attempt 1) | 1 file(s), +1/−1 | deepseek-v4p1-flash-1214-ultrafast |
| `fresh` | 0.5.2 → 3.0.0 | major |  | ❌ not landed | – | deepseek-v4p1-flash-1214-ultrafast |
| `statuses` | 2.0.2 → 3.0.0 | major |  | 🛠️ fixed (attempt 1) · edited test setup | 3 file(s), +5/−5 | deepseek-v4p1-flash-1214-ultrafast |
| `type-is` | 2.1.0 → 3.0.0 | major |  | ❌ not landed | – | deepseek-v4p1-flash-1214-ultrafast |
| `vary` | 1.1.2 → 2.0.0 | major |  | 🛠️ fixed (attempt 1), re-resolved at merge | 1 file(s), +1/−1 | deepseek-v4p1-flash-1214-ultrafast |
| `koa-compose` | 4.1.0 → 4.3.1 | minor |  | ✅ clean | – | – |
| `accepts` | 1.3.8 → 1.3.9 | patch |  | ✅ clean | – | – |

### What the agents changed

- **encodeurl**: encodeurl 3.x is now ESM-only and exports a named `encodeUrl` function instead of a default CJS export. Updated lib/response.js to destructure the named export (`const { encodeUrl } = require('encodeurl')`), which works via Node's CJS interop with the ESM module. All checks pass. _(lib/response.js)_
- **statuses**: statuses 3.0.0 replaced the `empty`/`redirect` lookup maps with the `isEmpty(code)` / `isRedirect(code)` functions and dropped the callable default export (messages now live on `statuses.message`). I updated lib/response.js and lib/application.js to use `statuses.isEmpty(...)` / `statuses.isRedirect(...)`, and fixed the two test usages that called the old API (`statuses['700'] = ...` → `statuses.message['700'] = ...`). _(lib/application.js, lib/response.js, tests/unit/response/status.test.js)_
- **vary**: vary 2.0.0 is now an ESM-only package that exports named functions instead of a default function. Changed lib/response.js to destructure the named `vary` export (`const { vary } = require('vary')`), which keeps the existing `vary(this.res, field)` call site working unchanged. _(lib/response.js)_

### Needs a human

- **content-disposition** (1.0.1 → 3.1.0): Ran out of steps (30). content-disposition 3.x is ESM-only with named exports (`create`, `parse`, `format`) instead of a default callable, so `lib/response.js` now uses `const { create: contentDisposition } = require('content-disposition')` — that API fix is done. The remaining ~24 failures in `tests/unit/response/attachment.test.js` are behaviour changes in 3.x, not API changes: it no longer strips the path to a basename, no longer quotes token-safe filenames (`filename=malicious.html` vs `filename="malicious.html"`), rejects non-US-ASCII `fallback` strings (tests expect ISO-8859-1 fallbacks like `'£ and EURO rates.pdf'`), no longer lowercases `type`, and no longer throws on non-string `typ
- **content-type** (1.0.5 → 3.1.1): Ran out of steps (30). content-type 3.x's `parse()` now takes a header string (not a request object) and parses leniently, so I changed `lib/request.js:390` to `contentType.parse(this.get('content-type') || '')`; that fixes the API break and 644/645 tests pass. The one remaining failure is `tests/unit/request/charset.test.js:30-34`, which asserts `req.charset === ''` for `'application/json; application/text; charset=utf-8'` — 2.x threw on that malformed header, but 3.x accepts it and returns `charset: 'utf-8'`. That is a dependency behaviour change, not an API rename, so a human must decide whether to keep the strict assertion (and add validation in `req.charset`) or accept the new lenient p
- **fresh** (0.5.2 → 3.0.0): Ran out of steps (30). fresh 3.0.0 is ESM-only with named exports (`fresh(headers, res)`) and now requires `res` to be an object with a `getHeader(name)` method instead of a plain header map, so `lib/request.js`'s `const fresh = require('fresh')` and `fresh(this.header, this.response.header)` both fail. The remaining 3 test failures are `ctx.fresh`/`req.stale` tests that set an unquoted ETag (`'123'`) and expect `true`, but fresh 3.0.0 only matches strong quoted ETags (`'"123"'`), so the assertion behaviour changed, not just the API. Fix the import/call site (e.g. `const { fresh } = require('fresh')` and pass `{ getHeader: name => this.response.get(name) }`), then call give_up on the unquote
- **type-is** (2.1.0 → 3.0.0): Ran out of steps (30). type-is 3.0.0 dropped the callable default export and `.is` helper, replacing them with a `TypeIs` class plus `hasBody`/`normalize`/`match`; `TypeIs` also throws `Invalid mime type` for extension shorthands like `png`/`.png` unless you pass a `lookup` option (e.g. `mime-types`) to `normalize`. So `lib/request.js:678` and `lib/response.js:537` must build a `new TypeIs(types, { lookup })` matcher, use `request(req)`/`is(value)`, and map `undefined` back to `null`/`false` to keep Koa's documented return values. Note the tests assert `ctx.is('png') === 'png'` and `ctx.is('.png') === '.png'` (the original key is returned), so the matcher must preserve the caller's raw key r

### Review: edited test files

These fixes changed test files but no assertions (for example, test setup that used a removed API). What the tests expect is unchanged; the diff is in the patch.

- **statuses**: `tests/unit/response/status.test.js`

### Model routing (Fireworks Nexus)

302 model calls, 3,348,446 tokens. Upgrades that passed clean used zero tokens.

| Model | Calls | Tokens |
|---|---|---|
| deepseek-v4p1-flash-1214-ultrafast | 297 | 3,304,166 |
| glm-5p3 | 5 | 44,280 |

---
_Generated by UpgradeSwarm with Fireworks Nexus._
