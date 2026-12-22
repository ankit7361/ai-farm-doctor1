const express = require('express');
const path = require('path');
const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const GKEY = process.env.GEMINI_API_KEY, AKEY = process.env.ANTHROPIC_API_KEY;
const KEY = GKEY || AKEY;
const GMODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const AMODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';

// turns: [{role:'user'|'assistant', text, image?:{mime,data}}]
async function ask(system, turns, max = 1800, json = false) {
  if (GKEY) {
    const contents = turns.map(t => ({ role: t.role === 'user' ? 'user' : 'model',
      parts: [...(t.image ? [{ inline_data: { mime_type: t.image.mime, data: t.image.data } }] : []), { text: t.text }] }));
    const generationConfig = { maxOutputTokens: max, ...(json ? { responseMimeType: 'application/json' } : {}) };
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GMODEL}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': GKEY },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error?.message || 'Gemini API error');
    return (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  }
  const messages = turns.map(t => ({ role: t.role, content: t.image
    ? [{ type: 'image', source: { type: 'base64', media_type: t.image.mime, data: t.image.data } }, { type: 'text', text: t.text }] : t.text }));
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': AKEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: AMODEL, max_tokens: max, system, messages }) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error?.message || 'Claude API error');
  return d.content.map(c => c.text || '').join('');
}

const DIAG_SYSTEM = `You are AI Farm Doctor, an expert agronomist and plant pathologist helping Indian farmers.
Analyse the crop photo (if any) and the farmer's description. Reply with ONLY a JSON object (no markdown) with keys:
"problem" (string, most likely disease/pest/deficiency/or "Healthy"), "confidence" (0-100 number),
"severity" ("Low"|"Medium"|"High"), "crop" (string), "causes" (string[]), "symptoms_seen" (string[]),
"organic_treatment" (string[]), "chemical_treatment" (string[] - name active ingredients, advise following label dose),
"prevention" (string[]), "expert_advice" (string - when to contact a local Krishi Vigyan Kendra / agri officer).
Use simple language. Write all values in the requested language. If the image is unclear, say so and lower confidence.`;

app.post('/api/diagnose', async (req, res) => {
  const { image, crop, symptoms, location, lang } = req.body || {};
  if (!image && !symptoms) return res.status(400).json({ error: 'Provide a photo or describe the symptoms.' });
  if (!KEY) return res.json({ demo: true, result: demo() });
  try {
    let image_ = null;
    if (image) {
      const m = image.match(/^data:(image\/\w+);base64,(.+)$/);
      if (!m) return res.status(400).json({ error: 'Invalid image.' });
      image_ = { mime: m[1], data: m[2] };
    }
    const text = `Language: ${lang === 'hi' ? 'Hindi' : 'English'}\nCrop: ${crop || 'unknown'}\nLocation: ${location || 'India'}\nFarmer's description: ${symptoms || '(none)'}`;
    const out = await ask(DIAG_SYSTEM, [{ role: 'user', text, image: image_ }], 1800, true);
    const json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    res.json({ result: json });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/chat', async (req, res) => {
  const { history = [], message, context, lang } = req.body || {};
  if (!message) return res.status(400).json({ error: 'Empty message.' });
  if (!KEY) return res.json({ reply: 'Demo mode: set GEMINI_API_KEY or ANTHROPIC_API_KEY to enable live farming advice.' });
  try {
    const system = `You are AI Farm Doctor, a friendly farming assistant for Indian farmers. Answer briefly and practically in ${lang === 'hi' ? 'Hindi' : 'English'}. Earlier diagnosis context: ${JSON.stringify(context || {})}. Recommend consulting local agri experts for serious cases and always follow pesticide label instructions.`;
    const turns = [...history.slice(-10).map(h => ({ role: h.role, text: h.content })), { role: 'user', text: message }];
    res.json({ reply: await ask(system, turns, 700) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

function demo() {
  return { problem: 'Early Blight (demo sample)', confidence: 82, severity: 'Medium', crop: 'Tomato',
    causes: ['Fungus Alternaria solani', 'Warm, humid weather', 'Infected crop residue'],
    symptoms_seen: ['Brown spots with concentric rings on lower leaves', 'Yellowing around spots'],
    organic_treatment: ['Remove affected leaves', 'Spray neem oil 3–5 ml/litre every 7 days', 'Spray Trichoderma / Bacillus subtilis bio-fungicide'],
    chemical_treatment: ['Mancozeb or Chlorothalonil as per label dose'],
    prevention: ['Crop rotation', 'Avoid overhead watering', 'Stake plants for airflow'],
    expert_advice: 'If more than 30% of leaves are affected, contact your nearest Krishi Vigyan Kendra.' };
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🌾 AI Farm Doctor running at http://localhost:${PORT}  (${KEY ? (GKEY ? 'live AI: Gemini' : 'live AI: Claude') : 'DEMO mode – set GEMINI_API_KEY or ANTHROPIC_API_KEY'})`));
