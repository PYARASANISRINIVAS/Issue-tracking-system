# SLA in the Workplace Issue Management System

## In one sentence
Every issue gets two deadlines from its priority: one for the **first response** and one for the **fix**. A background job warns the agent at 80% of the time and escalates to the managers when a deadline is missed. Managers see how well each department and agent meets them.

## The targets (editable by a manager on Admin > SLA)

| Priority | First response | Fix |
|---|---|---|
| Urgent | 1 hour | 4 hours |
| High | 4 hours | 1 day |
| Medium | 8 hours | 3 days |
| Low | 1 day | 5 days |

- **Response** = the first time an agent acts: Acknowledged, Working or Resolved.
- **Fix** = the issue reaches Resolved.
- The clock runs 24/7 in UTC. Office hours are a possible next step.

## How it works (the flow)

1. **Raised**: the deadlines and the 80% warning times are computed and saved on the issue (`response_due_at`, `resolve_due_at`, ...).
2. **Every minute**, the background worker (the same thread that sends emails) runs `sla.check()`:
   - **80% used**: an "SLA warning" goes to the assigned agent (bell + email).
   - **Deadline passed**: an "SLA breached" notice goes to the agent **and every manager** (escalation), and the issue is flagged as breached.
   - Each is sent **once**, guarded by flags (`response_warned`, `response_breached`, ...).
3. **The agent acts**: `responded_at` is saved. If that was after the deadline, it counts as "met late" and stays breached.
4. **Resolved**: the fix clock stops (`resolved_at`).
5. **Reopened**: the fix didn't hold, so a fresh fix clock starts from now. The response stays met.
6. **Priority raised** (for example, many people say "me too"): the running deadlines get shorter, counted from when the issue was raised.

## Design decisions (good interview talking points)

- **One hook, no gaps.** Every change to an issue already goes through one function, `store.log()`, which writes the history and the notifications. SLA plugs in there (`sla.on_event`), so no endpoint can forget to update the deadlines.
- **Deadlines are stored; the status is calculated.** The due times are saved once. "On track / due soon / overdue" is worked out when the issue is read (`sla.state`), so it can never be out of date.
- **Idempotent alerts.** Warning and breach flags make sure a notice is sent only once, even though the check runs every minute or the server restarts.
- **Escalation reuses the existing pipes.** SLA events are written with `store.log()` like any other change. They appear in the issue's history (audit trail, actor "SLA") and travel through the same bell and email system, with no new notification code.
- **Fair to past work.** Changing a target applies to issues raised from then on; running deadlines are kept.
- **Late counts as missed.** In the report, an issue still open past its deadline is already counted as missed, so the percentage can't look better by leaving overdue work untouched.

## Where to see it
- **Issue lists and the issue page**: a badge such as green "Fix due in 3h", amber "Response due in 12m", red "Response overdue 40m", or "SLA met" / "SLA missed". It counts down live.
- **Issue history**: "SLA: response deadline is close" and "SLA: response deadline missed, escalated to managers".
- **Admin > SLA**:
  - edit the targets;
  - list of issues overdue right now;
  - % met per department and per agent (last 30 days).
- **Email**: amber "SLA warning" and red "SLA breached" emails, in the same design as the other emails.

## Files
- `backend/sla.py`: all SLA logic: targets, `on_event`, `check`, `state`.
- `backend/database.py`: the deadline columns on `issues` and the `sla_targets` table.
- `backend/store.py`: `log()` calls `sla.on_event`.
- `backend/notify.py`: who gets SLA notices, the email wording, and the every-minute check.
- `backend/main.py`: `GET /sla/targets`, `PUT /sla/targets` (manager), `GET /sla/report`, and `sla` in every issue response.
- `frontend/src/SlaBadge.jsx`, `SlaAdmin.jsx`: the badge and the Admin SLA page.

## Likely interview questions
- **What is the difference between response and resolution SLA?** Response is how fast someone picks it up; resolution is how fast it's fixed. Users mostly feel the first: knowing someone is on it.
- **How do you avoid sending the same alert every minute?** With flags on the issue that are set when the alert is sent.
- **What if the server was down when a deadline passed?** The next check catches it, because it looks for "due time in the past and not yet flagged". When the agent finally acts, the lateness is also recorded at that moment.
- **Why not pause the clock while waiting for the employee?** Kept simple for now. A "waiting on employee" status that pauses the clock is the natural next step, as is counting only office hours.
- **How would you scale it?** Index the due columns, run the check as a scheduled job (or a queue) instead of a thread, and keep the logic the same.
