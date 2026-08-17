import express from "express";
import cors from "cors";
import "dotenv/config";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const API_KEY = process.env.ANTHROPIC_API_KEY;
// Check https://docs.claude.com/en/docs/about-claude/models for the current
// list of model IDs — this one is a placeholder and may not be current.
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

if (!API_KEY) {
  console.warn(
    "[server] ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key."
  );
}

app.post("/api/generate", async (req, res) => {
  const { system, prompt, useSearch } = req.body || {};
  if (!prompt) {
    return res.status(400).json({ error: "Missing prompt" });
  }

  const body = {
    model: MODEL,
    max_tokens: 1000,
    system,
    messages: [{ role: "user", content: prompt }],
  };
  if (useSearch) {
    // web_search_20250305 is the widely-supported version as of writing.
    // A newer web_search_20260209 version (with dynamic filtering) also
    // exists — check the docs and swap this string if you want it.
    body.tools = [{ type: "web_search_20250305", name: "web_search" }];
  }

  try {
    const anthropicRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
    });

    const data = await anthropicRes.json();

    if (!anthropicRes.ok) {
      console.error("[server] Anthropic API error:", data);
      return res
        .status(anthropicRes.status)
        .json({ error: data?.error?.message || "Anthropic API error" });
    }

    const text = (data.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n");

    res.json({ text });
  } catch (err) {
    console.error("[server] Request failed:", err);
    res.status(500).json({ error: "Server error contacting Anthropic API" });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`[server] API proxy listening on http://localhost:${PORT}`);
});
