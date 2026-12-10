# Team Acxelin — Phase 2 Build Plan (AI Layer)

Based on *Team Acxelin — Issue Tracker: Design & Phasing* (Dec 8, 2026) and the current code in this repository (FastAPI + SQLite backend, React + Vite frontend).

## Principles

1. **AI suggests, people decide.** Every AI output (department, category, title, priority, resolution points) is shown pre-filled and editable before it is saved.
2. **The tracker still works if the AI is down.** If an AI call fails or times out, the screen falls back to the Phase 1 manual form. No feature depends on the AI to save data.
3. **The activity log is append-only.** New AI events are logged as new rows (`auto_routed`, `hint_generated`, `resolution_structured`, `acknowledged_me_too`). Existing rows are never edited.
4. **Send the AI only what it needs.** Issue text, department and category are sent; user passwords, tokens and other users' personal details are not. HR grievance text is treated as sensitive (see Visibility below).

## Decisions this plan assumes (confirm or change)

| Topic | Assumption | Why |
|---|---|---|
| AI provider and model | Claude API, model `claude-opus-5-5`, called from the Python backend with the official `anthropic` SDK | Current default model. Using a cheaper model (Sonnet 5.5 / Haiku 5.5) is a cost decision for you to make once real usage is measured. |
| Structured results | `client.messages.parse(..., output_format=<Pydantic model>)`, which returns a validated object | Routing, cleaning and resolution points must come back in a fixed shape the backend can trust. |
| Duplicate detection | Claude compares the new issue with the open issues in the same department (most recent 50), rather than embeddings + pgvector | The Anthropic API has no embeddings endpoint, and at current volume (tens of issues per department) a direct comparison is accurate, needs no extra service, and keeps SQLite. Revisit embeddings when a department has hundreds of open issues. |
| Database | Stay on SQLite | Nothing in this plan needs PostgreSQL. |
| Visibility | Employees see the **title, status and department** of other people's open issues (needed for "Already raised by X" and me-too). Description, comments and history stay private to the requester, agents and managers. **HR and Finance issues are visible only to the requester and staff.** | The doc leans towards restricting sensitive HR/Finance issues; the duplicate card needs some visibility. |
| Priority | AI suggests a priority at intake; the requester can change it. | The doc's "likely fit". |
| Assignment | Stays manual (agent or manager assigns). | Not decided in the doc; not needed for Phase 2. |
| Intake "point 2" | Left out until defined. | Unfinished in the doc. |

---

## Step 0 — Phase 1 groundwork (required before any AI)

Phase 2 reads and writes data that Phase 1 doesn't capture yet.

### 0.1 Category taxonomy
- **Problem today:** the frontend never sends a category, so every issue's `category` is empty. Auto-routing and the resolved-fix search both filter by category.
- `backend/taxonomy.py`: one source of truth for Department → Category → Sub-category, built from page 3 of the doc (e.g. IT → Network → VPN).
- `GET /taxonomy` for the frontend; the backend rejects issues whose department/category/sub-category don't match it.
- Report an Issue gets Category and Sub-category dropdowns. All Issues gets a Category filter.
- Existing issues with no category show as "Uncategorized"; nothing is guessed for old data.

### 0.2 New issue fields and tables
Added with the same automatic in-place migration used for `users.deleted_at`:

| Change | Purpose |
|---|---|
| `issues.sub_category` | Routing and filters |
| `issues.difficulty` (Low/Medium/High, set by the agent) | Doc's data model and the difficulty chart |
| `issues.actions_taken` (JSON list of strings) | What the requester already tried; fed by self-help ticks |
| `issues.resolution_points` (JSON list of strings) | Structured fix; feeds the knowledge base and hints |
| `issues.reopen_count` | Doc's data model, analytics |
| `issues.priority_suggested` | Keeps the AI's suggestion next to the final value, to measure how often people override it |
| `acknowledgements` table (`issue_id`, `username`, `created_at`, unique pair) + count on each issue | Me-too |
| Per-state timestamps | Read from the activity log (already has who/when for each status change); no new columns |

### 0.3 Status transition rules
Enforced in the backend (today any transition is accepted, e.g. withdrawing a closed issue):

| Action | Who | Allowed from |
|---|---|---|
| Acknowledge | Agent | Open, Reopened |
| Start working | Agent | Acknowledged, Reopened |
| Resolve (with resolution text) | Agent | Working |
| Confirm fixed → Closed | Requester | Resolved |
| Reopen (`reopen_count` +1) | Requester or agent | Resolved, Closed |
| Withdraw | Requester | Open, Acknowledged, Working, Reopened |
| Route | Agent | Any except Closed and Withdrawn |

Resolve becomes its own endpoint (`POST /issues/{id}/resolve`) because it now carries the resolution text (Step 2).

### 0.4 Visibility rule
Implement the Visibility row above: a "public" issue summary for employees, full detail for requester and staff, HR/Finance restricted. This replaces today's "employees see only their own issues".

### 0.5 Clean-up
- Remove `frontend/src/Issues.jsx` (an unused copy of `AllIssues.jsx`).
- `AgentPerformance.jsx`: delete, or add the missing backend endpoint (separate decision; not needed for Phase 2).

**Done when:** a new issue is saved with department, category and sub-category; invalid status transitions are rejected; employees can see other employees' non-sensitive open issue titles; all existing tests pass plus new ones for transitions and visibility.

---

## Step 1 — AI service layer

`backend/ai.py`, the only module that talks to Claude:
- One client, `anthropic.Anthropic()`. Credentials: `ant auth login` on a developer machine, or `ANTHROPIC_API_KEY` in `backend/.env` on a server. `anthropic` is added to `requirements.txt`.
- One function per feature, each with a Pydantic result model: `route_and_clean()`, `find_known_fixes()`, `find_duplicates()`, `self_help_steps()`, `generate_hint()`, `structure_resolution()`.
- Prompts are stable text with the taxonomy included, so prompt caching applies when calls repeat.
- Each call has a timeout and catches the SDK's typed errors. A failure returns `None`, and the endpoint tells the frontend to fall back to the manual flow.
- Every call is recorded in an `ai_calls` table (feature, model, input/output tokens, latency, success) so cost and failure rate are visible to managers.

**Done when:** each function works against real sample text in a small script, and the tests run with the AI mocked.

---

## Step 2 — Resolution capture (build first: it feeds everything else)

1. The agent clicks **Resolve** and writes how they fixed it in free text.
2. `structure_resolution()` turns it into 3–7 clear points.
3. The agent sees the points, can edit them, and clicks **Save & resolve**.
4. Stored in `issues.resolution_points`; the original text stays in `resolution_note`. A `resolved` activity row is logged.

**Done when:** resolving an issue produces stored, agent-approved points shown on the Issue Detail page.

---

## Step 3 — Smart intake funnel (Report an Issue)

Report an Issue becomes a step-by-step chat-style flow. A **"Fill the form myself"** link always opens the Phase 1 form.

| Step | Endpoint | What happens | Exits |
|---|---|---|---|
| 1. Describe | — | Requester types the problem | — |
| 2. Route | `POST /intake/analyze` | AI returns department, category, sub-category, a cleaned title and description, and a suggested priority, shown as chips | [Change department] overrides |
| 3. Known fix | `POST /intake/known-fixes` | Searches resolved issues in that department + category that have resolution points; AI picks the ones that match | [This solved it] ends with no ticket (logged for analytics) · [Still need help] continues |
| 4. Duplicate | `POST /intake/duplicates` | AI compares against open issues in that department; shows "Already raised by X — being worked on" | [Acknowledge / me-too] adds an acknowledgement and ends · [It's different] continues |
| 5. Self-help | `POST /intake/self-help` | 5 troubleshooting steps as a checklist | [This worked] ends · [Still need to raise] continues with the ticked steps |
| 6. Create | `POST /issues` (extended) | Pre-filled, editable form: title, description, category, sub-category, priority, actions taken | [Submit Issue] / [Cancel] |
| 7. Confirm | — | Issue ID, department, "Thank you" | — |

Also in this step:
- `POST /issues/{id}/acknowledge` and the [Acknowledge / me-too] button on Issue Detail, with the count shown in All Issues.
- An `auto_routed` activity row records the AI's suggested department and category next to what the requester finally chose.
- Analytics adds a "deflected" count: issues resolved by a known fix or self-help without a ticket.

**Done when:** each exit works end to end in the browser, the manual fallback works with the AI turned off, and routing accuracy on the sample set (see Testing) is measured.

---

## Step 4 — Generate Hint (Issue Detail, agents only)

- A **[Generate Hint]** button calls `POST /issues/{id}/hint`.
- `generate_hint()` gets the issue, its actions taken, and up to 5 similar resolved issues with their resolution points (same department and category, picked as in step 3).
- It returns: similar past issues (linked), the steps that fixed them, what the requester already tried, and a suggested first step.
- Shown in a panel and logged as `hint_generated`; regenerated only on request.

**Done when:** an agent sees a useful hint on an issue that has a resolved similar issue, and a clear "no similar past issues" on one that doesn't.

---

## Testing

- **Backend tests** for every new endpoint and transition, with the AI mocked so they run free and offline.
- **Routing sample set:** about 30 realistic issue descriptions across the five departments, each with the expected department and category. Run before release to measure routing accuracy; this is the only test that calls the real API, and it costs cents.
- **Browser tests** for the intake flow's four exits, the manual fallback, me-too, resolve-with-points and hints, on a copy of the database.

## Cost (estimate, to confirm by measuring)

At `claude-opus-5-5` prices ($4 per million input tokens, $20 per million output tokens), a full intake (up to 4 calls of a few thousand tokens each) is roughly **5–20 US cents**, and a hint or a resolution about **1–5 cents**. The range depends mostly on how much the model thinks. Simple calls (routing, self-help) will run at `low` effort, which keeps them near the bottom of the range. The `ai_calls` table will give real figures after the first week. If the cost matters, the cheaper models are the next lever, and that's your decision.

## Order and checkpoints

| # | Work | You can see |
|---|---|---|
| 0 | Phase 1 groundwork | Categories on every new issue; correct transitions; agreed visibility |
| 1 | AI service layer | Nothing in the UI yet; a script shows each feature on sample text |
| 2 | Resolution capture | Agents resolve with structured points |
| 3 | Smart intake funnel | The new Report an Issue flow with known-fix, duplicate and self-help exits |
| 4 | Generate Hint | Hint panel on Issue Detail |

Each step is reviewed and tested before the next one starts.

## Open questions

1. Is the visibility rule above right, especially HR/Finance being staff-only?
2. Intake "point 2": what was it meant to be?
3. Should the routing sample set use real past issues from your organisation, or written examples?
4. Who should see the AI cost table: managers only?
