from pydantic import BaseModel, Field
from typing import Optional, Literal

Role = Literal["employee", "agent", "manager"]
Status = Literal["Open", "Acknowledged", "Working", "Resolved",
                 "Closed", "Reopened", "Withdrawn"]
Priority = Literal["Low", "Medium", "High", "Urgent"]

Username = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9_.-]+$")


class RegisterRequest(BaseModel):
    # Self-registration: always creates an employee; role is not accepted.
    username: str = Username
    password: str = Field(min_length=8, max_length=128)

Email = Field(max_length=254, pattern=r"^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$")
# Digits with an optional leading +, spaces or hyphens allowed: 7 to 15 digits.
Mobile = Field(max_length=24, pattern=r"^\s*\+?[0-9][0-9 \-]{5,20}[0-9]\s*$")
# The person's Microsoft Teams sign-in (usually their work email); empty means not on Teams.
TeamsUpn = Field(default=None, max_length=254, pattern=r"^\s*([^@\s]+@[^@\s]+\.[^@\s]+)?\s*$")
# A Microsoft 365 organisation (tenant) ID: a GUID; empty means not connected to Teams.
TenantId = Field(default=None, max_length=40,
                 pattern=r"^\s*([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?\s*$")

class UserCreate(BaseModel):
    # Manager-only user creation. The server makes the password, emails it and returns it once.
    username: str = Username
    email: str = Email
    mobile: str = Mobile
    role: Role
    department: Optional[str] = None   # required when role is agent
    teams_upn: Optional[str] = TeamsUpn

class IntakeOwnIssue(BaseModel):
    """Answer to "you already reported this"."""
    action: Literal["open", "reopen", "different"]


class IntakeAlert(BaseModel):
    """Answer to "the department posted an alert about this"."""
    action: Literal["explained", "raise"]


class AvailabilityUpdate(BaseModel):
    available: bool


class AlertIn(BaseModel):
    department: str
    title: str = Field(min_length=3, max_length=120)
    message: Optional[str] = Field(default=None, max_length=1000)
    starts_at: Optional[str] = None   # ISO time from the browser; empty means now
    ends_at: Optional[str] = None     # empty means until deleted


class CommonRule(BaseModel):
    department: str
    threshold: int = Field(ge=2, le=100)      # how many different people
    hours: int = Field(ge=1, le=720)          # within how many hours
    enabled: bool = True


class NotificationsRead(BaseModel):
    ids: list[int] = Field(default_factory=list, max_length=200)   # empty: mark all read

class UserUpdate(BaseModel):
    # Manager-only: contact details. Role and department have their own endpoints.
    email: str = Email
    mobile: str = Mobile
    teams_upn: Optional[str] = TeamsUpn   # left out: unchanged; empty: removed

class PasswordChange(BaseModel):
    # Any signed-in user, for their own account.
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

class LoginRequest(BaseModel):
    username: str
    password: str

class IssueCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=5000)
    department: str = Field(min_length=1, max_length=100)
    category: Optional[str] = Field(default=None, max_length=100)
    sub_category: Optional[str] = Field(default=None, max_length=100)
    priority: Priority = "Medium"
    attachment_ids: list[int] = Field(default_factory=list, max_length=3)   # images uploaded with /uploads


# ---------- intake chatbot ----------
class IntakeStart(BaseModel):
    text: str = Field(min_length=1, max_length=3000)   # "hi" is fine: the assistant greets back

class IntakeAnswer(BaseModel):          # reply to a follow-up question
    answer: str = Field(min_length=1, max_length=2000)

class IntakeChoice(BaseModel):          # reply to the fix / common-problem step
    action: Literal["solved", "continue"]
    issue_id: Optional[int] = None
    tried: list[str] = Field(default_factory=list, max_length=10)

class IntakeDraft(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=5000)
    department: str
    category: str
    sub_category: Optional[str] = None
    priority: Priority
    attachment_ids: list[int] = Field(default_factory=list, max_length=3)

class IntakeReview(BaseModel):          # reply to the final review step
    action: Literal["submit", "cancel"]
    draft: Optional[IntakeDraft] = None

class StatusUpdate(BaseModel):
    status: Status
    note: Optional[str] = Field(default=None, max_length=2000)

class RouteUpdate(BaseModel):
    department: str = Field(min_length=1, max_length=100)

class AssignUpdate(BaseModel):
    assigned_to: str

class CommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=5000)

class RoleUpdate(BaseModel):
    role: Role
    department: Optional[str] = None   # for a new agent; ignored for other roles

class DepartmentUpdate(BaseModel):
    department: str

class DepartmentCreate(BaseModel):
    # Starts with a letter; then letters, numbers, spaces, "&" or "-". The name shows
    # in menus, goes into the AI's instructions and into URLs, so nothing else is allowed.
    name: str = Field(min_length=2, max_length=40, pattern=r"^\s*[A-Za-z][A-Za-z0-9 &\-]*\s*$")


class SlaTarget(BaseModel):
    priority: Priority
    response_minutes: int = Field(ge=5, le=60 * 24 * 30)
    resolve_minutes: int = Field(ge=5, le=60 * 24 * 90)


class AccessRequestIn(BaseModel):
    """'Request access' on the login page: a company's manager asks for sign-in details. Only logged."""
    full_name: str = Field(min_length=2, max_length=100)
    company: str = Field(min_length=2, max_length=120)
    email: str = Email
    phone: Optional[str] = Field(default=None, max_length=24)
    job_title: Optional[str] = Field(default=None, max_length=100)
    need: str = Field(min_length=10, max_length=1500)


class ManagerCreate(BaseModel):
    """The owner adds a manager to a company. The server makes the password, emails it and returns it once."""
    username: str = Username
    email: str = Email
    mobile: str = Mobile
    request_id: Optional[int] = None     # the access request this answers, if any


class CompanyCreate(BaseModel):
    """The owner adds a company with its first manager (the server makes the password)."""
    name: str = Field(min_length=2, max_length=120)
    username: str = Username
    email: str = Email
    mobile: str = Mobile
    request_id: Optional[int] = None     # the access request this answers, if any


class CompanyUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    active: Optional[bool] = None
    teams_tenant_id: Optional[str] = TenantId   # left out: unchanged; empty: removed
