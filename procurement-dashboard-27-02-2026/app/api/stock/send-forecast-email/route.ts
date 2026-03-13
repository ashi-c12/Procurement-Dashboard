import { NextResponse } from "next/server";
import nodemailer from "nodemailer";

const DEFAULT_TO = process.env.FORECAST_REPORT_TO || ""; // optional fallback
const FROM_EMAIL  = process.env.MAIL_FROM || "";
const SMTP_HOST   = process.env.SMTP_HOST || "";
const SMTP_PORT   = Number(process.env.SMTP_PORT || 587);
const SMTP_USER   = process.env.SMTP_USER || "";
const SMTP_PASS   = process.env.SMTP_PASS || "";

// ---------- helpers ----------
const split = (v?: string) =>
  String(v || "").split(",").map(s => s.trim()).filter(Boolean);

function escapeHtml(s: string) {
  return (s || "").replace(/[&<>]/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;" }[c]!));
}

function csvStats(csv: string) {
  const lines = csv.split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return { rows: 0, months: 0 };
  const headers = lines[0].split(",").map(h => h.trim());
  const months = headers.filter(h => /^\d{4}-\d{2}$/.test(h)).length;
  return { rows: Math.max(lines.length - 1, 0), months };
}

function renderForecastHTML(context: any, csv: string) {
  const { rows, months } = csvStats(csv);
  const scope =
    context?.overallByItem ? "By Item Code" :
    context?.overallByVendor ? "By Vendor" :
    "By Kit + OEM + Item";
  const monthsToShow = context?.monthsToShow ?? months;

  const inner = `
    <p style="margin:0 0 12px">Attached is the latest forecast report.</p>
    <table role="presentation" cellspacing="0" cellpadding="0"
           style="border-collapse:collapse;font-size:14px;color:#111827">
      <tr>
        <td style="padding:6px 10px;background:#f9fafb;border:1px solid #e5e7eb"><b>Scope</b></td>
        <td style="padding:6px 10px;border:1px solid #e5e7eb">${escapeHtml(scope)}</td>
      </tr>
      <tr>
        <td style="padding:6px 10px;background:#f9fafb;border:1px solid #e5e7eb"><b>Months</b></td>
        <td style="padding:6px 10px;border:1px solid #e5e7eb">${escapeHtml(String(monthsToShow))}</td>
      </tr>
      <tr>
        <td style="padding:6px 10px;background:#f9fafb;border:1px solid #e5e7eb"><b>Rows</b></td>
        <td style="padding:6px 10px;border:1px solid #e5e7eb">${rows.toLocaleString()}</td>
      </tr>
    </table>
    <p style="margin:12px 0 0;color:#6b7280">A CSV file <b>forecast.csv</b> is attached.</p>
  `;

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f6f7f9;
               font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0"
           style="max-width:640px;margin:0 auto;background:#fff;border-radius:12px;border:1px solid #e5e7eb">
      <tr><td style="padding:18px 24px;border-bottom:1px solid #eef0f3">
        <h1 style="margin:0;font-size:18px">Forecast Report</h1>
      </td></tr>
      <tr><td style="padding:20px 24px">${inner}</td></tr>
      <tr><td style="padding:12px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#6b7280">
        Sent automatically by the Procurement Dashboard.
      </td></tr>
    </table>
  </body>
</html>`;
}

// ---------- route ----------
export async function POST(req: Request) {
  const { to, subject, csv, context } = await req.json();

  const toList = split(to || DEFAULT_TO);
  if (!toList.length) return NextResponse.json({ error: "recipient missing" }, { status: 400 });
  if (!csv || typeof csv !== "string") return NextResponse.json({ error: "csv required" }, { status: 400 });

  if (!FROM_EMAIL || !SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    return NextResponse.json({ error: "SMTP configuration incomplete in .env" }, { status: 500 });
  }

  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465, // SSL on 465, STARTTLS on 587
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });

    const html = renderForecastHTML(context ?? {}, csv);
    const text = "Attached is the latest forecast report.";

    await transporter.sendMail({
      from: FROM_EMAIL,
      to: toList,
      subject: subject || "Forecast Report",
      text,
      html,
      attachments: [
        {
          filename: "forecast.csv",
          content: Buffer.from(csv, "utf-8"),
          contentType: "text/csv",
        },
      ],
    });

    return NextResponse.json({ ok: true, sentTo: toList });
  } catch (err: any) {
    console.error("send-forecast-email failed:", err);
    return NextResponse.json({ error: `send forecast failed ${err?.message || err}` }, { status: 500 });
  }
}
