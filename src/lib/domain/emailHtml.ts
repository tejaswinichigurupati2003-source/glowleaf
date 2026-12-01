const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DETAIL = /^ {2}([^:]{1,40}): (.+)$/;
const REPORT = /^INV-[\w-]+ \| /;

/**
 * Turns the plain-text body into a clean branded HTML email. The plain text stays the source of truth
 * and is sent alongside as the alternative part, so parsers and text-only clients see exact content.
 * Conventions: blank line = paragraph; lines indented by two spaces as "Key: value" = a details card;
 * lines like "INV-001 | OUTCOME | fee" = a monospace report block.
 */
export function renderEmailHtml(plain: string): string {
  const blocks = plain.trim().split(/\n{2,}/).map((block) => {
    const lines = block.split("\n");
    if (lines.every((l) => DETAIL.test(l))) {
      const rows = lines.map((l) => {
        const m = DETAIL.exec(l)!;
        return `<tr><td style="padding:6px 16px 6px 0;color:#6b5563;font-size:13px;white-space:nowrap;vertical-align:top">${esc(m[1])}</td><td style="padding:6px 0;color:#2a1220;font-size:15px;font-weight:500">${esc(m[2])}</td></tr>`;
      }).join("");
      return `<div style="margin:18px 0;padding:14px 18px;background:#f7f2f0;border-radius:12px"><table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows}</table></div>`;
    }
    if (lines.every((l) => REPORT.test(l))) {
      return `<pre style="margin:18px 0;padding:14px 18px;background:#f7f2f0;border-radius:12px;font:14px/1.7 Menlo,Consolas,monospace;color:#2a1220;white-space:pre-wrap">${esc(block)}</pre>`;
    }
    return `<p style="margin:0 0 16px;font-size:16px;line-height:1.65;color:#2a1220">${lines.map(esc).join("<br>")}</p>`;
  }).join("\n");

  return `<!doctype html><html><body style="margin:0;padding:0;background:#f7f2f0">
<div style="max-width:560px;margin:0 auto;padding:28px 16px">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:26px;letter-spacing:-0.02em;color:#2a1220;margin:0 0 18px 4px">glowleaf<span style="color:#c98a6b">.</span></div>
<div style="background:#fcfaf9;border:1px solid #e3dcdb;border-radius:16px;padding:28px 28px 12px;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
${blocks}
</div>
<div style="margin:14px 4px 0;font:12px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#8a7782">Glowleaf Creator Partnerships · Mumbai</div>
</div></body></html>`;
}
