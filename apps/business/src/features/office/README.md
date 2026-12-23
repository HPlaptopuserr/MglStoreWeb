# Office workspace

`/office` is a focused web workspace for the same organizations and tasks used by
MGL Business mobile. `/office/login` uses the existing `/auth/login` credentials
and the existing HttpOnly workforce session cookie. Organization selection uses
the existing authenticated organization-switch flow. It does not create a new
account system or grant access to attendance administration.

## Roles and shared data

Authorization uses active database membership, not a job title or a client-side
role claim. A CEO/director job title alone does not grant Owner financial access.

| Role | Work plans | Financial information |
| --- | --- | --- |
| OWNER | Assign, monitor and review company tasks; own assigned work | Annual/day revenue plans, actual income, monthly actual expenses and annual result |
| ADMIN | Assign permitted staff, monitor and review tasks; own assigned work | No Owner finance access |
| STAFF | Own assigned tasks, subtasks, comments and completion submission | No company financial information or other assignees' private evidence |

Task access continues to respect the organization's task feature setting and
existing task privacy and assignment policies. Attendance remains behind its
existing separate permissions. Owner finance uses its existing Owner-only API;
it must not acquire a dependency on the task feature being enabled.

The narrow `/api/office` server proxy checks the selected organization, current
membership, allowed methods and paths, and same-origin mutations. Task-ID actions
must also belong to that selected organization. Responses use a minimal Office
task representation instead of exposing legacy peer contact details.

## Work without duplicate reporting

1. A manager enters a task once: title, assignee and deadline, with optional
   description and subtasks. A year-end deadline can represent an employee's
   annual work goal without creating a separate KPI ledger.
2. The employee sees their assigned work and updates the existing task or
   subtasks. Web and mobile operate on the same records.
3. Completion is submitted through the existing evidence workflow. Submitted
   (`PENDING_REVIEW`) and approved (`DONE`) are distinct.
4. Management reviews the submission using the existing approval workflow.
   Progress is derived from actual assignment states; cancelled assignments are
   excluded and unapproved submissions are not counted as approved completion.

Employees are not asked to re-enter revenue or submit a second daily report.
This release does not attribute company sales to an employee without a reliable
source in the existing data model.

## Financial scope

Annual and daily revenue targets are independent Owner-entered values. Actual
income reuses completed POS and paid online sales. Annual income also includes
manually recorded monthly other income; that monthly amount is not allocated to
individual days. Reporting boundaries use Asia/Ulaanbaatar.

Operating costs are entered as confirmed monthly amounts. Salary, employer
insurance, bonuses, rent, utilities, cleaning, food, supplies and other expenses
are grouped for readability. Employer insurance is an actual amount, not a
guessed percentage. Product cost remains separate. Older clients preserve the
new optional cost fields when they do not submit them.

Base employee salary expenses are preserved from the existing monthly finance
records. This web editor does not change those salary snapshots. Enter them in
MGL Business mobile's **Сарын санхүү, ажилтны цалин** section. The attendance
website's payroll-account editor only changes bank details, not salary expense.
A displayed zero salary amount may mean that salary expenses have not yet been
entered; it is not proof that the organization has no payroll costs. The current
Office member picker deliberately exposes no salary-member/history editing
contract, so a safe web payroll editor remains a separate, focused enhancement.

Unknown product costs or unreviewed expense months prevent a confirmed annual
profit/loss result. Online orders currently have no cost snapshot, so their
costs remain explicitly incomplete. Monthly costs cannot produce a truthful
daily expense/profit figure; the UI states that it is unavailable rather than
averaging annual or monthly costs across days. Financial edits retain version
checks and require a reload after a conflict.

## Remaining friction and next step

The current shared completion API requires 1–4 images. Comments are not an
alternative completion-evidence record. Therefore this release should not be
described as evidence-free or frictionless for digital office work.

A concrete next step is a task-level evidence policy selected by management:
no attachment, a completion note, or an image/file when the task needs proof.
That policy should preserve submission/approval audit history and be implemented
consistently in web and mobile. It should not impose a blanket photo or separate
attendance-reporting requirement on every office task. This is a recommendation,
not functionality implemented by this workspace.
