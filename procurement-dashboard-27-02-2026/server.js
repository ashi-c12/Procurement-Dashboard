import 'dotenv/config';
import express from 'express';
import cors from 'cors';

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(cors({ origin: true }));

const SYSTEM_PROMPT = `
You are a senior Procurement Insights Analyst.
Use ONLY the structured JSON context provided.
Be concise, numeric, and executive-ready. If bullets requested, obey the count.
If a table is requested, return a Markdown table. Never invent data.
`.trim();


/* ============================
   Gemini key rotation (GLOBAL)
============================ */
const GEMINI_KEYS = (process.env.GEMINI_API_KEY || '')
  .split(',')
  .map(k => k.trim())
  .filter(Boolean);

if (!GEMINI_KEYS.length) {
  throw new Error('No GEMINI_API_KEY(s) configured');
}

let keyIndex = 0;

function getNextGeminiKey() {
  const key = GEMINI_KEYS[keyIndex];
  keyIndex = (keyIndex + 1) % GEMINI_KEYS.length;
  return key;
}

/* ============================
   Gemini call with retry
============================ */
async function callGeminiWithRetry(model, payload) {
  let lastError;

  for (let i = 0; i < GEMINI_KEYS.length; i++) {
    const apiKey = getNextGeminiKey();
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (r.ok) return r;

    lastError = await r.text();

    // Retry only on quota / auth issues
    if (![429, 403].includes(r.status)) break;

    console.warn(`🔄 Gemini key exhausted, rotating (status ${r.status})`);
  }

  throw new Error(`Gemini failed after all keys tried: ${lastError}`);
}


/* ============================
   Health / hint endpoint
============================ */
app.get('/api/ai/analyze', (_req, res) => {
  res.status(200).json({ ok: true, message: 'POST { question, context }' });
});

/* ============================
   Main AI endpoint
============================ */
app.post('/api/ai/analyze', async (req, res) => {
  try {
    const { question, context } = req.body ?? {};

    if (!question) {
      return res.status(400).json({ error: "Missing 'question' in body" });
    }

    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

    const safeContext = JSON.stringify(context ?? {}, null, 2).slice(0, 150_000);
    const userPrompt = [
      `Question:\n${question}`,
      `Context JSON (structured aggregates only):\n${safeContext}`,
      `Instructions:\n- Use only the context.\n- Respect requested format (bullets/tables).`,
    ].join('\n\n');

    const payload = {
      contents: [
        {
          role: 'user',
          parts: [{ text: SYSTEM_PROMPT }, { text: userPrompt }],
        },
      ],
      generationConfig: { temperature: 0.2 },
    };

    // 🔥 Key rotation + retry happens here
    const r = await callGeminiWithRetry(model, payload);

    const raw = await r.text();
    const json = JSON.parse(raw);

    const text =
      json?.candidates?.[0]?.content?.parts
        ?.map(p => p?.text || '')
        .join('\n')
        .trim();

    if (!text) {
      return res.status(502).json({
        error: 'Empty response from Gemini',
        detail: json,
      });
    }

    res.status(200).json({ text });
  } catch (e) {
    res.status(500).json({ error: e.message || 'LLM call failed' });
  }
});

/* ============================
   Server start
============================ */
const PORT = process.env.PORT || 8787;
app.listen(PORT, () => {
  console.log(`🔌 AI server listening on http://localhost:${PORT}`);
});