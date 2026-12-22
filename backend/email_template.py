"""The HTML design shared by every email: a card with a coloured badge, a heading, a
details table, an optional note and a button. Table layout and inline styles only,
because that is what email apps (Gmail, Outlook, phones) display reliably."""
from html import escape

BRAND = "Team Acxelin"

# badge colours: (background, text)
TONES = {
    "blue": ("#e0e7ff", "#3730a3"),
    "green": ("#dcfce7", "#166534"),
    "amber": ("#fef3c7", "#92400e"),
    "red": ("#fee2e2", "#991b1b"),
    "slate": ("#e2e8f0", "#334155"),
    "purple": ("#ede9fe", "#5b21b6"),
}


def render(*, badge, tone, heading, intro, rows=(), note=None, note_label="Note",
           button_url=None, button_text="Open the issue", footer=None):
    """Returns the HTML of one email. Every value is escaped here."""
    bg, fg = TONES.get(tone, TONES["slate"])
    detail_rows = "".join(
        f'<tr><td style="padding:8px 0;color:#64748b;font-size:13px;width:120px;vertical-align:top;">{escape(k)}</td>'
        f'<td style="padding:8px 0;color:#0f172a;font-size:14px;font-weight:600;">{escape(str(v))}</td></tr>'
        for k, v in rows if v not in (None, ""))
    details = (f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
               f'style="margin:20px 0 0;border-top:1px solid #e2e8f0;">{detail_rows}</table>') if detail_rows else ""
    note_html = ""
    if note:
        body = escape(note).replace("\n", "<br>")
        note_html = (f'<div style="margin:20px 0 0;padding:14px 16px;border-radius:10px;background:#f8fafc;'
                     f'border:1px solid #e2e8f0;"><div style="margin:0 0 6px;color:#64748b;font-size:12px;'
                     f'font-weight:700;text-transform:uppercase;letter-spacing:.04em;">{escape(note_label)}</div>'
                     f'<div style="color:#1e293b;font-size:14px;line-height:1.55;">{body}</div></div>')
    button = ""
    if button_url:
        button = (f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 4px;"><tr>'
                  f'<td style="border-radius:10px;background:#334155;">'
                  f'<a href="{escape(button_url, quote=True)}" style="display:inline-block;padding:12px 22px;'
                  f'color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">{escape(button_text)} &rarr;</a>'
                  f'</td></tr></table>')
    foot = escape(footer or "You get this email because of activity on the issue tracker.")
    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{escape(heading)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:28px 12px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
    <tr><td style="padding:0 4px 14px;color:#334155;font-size:15px;font-weight:800;">&#10022; {BRAND}
      <span style="color:#94a3b8;font-weight:600;">&middot; Issue tracker</span></td></tr>
    <tr><td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px 28px 24px;">
      <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:{bg};color:{fg};
        font-size:12px;font-weight:700;">{escape(badge)}</span>
      <h1 style="margin:14px 0 8px;color:#0f172a;font-size:21px;line-height:1.3;">{escape(heading)}</h1>
      <p style="margin:0;color:#475569;font-size:14.5px;line-height:1.6;">{escape(intro)}</p>
      {details}{note_html}{button}
    </td></tr>
    <tr><td style="padding:16px 8px 0;color:#94a3b8;font-size:12px;line-height:1.5;text-align:center;">
      {foot}<br>{BRAND}</td></tr>
  </table>
</td></tr></table>
</body></html>"""
