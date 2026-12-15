# POS device onboarding and Windows delivery

The provider-neutral enrollment runs in the existing POS bridge host. Its local credential (`device-credentials.json`) is independent from PGW pairing (`bridge-credentials.json`). Diagnostics-only hosts reject card commands; enrollment never changes cloud payment settings. Paired PGW hosts continue their original financial protocol and journal.

## Build and delivery

Run the manual `POS device Windows candidate` workflow on the exact reviewed commit. It builds on Windows using Node 22, installs Windows-native dependencies, runs unit tests and starts the packaged neutral host as a smoke check. It uploads a ZIP, optional IExpress EXE, SHA256SUMS.txt and candidate manifest. The ZIP contains `install-device.cmd` and the neutral enrollment command. The legacy Android PGW installer remains available separately for existing callers.

The CI artifact is an **unsigned candidate**, not a publicly released or certified installer. Before setting any Admin installer URL, the release owner must:

1. Retrieve the exact CI artifact, verify the ZIP's SHA-256 and commit, inspect no `.env`, credentials or payment journal was included.
2. Sign release executables/scripts through the organization's code-signing process. Repackage if payload changes, then regenerate SHA-256. Keep the final manifest and package together.
3. Test actual Windows 11 x64 install, automatic logon startup and reboot, real printer, PosAPI and selected payment provider. CI does not replace this test.
4. Host the final versioned artifact over HTTPS. Configure Admin's download metadata only after final hash/version are known; do not point users to a missing artifact or label an unsigned candidate as signed.

Windows 7/8 and ARM hosts are outside this installer. PosAPI redistribution and unattended-install conditions remain subject to official vendor confirmation; this package detects an operator-installed PosAPI and never invents silent switches.

## Cashier setup

1. In Admin partner profile, start or resume **Касс холбох**, select/create branch and register, explicitly select services and payment provider.
2. On an idle Windows 11 x64 cashier PC, verify and extract the delivered ZIP; run `install-device.cmd`. An existing unresolved terminal operation blocks replacement. Never delete a lock or journal to bypass it.
3. Copy the **device** link/code from the wizard into the enrollment prompt. This differs from the PAX PGW pairing code. Credentials are stored outside the install folder under the existing bridge data directory and must never be pasted into a browser, chat or log bundle.
4. The installer registers the same existing startup task, starts the host and displays the result. Reboot the PC and sign in. A `STARTUP_VERIFIED` pass requires a later OS boot observed by the scheduled startup launcher; starting the EXE manually alone does not pass this check.
5. Install PosAPI using official instructions if selected. Fill expected POS number and merchant TIN in Admin. Signed device diagnostics compare `/rest/info` merchant entries exactly; reachable PosAPI or matching operator TIN alone does not pass.
6. Complete the physical print confirmation in Admin. This agent never claims a physical paper print happened from a spooler response.

## Monitoring and recovery

Reports go outbound over HTTPS; loopback 7080/7420 stay private. Each report is HMAC-signed, enrollment-scoped, sequenced and tied to the current effective configuration fingerprint. Sequence is persisted before sending, so restart cannot reuse an accepted sequence. A lost response can skip a number safely. Network errors retry on the next interval without changing payments or local journals.

Admin's own localhost is never remote evidence. Device health says only that the reporting host is running. Browser app, terminal bank approval, printer paper and merchant approval remain distinct facts. A config change can require another reporting cycle. A diagnostic enrollment 401/410 stops its loop; reconnect explicitly from Admin. Existing PGW credentials remain separate.

If a rollout fails, keep the last known-good package and data directory, reconcile all payments, and restore code only. Do not restore an old sequence/credential state or clear the financial journal. Revocation/replacement must be explicit and guarded on the server as well as locally. Remote restarts/updates are outside this read-only monitoring release.

## Evidence recorded for release acceptance

Keep commit/version/hash, signing result, OS/build/architecture, install/reboot time, Admin fresh report, exact POS/TIN match, physical print acceptance and provider-specific test result. Never include tokens, PAN/CVV, raw journals or receipt bodies. Without the Windows/hardware/signing checks, report deployment as code prepared with external gates pending.


## Local nama acceptance and developer startup

Only a loopback PostgreSQL database is permitted by the nama fixture scripts. Existing two nama registers are preserved; the fixture uses `local-nama-onboarding-retail`. Start from the repository root:

```sh
MGL_LOCAL_DEV=true pnpm --filter @mgl/api exec tsx src/scripts/setup-nama-local-pos.ts
MGL_LOCAL_DEV=true POS_ALLOW_SIMULATION=true APP_ENV=development pnpm --filter @mgl/api dev
pnpm --filter @mgl/admin dev
pnpm --filter @mgl/pos dev
```

API needs `POS_DEVICE_ROOT_KEY` (independent random32+characters). Keep it in ignored local configuration; never commit or reuse the authentication key. Local background reconciliation and mail remain disabled unless explicitly opted in with `MGL_LOCAL_BACKGROUND_JOBS=true`.

Open Admin3001 → nama → Касс холбох and resume the local fixture session. **Local QR тест хийх** creates a1MNT simulated invoice with no bank request/sale/tax; it is not a scannable bank QR and does not verify a real merchant account. Use real provider sandbox credentials and separate operator acceptance for bank QR certification.

Repeatable local API acceptance:

```sh
MGL_LOCAL_DEV=true pnpm --filter @mgl/api exec tsx src/scripts/check-nama-local-pos.ts
```

This script keeps a local fixture session/invoices visibly marked simulation. It checks retry/status/CAS and verifies no sale was created. It never changes the existing two nama registers' card/eBarimt credentials. Use existing local admin credentials in the browser; API tests do not provision a browser login bypass.

## Staged production release checklist

1. Assemble a reviewed release containing only onboarding changes and their exact dependencies. Do not publish an unrelated dirty working tree.
2. Apply additive bridge/device/setup migrations through the normal migration release process, generate Prisma, build types/API/Admin and run guarded integration checks. Runtime table verification must pass.
3. Keep `POS_ONBOARDING_ENABLED=false`; provision a dedicated strong `POS_DEVICE_ROOT_KEY` and an explicit expected agent version. Existing PGW key/credentials/journals are unchanged.
4. Produce, sign, host and verify the Windows artifact; then set `POS_DEVICE_INSTALLER_URL`, `POS_DEVICE_INSTALLER_SHA256` and version. Until then Admin truthfully reports installer unavailable.
5. Pilot one store and one restaurant: install/reboot, stale/replayed/wrong-device report rejection, exact tax identity/approval, selected bank sandbox, printer observation AND physical print, offline/recovery, cancelled setup preserving business data.
6. Enable the feature for the controlled admin rollout only after acceptance. Observe issues and grouped offline symptoms. No external notification channel or unattended restart/update is enabled by this release.
7. For rollback turn the feature gate off and keep additive tables and journals; use an idle-device code rollback only after reconciling payments. Do not rotate either root key or roll back device sequence state as an incident workaround.
