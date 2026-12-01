# Third-Party Licenses & Notices

The `@ai-floor-planner/structural-engine` package executes in Node.js/browser TypeScript with strictly permissive (MIT / BSD / Apache-2.0) built-in FEA, Bar Bending Schedule, and reinforcement detailing logic, and optionally bridges to an MIT/BSD-licensed Python solver microservice.

Zero GPL, AGPL, LGPL-only, or LibreDWG packages are used anywhere in this workspace or Python solver runtime.

| Package | Version | License | Role |
|---|---|---|---|
| `PyNiteFEA` | `3.2.1` | MIT | Optional 3D P-Delta frame + shear-wall quad plate FEA engine |
| `structural-lib-is456` | `0.31.1` | MIT | Optional IS 456:2000 RC beam detailing and BBS reference |
| `fastapi` | `>=0.115,<1` | MIT | Local Python structural microservice HTTP API |
| `uvicorn` | `>=0.30,<1` | BSD-3-Clause | ASGI server for local structural microservice |
| `numpy` | `>=1.26,<3` | BSD-3-Clause | Dense & vectorized linear algebra |
| `scipy` | `>=1.11,<2` | BSD-3-Clause | Sparse linear system solver |
| `matplotlib` / `prettytable` / `pillow` | transitive | PSF / BSD-3-Clause / MIT-CMU | PyNiteFEA optional utilities |
