# AI log

- **Student** — Ali Fsai (afsai), University of Michigan-Dearborn, CIS 285 Software Engineering Tools
- **Repository and branch** — `fsaiali313/cis285-final-afsai`, `feature/afsai-final`
- **AI tool** — OpenAI Codex with repository and shell access
- **Scope** — F1 architecture analysis and planning

## Prompt

> I am completing my CIS 285 Software Engineering Tools final project at the University of Michigan-Dearborn. My name is Ali Fsai, my uniqname is afsai, and my repository is fsaiali313/cis285-final-afsai.
>
> I have chosen F1: Close a group. I am working on feature/afsai-final. The original application has passed all 510 baseline tests across 42 test suites.
>
> Complete ONLY the architecture analysis and planning phase. Do not implement the feature yet. Do not create branches, commit, or push.
>
> 1. Inspect the actual repository, including src/app, src/components, src/trpc/routers, src/lib, and prisma/schema.prisma.
> 2. Create design/final/architecture.puml as a PlantUML component diagram of the existing system, including the browser, Next.js pages and components, tRPC routers, shared logic, Prisma, PostgreSQL, and arrows showing dependencies.
> 3. Create design/final/data-model.puml as a PlantUML class diagram of every existing Prisma model, including Group, Participant, Expense, ExpensePaidFor, Category, ExpenseDocument, RecurringExpenseLink, and Activity. Include main fields, types, all enums, relationships, and accurate multiplicities. Derive everything from the actual schema.
> 4. Create docs/final/feature-plan.md, approximately 2–3 pages, using this outline:
> # Feature plan: Close a group
> ## 1. Existing system
> Explain both diagrams and trace an add-expense request from React through tRPC and validation to Prisma and PostgreSQL. Name actual source files.
> ## 2. Existing code I will change
> Identify actual affected files and explain what each does.
> ## 3. Requirements
> FR-01: Close an open group.
> FR-02: Display a visible Closed banner while the group is closed.
> FR-03: Reject creating, editing, or deleting expenses on the server while closed.
> FR-04: Reopen a closed group and restore expense management.
> Give each functional requirement Given/When/Then acceptance criteria. Include NFR-01 for preserving existing functionality and passing existing tests. Define out-of-scope behavior.
> ## 4. Design
> Describe the proposed database field and migration name, tRPC procedures and Zod input validation, affected UI with a simple sketch, and server-side enforcement. Inspect all expense mutation paths, including recurring expenses and alternate creation paths, and explain how they should be handled.
> 5. Create design/final/sequence.puml showing UI -> tRPC -> Prisma interactions for closing, rejecting an expense mutation, and reopening a group.
> 6. Create AI_LOG.md recording this prompt, the AI tool used, and an accurate summary of the work produced. Record the actual baseline test results and the initial port-forwarding troubleshooting: port 3000 returned 502 but local curl returned 200 OK; the app was accessible on port 3001. Port 3000 still needs verification.
>
> Do not modify .devcontainer, existing migrations, application source code, database schema, or package.json during this planning phase. Preserve LICENSE. Do not invent file names or claim diagrams or tests were verified unless actually checked.
>
> When finished, list the files created, summarize the architecture and proposed design, identify any uncertainties, and report whether PlantUML rendering was verified. Stop after planning.

## Work produced

Codex inspected the Next.js app routes and components, tRPC procedures, shared modules, and Prisma schema. It wrote the existing architecture and data model diagrams, a proposed sequence diagram, and a feature plan with acceptance criteria and server enforcement for direct, alternate, recurring, and cascade write paths. The implementation, schema, and migrations were left untouched.

## Baseline tests and initial port forwarding

- The planning session ran `npm test -- --runInBand`. Jest reported **42 passed of 42 suites**, **510 passed of 510 tests**, and **0 snapshots** across two projects.
- During initial troubleshooting, the forwarded port **3000** returned **502** while local `curl` returned **200 OK**. The app was accessible through forwarded port **3001**. These observations came from the supplied project history. Forwarded port **3000 still needs verification**.

## Critical review

Codex reviewed all five planning files against the user-supplied CIS 285 F1 requirements and the checked-out Spliit source. No separate course rubric was present in the repository. The review covered the Next.js route and form, tRPC transport and procedure validation, Prisma fields and relations, and every identified expense write path. It also checked shared URLs, detail and export reads, locale fallback, recurrence triggers, participant cascades, and the legacy importer and purge boundaries.

- Corrected the architecture diagram to place shared schemas and calculations outside the server-only boundary. Added the CSV and JSON export paths, which read directly through Prisma. Rechecked all eight models, three enums, scalar field types, and nine relationships. Clarified Category’s required database relationship versus its optional Prisma field, the recurrence indexes, and delete behavior.
- Verified the add-expense file references and added the form’s minor-unit conversion. Made FR-02 testable via an existing shared link and expense detail. Clarified recurrence acceptance criteria for both closed and reopened groups. The existing edit route should display saved details and attachments while closed. The default English catalog supplies fallback labels.
- Found a server design gap in the existing update helper. The nested document `connectOrCreate` can attach a document selected by ID to another expense. The revised plan keeps that expense’s existing documents, creates its new uploads, and rejects an ID owned elsewhere. It also keeps the group-scoped expense check, the Group row lock, and the participant-removal guard for schema cascades.
- Kept shared-link access, a single closure field, and the existing recurrence schedule. While closed, candidate selection and the in-transaction recheck skip occurrence creation. Due links stay pending, so the first normal recurrence-triggering reads after reopening can catch up without changing recurrence dates. The sequence diagram now includes the existing-expense read while closed and shows query refresh on reopen.
- Review was planning-only. The earlier baseline is recorded above. Forwarded port 3000 remains pending verification.

## Final planning check

- Ali installed Java and Graphviz in the Codespace and visually previewed the architecture, data model, and sequence diagrams with the PlantUML VS Code extension. All three rendered successfully before the final source corrections below.
- Compared all eight models and their scalar fields and primary keys with `prisma/schema.prisma`. The Category ID was already declared as an auto-incrementing Int primary key. Added PlantUML's explicit field marker to that ID and the three timestamp fields with `now()` defaults so they appear even with methods hidden. Confirmed the two-column primary key on ExpensePaidFor.
- Verified that the sequence covers reopening from user confirmation through input validation, the committed database update, and restoration of expense controls. Made the group, expense, balance, and stats query invalidations explicit. Pending recurring expenses can resume on the next eligible read.
- After the corrections, Codex rendered all three diagrams to SVG with the PlantUML VS Code extension's bundled renderer. The SVG text contained every scalar field and primary-key marker, including Category's ID, and the reopening steps.
- Checked the feature plan against the planning requirements recorded above. Git status showed exactly the five planning files as untracked.
