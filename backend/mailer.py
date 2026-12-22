"""Sends a user their sign-in details by email, through the SMTP server set in backend/.env.

Settings (backend/.env is read once at start-up, so restart the backend after changing them):
  SMTP_HOST       e.g. smtp.gmail.com            (required)
  SMTP_PORT       587 (STARTTLS, default) or 465 (SSL)
  SMTP_USER       the account to sign in with    (optional for servers without sign-in)
  SMTP_PASSWORD   for Gmail: an App Password, not the normal password
  SMTP_FROM       the sender address, e.g. "Team Acxelin <it@yourcompany.com>" (defaults to SMTP_USER)
  SMTP_SECURITY   starttls (default), ssl or none
  APP_URL         link to the sign-in page put in the email (optional)

Nothing is sent when SMTP_HOST is empty; the caller then shows the password to the manager.
"""
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

import email_template

log = logging.getLogger(__name__)


# Domains reserved for examples and tests: no mail server exists for them, so sending
# only produces a bounce in the sender's inbox.
PLACEHOLDER_DOMAINS = {"example.com", "example.org", "example.net"}
PLACEHOLDER_ENDINGS = (".example", ".test", ".invalid", ".localhost", ".local")


def deliverable(to) -> bool:
    """False for an empty address or one at a placeholder domain such as example.com."""
    domain = (to or "").strip().lower().rpartition("@")[2]
    return bool(domain) and domain not in PLACEHOLDER_DOMAINS and not domain.endswith(PLACEHOLDER_ENDINGS) \
        and not any(domain.endswith("." + d) for d in PLACEHOLDER_DOMAINS)


def configured() -> bool:
    return bool(os.getenv("SMTP_HOST") and (os.getenv("SMTP_FROM") or os.getenv("SMTP_USER")))


def _message(to: str, username: str, password: str, reason: str) -> EmailMessage:
    sender = os.getenv("SMTP_FROM") or os.getenv("SMTP_USER")
    url = os.getenv("APP_URL", "").strip()
    first = ("An account was created for you on the Team Acxelin issue tracker."
             if reason == "created" else
             "Your password for the Team Acxelin issue tracker was reset by an administrator.")
    lines = [
        "Hello,",
        "",
        first,
        "",
        f"Username: {username}",
        f"Password: {password}",
        "",
    ]
    if url:
        lines += [f"Sign in here: {url}", ""]
    lines += ["Keep this password private. If you did not expect this email, tell your IT team.", "",
              "Team Acxelin"]

    msg = EmailMessage()
    msg["Subject"] = "Your Team Acxelin account" if reason == "created" else "Your Team Acxelin password was reset"
    msg["From"] = sender
    msg["To"] = to
    msg.set_content("\n".join(lines))
    msg.add_alternative(email_template.render(
        badge="New account" if reason == "created" else "Password reset", tone="blue" if reason == "created" else "amber",
        heading="Welcome to the issue tracker" if reason == "created" else "Your password was reset",
        intro=first, rows=[("Username", username), ("Password", password)],
        button_url=url or None, button_text="Sign in",
        footer="Keep this password private. If you did not expect this email, tell your IT team."), subtype="html")
    return msg


def send_login_details(to: str, username: str, password: str, reason: str = "created"):
    """Returns (sent, problem). Never raises: the account change has already been saved."""
    if not to:
        return False, "This user has no email address."
    if not deliverable(to):
        return False, "This user's email is a placeholder address, so nothing was sent."
    if not configured():
        return False, "Email is not set up on the server."
    return _deliver(_message(to, username, password, reason))


def send(to: str, subject: str, body: str, html: str | None = None):
    """A plain email (used for issue notifications). Returns (sent, problem); never raises."""
    if not deliverable(to):
        return False, "No real email address."
    if not configured():
        return False, "Email is not set up on the server."
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = os.getenv("SMTP_FROM") or os.getenv("SMTP_USER")
    msg["To"] = to
    msg.set_content(body)
    if html:
        msg.add_alternative(html, subtype="html")
    return _deliver(msg)


def _deliver(msg: EmailMessage):
    to = msg["To"]
    host = os.getenv("SMTP_HOST")
    security = os.getenv("SMTP_SECURITY", "starttls").lower()
    port = int(os.getenv("SMTP_PORT", "465" if security == "ssl" else "587"))
    user, secret = os.getenv("SMTP_USER"), os.getenv("SMTP_PASSWORD")
    try:
        if security == "ssl":
            server = smtplib.SMTP_SSL(host, port, timeout=15, context=ssl.create_default_context())
        else:
            server = smtplib.SMTP(host, port, timeout=15)
        with server:
            if security == "starttls":
                server.starttls(context=ssl.create_default_context())
            if user and secret:
                server.login(user, secret)
            server.send_message(msg)
        return True, None
    except Exception as e:   # bad settings, server down, address refused...
        log.warning("Could not send an email to %s: %s", to, type(e).__name__)
        return False, "The email could not be sent. Check the email settings on the server."
