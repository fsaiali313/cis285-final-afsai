# Feature plan: Close a group

Ali Fsai (afsai) · CIS 285 Software Engineering Tools · F1 · `feature/afsai-final`

## 1. Existing system

The [architecture diagram](../../design/final/architecture.puml) shows how the browser uses Next.js App Router pages and React components. The root layout (`src/app/layout.tsx`) installs the tRPC provider from `src/trpc/client.tsx`. Group pages share a client layout that fetches group data and provides it to the header and tab content. The tRPC app router (`src/trpc/routers/_app.ts`) mounts the groups and categories routers. The groups router composes the expenses, balances, stats, and activities subrouters. Procedures use shared validation, calculations, and data access in `src/lib`. The generated Prisma client connects to PostgreSQL through the PrismaPg adapter in `src/lib/prisma.ts`. The CSV and JSON routes under `src/app/groups/[groupId]/expenses/export/` also use Prisma directly for reads.

The [data model diagram](../../design/final/data-model.puml) follows `prisma/schema.prisma`. Groups own participants, expenses, and activities. An expense has one payer. The composite key of `ExpensePaidFor` gives each expense and beneficiary pair one row for its shares. Categories classify expenses, and documents may reference an expense. Each recurring link belongs to exactly one current-frame expense, which has at most one link. The optional `Expense.recurringExpenseLinkId` is a scalar. The relation is backed by the unique `RecurringExpenseLink.currentFrameExpenseId`. The diagram marks the optional Prisma category relation and the required PostgreSQL category foreign key. Activity stores participant and expense IDs as optional scalars.

**Add-expense request.** Under `src/app/groups/[groupId]/expenses/`, `create/page.tsx` renders `CreateExpenseForm`. The shared `expense-form.tsx` uses React Hook Form with `zodResolver(expenseFormSchema)` from `src/lib/schemas.ts`. The form converts money to minor units before `create-expense-form.tsx` sends form values, a group ID, an optional participant ID, and a client-generated expense ID through `trpc.groups.expenses.create`. The client batches requests over HTTP to `src/app/api/trpc/[trpc]/route.ts`, where the fetch adapter dispatches to `src/trpc/routers/groups/expenses/create.procedure.ts`. The procedure validates the IDs and shared expense schema before calling `createExpense` in `src/lib/api.ts`. The helper loads the group, checks payer and beneficiary membership, logs activity, then uses Prisma to create the expense, its shares and documents, and any initial recurring link in PostgreSQL. The procedure returns the saved ID. On success the form invalidates expense and stats queries and navigates back to the group.

## 2. Existing code I will change

| Existing file or directory | Current role and planned change |
| --- | --- |
| `prisma/schema.prisma` | Defines persisted group fields. Add the closure timestamp and generate a new migration. |
| `src/trpc/routers/groups/index.ts` | Registers group procedures. Add close and reopen mutations. `get.procedure.ts` already returns the full group via `getGroup`, so its result should carry the new field. |
| `src/lib/api.ts` | Owns expense writes, recurrence generation, group lookup, and participant edits. Add state transitions and transactional guards, scope expense lookup and writes to the group, and guard participant removals that could change expense data by cascade. The create, update, and delete expense procedures already delegate here. |
| `src/app/groups/[groupId]/group-header.tsx` | Renders the group name and tabs. Add the Closed banner and state action here so they are visible across group tabs. `layout.client.tsx` and `current-group-context.tsx` already share the group query result. |
| `src/app/groups/[groupId]/expenses/page.client.tsx` | Displays Add expense, receipt entry, export, and the list. Hide the first two controls while closed and keep export available. |
| `src/app/groups/[groupId]/expenses/create-expense-form.tsx`, `edit-expense-form.tsx` in the same directory | Render direct create and edit routes and invoke the expense mutations. Show the closed state, suppress write controls, and refresh group state on a server rejection. Preserve read access to saved expense details from the edit route and suppress edit and delete actions there. |
| `src/app/groups/[groupId]/reimbursement-list.tsx` | Lists suggested settlements and links to a prefilled expense form. Keep the suggestions visible and suppress the “Mark as paid” action while closed. |
| `src/app/groups/[groupId]/expenses/expense-form.tsx` | Owns the shared fields, attachment controls, and submit and delete actions. Support a read-only detail view through the existing edit route, with saved attachments viewable. |
| `messages/en-US.json` | Add the banner, action, confirmation, and error text. `src/i18n/request.ts` merges the default English strings into other locale catalogs. |

## 3. Requirements

| ID | Given | When | Then |
| --- | --- | --- | --- |
| FR-01 | An existing group is open | A user with access to the group confirms **Close group** | The server persists the closure and the next group fetch returns the closed state. |
| FR-02 | A closed group has saved expenses | A user opens its existing shared link, refreshes a tab, or opens an expense | A visible **Closed** banner appears. The expense list and saved details, including attachments, remain viewable, and the create, save, and delete controls are unavailable. |
| FR-03 | A group is closed | A caller submits a valid create, edit, or delete request for that group, including from a stale client | The server returns `PRECONDITION_FAILED` before changing expenses, their related records, or expense activity. |
| FR-04 | A group is closed | A user with access confirms **Reopen group** | The server clears the closure, the banner disappears, and valid expense creates, edits, and deletes succeed again. The next recurrence-triggering read processes eligible pending occurrences using the existing rules. |

**Recurring expense acceptance for FR-03.** Given a closed group with a due recurring link, when an expense, balance, or stats read triggers recurrence, then the link stays pending and the group gains no new occurrence.

**NFR-01.** Preserve existing functionality, including open-group expense management, split calculations, recurrence, reports, and the group deletion workflow. All existing tests must pass. The pre-change Jest run passed 510 tests in 42 suites.

**Out of scope.** Account or role management, notifications, close/reopen activity events, changes to the administrative import script, changes to upload or extraction services, and redesign of group deletion and restore. Closure preserves the existing group-link access model and leaves independent deletion and purge behavior in place.

## 4. Design

**Persistence and tRPC.** Use nullable `Group.closedAt DateTime?`, where null means open. The proposed Prisma migration name is `add_group_closed_at`. Existing groups start open through the nullable column. Register `groups.close` and `groups.reopen` as mutations with `z.object({ groupId: z.string().min(1) }).strict()`. The server supplies the timestamp. Return `{ groupId, closedAt }` after commit. Repeating a transition returns the current state and preserves the original close timestamp. Return `NOT_FOUND` for a missing group. Keep the existing URLs and shared-link access model from `share-button.tsx` and `src/trpc/init.ts`. Anyone who can use the existing group link can read the group and invoke close or reopen. The optional active participant ID is attribution, not authorization.

**Group UI.** Use the existing group query to drive closure state. Confirm the action, disable it while pending, then update and invalidate the group query. On reopening, invalidate the affected group’s expense, balance, and stats queries so eligible recurring items and totals can load. A stale client receiving `PRECONDITION_FAILED` should refresh its group query and display a clear message. Expense details and existing links from expense cards, stats dialogs, and activity remain useful through the read-only view.

```text
Open group                         Closed group
Trip fund           [Close group]  Trip fund          [Reopen group]
Expenses | Balances | Stats        Closed · Expense changes are paused.
[Add expense] [Export]             Expenses | Balances | Stats
                                   [Export]
```

**Server enforcement.** Close, reopen, and expense writes should serialize on the same PostgreSQL Group row, using a parameterized `SELECT … FOR UPDATE` inside a Prisma transaction. Read `closedAt` after acquiring the lock and use the same transaction client for validation reads, writes, and activity. A write that acquires the lock before close can commit first. A write that acquires it after close commits must fail with `PRECONDITION_FAILED`. For edit and delete, match both `groupId` and `expenseId`. Today `getExpense` accepts a group ID but looks up by expense ID alone, and the final writes also use only the expense ID. Bind the locked group to the actual expense so a caller cannot use an open group's ID to bypass closure. Apply the same lock and closure check to participant removals in `updateGroup` because the schema cascades payer deletions into Expense and beneficiary deletions into ExpensePaidFor. Keep non-destructive group edits available while closed.

**Write paths to cover.**

- Manual creation, reimbursements, and receipt-assisted creation all end at `groups.expenses.create`. `reimbursement-list.tsx` and `create-from-receipt-button.tsx` open the same form with prefilled values. The receipt action and upload route prepare inputs. The common create guard covers submission from any of these entry points.
- `edit-expense-form.tsx` calls `groups.expenses.update` and `groups.expenses.delete`. The same guards cover nested share, document, and recurrence-link changes. Write activity in the same transaction as the successful expense mutation. Replace the update’s document `connectOrCreate` with retain, create, and delete operations scoped to that expense. Keep its existing document IDs, create rows for newly uploaded IDs, and remove only its omitted documents. An ID already owned by another expense must fail instead of moving its attachment, even when the target is in an open group.
- In `src/lib/api.ts`, `getGroupExpenses` and `getActiveRecurringExpenses` trigger `createRecurringExpenses`, so expense, balance, and stats reads can generate due records. Filter out candidates whose current-frame expense belongs to a closed group. Inside each existing generation transaction, lock that frame's group and recheck before inserting the successor or marking the old link complete. The batch can continue for other open groups. Leave due links pending so reopening resumes existing catch-up behavior, including occurrences with dates during closure. Keep the conditional completion update that prevents duplicate successors.
- `src/scripts/migrate.ts` directly bulk-inserts expenses and shares as an offline legacy import. Treat it as administrative maintenance outside the runtime feature. The cron purge uses `src/lib/group-deletion.ts` to delete group data as part of the separate deletion lifecycle.

The [sequence diagram](../../design/final/sequence.puml) shows the state changes, rejected mutation, and closed-group read. During implementation, verify direct create, edit, and delete calls, mismatched group and expense IDs, cross-expense document IDs, and a close/write race. In the browser, verify an existing shared URL, saved detail and export access, and restored controls after reopen. Verify that a recurrence-triggering read leaves closed-group links pending, then creates due occurrences after reopen without duplicates.
