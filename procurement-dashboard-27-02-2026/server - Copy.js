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

app.get('/api/ai/analyze', (_req, res) => {
  res.status(200).json({ ok: true, message: 'POST { question, context }' });
});

app.post('/api/ai/analyze', async (req, res) => {
  try {
    const { question, context } = req.body ?? {};
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'Missing GEMINI_API_KEY' });
    }
    if (!question) return res.status(400).json({ error: "Missing 'question' in body" });

    const model = process.env.GEMINI_MODEL || 'gemini-1.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;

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

    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const raw = await r.text();
    let json = null;
    try { json = JSON.parse(raw); } catch {}

    if (!r.ok) {
      return res.status(r.status).json({
        error: `Gemini ${r.status}`,
        detail: typeof json === 'string' ? json : json?.error || json,
      });
    }

    const text =
      json?.candidates?.[0]?.content?.parts
        ?.map((p) => p?.text || '')
        .join('\n')
        .trim() || '';

    if (!text) return res.status(502).json({ error: 'Empty response from Gemini', detail: json });
    res.status(200).json({ text });
  } catch (e) {
    res.status(500).json({ error: e?.message || 'LLM call failed' });
  }
});

const PORT = process.env.PORT || 8787;
app.listen(PORT, () => {
  console.log(`🔌 AI server listening on http://localhost:${PORT}`);
});
