import { NextResponse } from "next/server";
import nodemailer from "nodemailer";

const DEFAULT_TO = process.env.FORECAST_UPLOAD_NOTIFY_TO || "";
const FROM_EMAIL = process.env.MAIL_FROM || "";
const SMTP_HOST = process.env.SMTP_HOST || "";
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_USER = process.env.SMTP_USER || "";
const SMTP_PASS = process.env.SMTP_PASS || "";

function splitEmails(v?: string) {
  return String(v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function renderUploadHTML(filename: string, note?: string, when?: string) {
  const escaped = (t: string) =>
    t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));

  const n = escaped(note || "New data uploaded.");
  const f = escaped(filename);
  const w = escaped(when || new Date().toISOString());

  return `<!doctype html>
<html>
  <body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;padding:20px;color:#111">
    <table style="max-width:600px;margin:auto;background:#fff;border:1px solid #e5e7eb;border-radius:8px">
      <tr><td style="padding:16px 24px;border-bottom:1px solid #e5e7eb">
        <h2 style="margin:0;font-size:18px">📦 Dashboard: New Data Uploaded</h2>
      </td></tr>
      <tr><td style="padding:20px 24px;font-size:14px;line-height:1.6">
        <p>${n}</p>
        <ul style="margin:0;padding-left:18px;color:#374151">
          <li><b>File</b>: ${f}</li>
          <li><b>Uploaded</b>: ${w}</li>
        </ul>
      </td></tr>
      <tr><td style="padding:12px 24px;font-size:12px;color:#6b7280;border-top:1px solid #e5e7eb">
        Sent automatically by the Procurement Dashboard.
      </td></tr>
    </table>
  </body>
</html>`;
}

export async function POST(req: Request) {
  const body = await req.json();
  const { filename, note, when } = body || {};

  const toList = splitEmails(DEFAULT_TO);

  if (!toList.length || !filename) {
    return NextResponse.json(
      { error: "FORECAST_UPLOAD_NOTIFY_TO or filename missing" },
      { status: 400 }
    );
  }
  if (!FROM_EMAIL || !SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    return NextResponse.json(
      { error: "SMTP configuration incomplete in .env" },
      { status: 500 }
    );
  }

  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });

    const htmlBody = renderUploadHTML(filename, note, when);
    const textBody = `${note || "New data uploaded."}\nFile: ${filename}\nTime: ${
      when || new Date().toISOString()
    }`;

    await transporter.sendMail({
      from: FROM_EMAIL,
      to: toList,
      subject: "Dashboard: New data uploaded",
      text: textBody,
      html: htmlBody,
    });

    return NextResponse.json({ ok: true, sentTo: toList });
  } catch (err: any) {
    console.error("Email send failed:", err);
    return NextResponse.json(
      { error: `Email send failed: ${err.message || err}` },
      { status: 500 }
    );
  }
}
