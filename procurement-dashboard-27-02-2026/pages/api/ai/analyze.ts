// pages/api/ai/analyze.ts
import type { NextApiRequest, NextApiResponse } from "next";

/* ======================================================
   System Prompt
====================================================== */
const SYSTEM_PROMPT = `
You are a senior Procurement Insights Analyst.
Use ONLY the structured JSON context provided by the user.
Be concise, numeric, and executive-ready.
If asked for bullets, obey the count.
If a table is requested, return a Markdown table.
Never invent data outside the context.
`.trim();

/* ======================================================
   Gemini API Key Rotation (GLOBAL)
====================================================== */
const GEMINI_KEYS = (process.env.GEMINI_API_KEY || "")
  .split(",")
  .map(k => k.trim())
  .filter(Boolean);

if (!GEMINI_KEYS.length) {
  throw new Error("No GEMINI_API_KEY(s) configured");
}

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-1.5-flash";

let keyIndex = 0;

function getNextGeminiKey() {
  const key = GEMINI_KEYS[keyIndex];
  keyIndex = (keyIndex + 1) % GEMINI_KEYS.length;
  return key;
}

/* ======================================================
   Gemini Call with Retry (Quota Safe)
====================================================== */
async function callGeminiWithRetry(payload: any) {
  let lastError: any = null;

  for (let i = 0; i < GEMINI_KEYS.length; i++) {
    const apiKey = getNextGeminiKey();
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const raw = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }

    if (res.ok) {
      return data;
    }

    lastError = {
      status: res.status,
      detail: data,
    };

    // Retry only on quota / auth exhaustion
    if (![429, 403].includes(res.status)) {
      break;
    }

    console.warn(`🔄 Gemini key exhausted, rotating (status ${res.status})`);
  }

  throw new Error(
    `Gemini failed after all keys tried: ${JSON.stringify(lastError)}`
  );
}

/* ======================================================
   API Handler
====================================================== */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  // Health check / browser ping
  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      message: "POST { question, context } to this endpoint.",
    });
  }

  if (req.method !== "POST") {
    return res.status(405).end("Method Not Allowed");
  }

  try {
    const { question, context } = (req.body ?? {}) as {
      question?: string;
      context?: unknown;
    };

    if (!question) {
      return res.status(400).json({
        error: "Missing 'question' in body",
      });
    }

    // Limit context size to avoid payload overflow
    const safeContext = JSON.stringify(context ?? {}, null, 2).slice(0, 150_000);

    const userPrompt = [
      `Question:\n${question}`,
      `Context JSON (structured aggregates only):\n${safeContext}`,
      `Instructions:\n- Use only the numbers in the context JSON.\n- Respect requested output format.`,
    ].join("\n\n");

    const payload = {
      contents: [
        {
          role: "user",
          parts: [
            { text: SYSTEM_PROMPT },
            { text: userPrompt },
          ],
        },
      ],
      generationConfig: { temperature: 0.2 },
    };

    // 🔥 Key rotation + retry happens here
    const data = await callGeminiWithRetry(payload);

    const text =
      data?.candidates?.[0]?.content?.parts
        ?.map((p: any) => p?.text || "")
        .join("\n")
        .trim() || "";

    if (!text) {
      return res.status(502).json({
        error: "Empty response from Gemini",
        detail: data,
      });
    }

    return res.status(200).json({ text });
  } catch (err: any) {
    return res.status(500).json({
      error: err?.message || "LLM call failed",
    });
  }
}
