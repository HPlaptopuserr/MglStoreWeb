# Employee payroll costs

`/api/business/organizations/:organizationId/members/:employeeId/compensation`
uses employee user IDs, live selected-organization membership, and the persisted
OWNER/GENERAL_DIRECTOR roles. This is a narrow financial permission: it does not
grant staff administration, contract authoring, bank access, or attendance edits.
Existing OWNER/ADMIN contract authoring and both signatures remain required.

## Contract bonus and additional awards

New contract drafts accept `monthlyBonus: { amountMnt, condition }`. It is rendered
under additional conditions in Word/review/PDF and is covered by the document
fingerprint. Older drafts/clients may omit the field; an older editor preserves
an existing structured bonus. Accepted contracts are not edited in place.
Legacy free text is never interpreted as a monetary rule.

The selected month's applicable positive contract bonuses need an explicit
AWARDED amount/note or NOT_AWARDED reason. An unreviewed condition blocks recording.
Partial-month bonus awards are reviewed explicitly; the calculator does not
invent proration or infer that a condition was met. Additional, post-contract
awards have a separate amount/reason and apply only to the selected month.

## Calculation and recording

GET with `?month=YYYY-MM` returns settings, applicable definitions, a preview,
the existing recorded snapshot and recorded annual totals. PUT saves versioned
settings. PUT `/records/:month` explicitly records/replaces the reviewed preview
using settingsVersion, recordVersion and sourceKey. A record is a business cost,
not evidence of a salary payment or bank transfer.

The base is the existing closed-attendance/paid-leave payroll estimate. Live
counters are excluded, unclassified leave blocks recording, and overtime pay is
not guessed from an attendance-minute metric. Bonuses are added once. Employer
insurance uses an explicitly configured, effective-month percentage and optional
base bounds; missing salary or percentage leaves dependent totals unknown.
Money uses Decimal, half-up to two decimal places.

Rates/bounds are business-configured policy, not an automatic statutory filing
engine. The [Social Insurance General Law](https://legalinfo.mn/mn/detail?lawId=16760148379551)
contains effective-dated changes; verify the applicable policy instead of
hard-coding a universal rate. Employee withholding rates are independent.

## Accounting integrity

Settings and recorded costs are separate. Annual finance sums manual salaries
and posted profile costs once; unsaved/unposted previews never become expenses.
Profile annual totals describe profile-recorded snapshots only. Recording does
not create an OrganizationFinanceMonth or imply that other monthly costs have
been reviewed. Existing profit/completeness gates remain authoritative.

Both manual monthly editors and profile recording use the same organization-month
transaction lock and Serializable writes. Duplicate same-employee salary sources,
unresolved orphaned manual salaries and mixed unallocated manual bonus/insurance
aggregates return an actionable conflict. Source/version changes require reload;
no existing financial values are silently replaced or reconciled.

EmployeePayrollSettings follows membership deletion. EmployeePayrollRecord and
PrivatePayrollAudit retain organization, employee, membership/name and calculation
snapshots without a membership foreign key. Audit payloads are not exposed through
the general workforce audit API. Re-recording replaces the current period version
and appends a private audit record; it does not append duplicate annual costs.

Migration: `20261223120000_employee_payroll_posting` adds only the three new tables
and their indexes/foreign keys. It does not backfill actual payroll or policy rates.

## Contractual annual estimate

Owner finance additionally exposes `contractSalaryBudget`, independently of
`contractSalaryFund` (the selected day's monthly basis) and recorded expenses.
`CALENDAR_DAYS` means each effective monthly rate is weighted by covered civil
days divided by that month's calendar days, then rounded half-up to cents per
employee/month before summing. For example, a 3,000,000 MNT contract starting
2026-12-03 estimates 2,806,451.61 MNT for 2026, and 36,000,000 MNT for a full 2027.
This is a contractual estimate, not earned attendance payroll, a posted cost or a
payment. It does not include bonuses or employer insurance.

`CURRENT_ROSTER` includes active, nondeleted members/users of the active
organization. It is not a reconstruction of former/deleted staff history.
Employment end is an inclusive upper bound. Each civil day selects the latest
started accepted agreement (signature and ID break ties) before testing expiry;
an expired replacement never revives an older overlapping contract. Future
accepted agreements within the selected year are included. No financial record
is created, and recorded expense/profit/completeness calculations are unchanged.
