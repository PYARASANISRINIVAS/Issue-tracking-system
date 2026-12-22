"""Priority rules. The AI only answers questions about the issue (how badly
work is affected, how many people, and a few yes/no flags); these fixed rules
turn the answers into a priority, so the same situation always gets the same
priority and the reason can be shown to people."""

LEVELS = ["Low", "Medium", "High", "Urgent"]

URGENCY_LABELS = {
    "blocked": "Blocked (can't work at all)",
    "degraded": "Degraded (working slowly or partly)",
    "minor": "Minor (inconvenience or workaround)",
    "request": "Request (no immediate effect)",
}
SCOPE_LABELS = {
    "one_person": "one person",
    "team": "a team",
    "department": "a whole department",
    "organisation": "the whole organisation",
}

#               one_person  team      department  organisation
MATRIX = {
    "blocked":  ["High",    "High",   "Urgent",   "Urgent"],
    "degraded": ["Medium",  "High",   "High",     "Urgent"],
    "minor":    ["Low",     "Medium", "Medium",   "High"],
    "request":  ["Low",     "Low",    "Low",      "Medium"],
}
SCOPE_ORDER = list(SCOPE_LABELS)

ME_TOO_BUMP_AT = 5  # acknowledgements that raise priority one level


def _raise(level, steps=1):
    return LEVELS[min(LEVELS.index(level) + steps, len(LEVELS) - 1)]


def _at_least(level, minimum):
    return level if LEVELS.index(level) >= LEVELS.index(minimum) else minimum


def compute(urgency, scope, security_incident=False, safety_hazard=False,
            harassment_or_threat=False, salary_issue=False, deadline_within_24h=False):
    """Returns (priority, reason)."""
    urgency = urgency if urgency in MATRIX else "minor"
    scope = scope if scope in SCOPE_LABELS else "one_person"

    level = MATRIX[urgency][SCOPE_ORDER.index(scope)]
    reasons = [f"{URGENCY_LABELS[urgency]}, affecting {SCOPE_LABELS[scope]} → {level}"]

    overrides = [
        (security_incident, "Urgent", "security incident"),
        (safety_hazard, "Urgent", "physical safety hazard"),
        (harassment_or_threat, "Urgent", "harassment or threat"),
        (salary_issue, "High", "salary not received or paid wrongly"),
    ]
    for flag, minimum, label in overrides:
        if flag and LEVELS.index(level) < LEVELS.index(minimum):
            level = _at_least(level, minimum)
            reasons.append(f"raised to {level}: {label}")

    if deadline_within_24h and level != "Urgent":
        level = _raise(level)
        reasons.append(f"raised to {level}: deadline within 24 hours")

    return level, ". ".join(reasons[:1] + [r[0].upper() + r[1:] for r in reasons[1:]]) + "."


def bump_for_me_too(level):
    return _raise(level)
