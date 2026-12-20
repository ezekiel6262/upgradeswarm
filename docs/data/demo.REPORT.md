## UpgradeSwarm report

**10 of 10 upgrades landed** and verified together with `npm test`. 5 needed no code changes, 5 were repaired by fix agents, 0 could not be done safely. 37 security advisories resolved. Wall time 33.0s.

| Package | Upgrade | Type | Security | Result | Code changes | Models |
|---|---|---|---|---|---|---|
| `axios` | 0.21.1 → 1.22.0 | major | 🔒 11 high, 12 moderate, 1 low | ✅ clean | – | – |
| `lodash` | 4.17.15 → 4.18.1 | minor | 🔒 3 high, 2 moderate | ✅ clean | – | – |
| `jsonwebtoken` | 8.5.1 → 9.0.3 | major | 🔒 1 high, 2 moderate | ✅ clean | – | – |
| `semver` | 5.7.1 → 7.8.6 | major | 🔒 1 high, 1 moderate | ✅ clean | – | – |
| `node-fetch` | 2.6.1 → 3.3.2 | major | 🔒 1 high | 🛠️ fixed (attempt 1) | 1 file(s), +2/−1 | deepseek-v4p1-flash-1214-ultrafast |
| `uuid` | 3.4.0 → 14.0.3 | major | 🔒 1 moderate | 🛠️ fixed (attempt 1) | 1 file(s), +1/−1 | deepseek-v4p1-flash-1214-ultrafast |
| `minimist` | 1.2.5 → 1.2.8 | patch | 🔒 1 critical | ✅ clean | – | – |
| `chalk` | 4.1.2 → 6.0.1 | major |  | 🛠️ fixed (attempt 1) | 1 file(s), +2/−1 | deepseek-v4p1-flash-1214-ultrafast |
| `commander` | 2.20.3 → 15.1.0 | major |  | 🛠️ fixed (attempt 1) | 1 file(s), +2/−1 | deepseek-v4p1-flash-1214-ultrafast |
| `date-fns` | 1.30.1 → 4.4.0 | major |  | 🛠️ fixed (attempt 1), re-resolved at merge | 1 file(s), +2/−2 | deepseek-v4p1-flash-1214-ultrafast |

<details><summary>37 resolved advisories</summary>

**axios**: [GHSA-wf5p-g6vw-rhxx](https://github.com/advisories/GHSA-wf5p-g6vw-rhxx) moderate · [GHSA-cph5-m8f7-6c5x](https://github.com/advisories/GHSA-cph5-m8f7-6c5x) high · [GHSA-jr5f-v2jv-69x6](https://github.com/advisories/GHSA-jr5f-v2jv-69x6) high · [GHSA-3p68-rc4w-qgx5](https://github.com/advisories/GHSA-3p68-rc4w-qgx5) moderate · [GHSA-w9j2-pvgh-6h63](https://github.com/advisories/GHSA-w9j2-pvgh-6h63) moderate · [GHSA-pmwg-cvhr-8vh7](https://github.com/advisories/GHSA-pmwg-cvhr-8vh7) high · [GHSA-xhjh-pmcv-23jw](https://github.com/advisories/GHSA-xhjh-pmcv-23jw) low · [GHSA-m7pr-hjqh-92cm](https://github.com/advisories/GHSA-m7pr-hjqh-92cm) moderate · [GHSA-5c9x-8gcm-mpgx](https://github.com/advisories/GHSA-5c9x-8gcm-mpgx) moderate · [GHSA-vf2m-468p-8v99](https://github.com/advisories/GHSA-vf2m-468p-8v99) moderate · [GHSA-pf86-5x62-jrwf](https://github.com/advisories/GHSA-pf86-5x62-jrwf) high · [GHSA-6chq-wfr3-2hj9](https://github.com/advisories/GHSA-6chq-wfr3-2hj9) high · [GHSA-xx6v-rp6x-q39c](https://github.com/advisories/GHSA-xx6v-rp6x-q39c) moderate · [GHSA-43fc-jf86-j433](https://github.com/advisories/GHSA-43fc-jf86-j433) high · [GHSA-fvcv-3m26-pcqx](https://github.com/advisories/GHSA-fvcv-3m26-pcqx) moderate · [GHSA-62hf-57xw-28j9](https://github.com/advisories/GHSA-62hf-57xw-28j9) moderate · [GHSA-hfxv-24rg-xrqf](https://github.com/advisories/GHSA-hfxv-24rg-xrqf) high · [GHSA-p92q-9vqr-4j8v](https://github.com/advisories/GHSA-p92q-9vqr-4j8v) high · [GHSA-j5f8-grm9-p9fc](https://github.com/advisories/GHSA-j5f8-grm9-p9fc) high · [GHSA-3g43-6gmg-66jw](https://github.com/advisories/GHSA-3g43-6gmg-66jw) high · [GHSA-898c-q2cr-xwhg](https://github.com/advisories/GHSA-898c-q2cr-xwhg) moderate · [GHSA-pjwm-pj3p-43mv](https://github.com/advisories/GHSA-pjwm-pj3p-43mv) high · [GHSA-mmx7-hfxf-jppx](https://github.com/advisories/GHSA-mmx7-hfxf-jppx) moderate · [GHSA-7q8q-rj6j-mhjq](https://github.com/advisories/GHSA-7q8q-rj6j-mhjq) moderate

**lodash**: [GHSA-35jh-r3h4-6jhm](https://github.com/advisories/GHSA-35jh-r3h4-6jhm) high · [GHSA-p6mc-m468-83gw](https://github.com/advisories/GHSA-p6mc-m468-83gw) high · [GHSA-29mw-wpgm-hmr9](https://github.com/advisories/GHSA-29mw-wpgm-hmr9) moderate · [GHSA-r5fr-rjxr-66jc](https://github.com/advisories/GHSA-r5fr-rjxr-66jc) high · [GHSA-xxjr-mmjv-4gpg](https://github.com/advisories/GHSA-xxjr-mmjv-4gpg) moderate

**jsonwebtoken**: [GHSA-8cf7-32gw-wr33](https://github.com/advisories/GHSA-8cf7-32gw-wr33) high · [GHSA-hjrf-2m68-5959](https://github.com/advisories/GHSA-hjrf-2m68-5959) moderate · [GHSA-qwph-4952-7xr6](https://github.com/advisories/GHSA-qwph-4952-7xr6) moderate

**semver**: [GHSA-c2qf-rxjj-qqgw](https://github.com/advisories/GHSA-c2qf-rxjj-qqgw) high · [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) moderate

**node-fetch**: [GHSA-r683-j2x4-v87g](https://github.com/advisories/GHSA-r683-j2x4-v87g) high

**uuid**: [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) moderate

**minimist**: [GHSA-xvch-5gv4-984h](https://github.com/advisories/GHSA-xvch-5gv4-984h) critical

</details>

### What the agents changed

- **node-fetch**: node-fetch v3 is ESM-only, so `require('node-fetch')` returned a module namespace object instead of a callable fetch. In src/rates.js I replaced the require with the documented CommonJS interop wrapper `const fetch = (...args) => import('node-fetch').then(({ default: fetch }) => fetch(...args));`, keeping the project's CommonJS style and the existing getRate behaviour unchanged. _(src/rates.js)_
- **uuid**: uuid v14 no longer exposes the `uuid/v4` subpath (package is now ESM with an `exports` map), so I changed src/ids.js to use the named export from the package root: `const { v4: uuidv4 } = require('uuid');`. The rest of the code is unchanged and all tests pass. _(src/ids.js)_
- **chalk**: chalk 6 is ESM-only, so `require('chalk')` in Node 22 returns the module namespace object rather than the chalk instance (hence `chalk.red` being undefined). In src/format.js I now unwrap the default export (`require('chalk').default`), keeping the project's CommonJS style and the existing `chalk.red.bold(...)` API usage intact. _(src/format.js)_
- **commander**: commander 15 no longer exposes option values as properties on the Command instance, so src/cli.js now reads them via `program.opts()` (destructuring port, currency, verbose) instead of `program.port`/`program.currency`/`program.verbose`. All checks pass. _(src/cli.js)_
- **date-fns**: date-fns v4 no longer has a default export, so I switched to the named export (`const { format } = require('date-fns/format')`) and updated the format string from v1's `YYYY-MM-DD` to v4's `yyyy-MM-dd` (v4 tokens are case-sensitive; `YYYY`/`DD` are now week/year-of-week and day-of-year tokens). All checks pass. _(src/format.js)_

### Model routing (Fireworks Nexus)

42 model calls, 196,789 tokens. Upgrades that passed clean used zero tokens.

| Model | Calls | Tokens |
|---|---|---|
| deepseek-v4p1-flash-1214-ultrafast | 42 | 196,789 |

---
_Generated by UpgradeSwarm with Fireworks Nexus._
