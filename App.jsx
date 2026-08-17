import { useState, useEffect, useRef } from "react";
import {
  Search, TrendingUp, Users, AlertTriangle, Loader2, ChevronRight,
  Radio, FileText, Clock, X, ArrowLeft, Signal, Crosshair, RotateCcw
} from "lucide-react";
import { storage } from "./lib/storage.js";

const HISTORY_KEY = "briefings-index";

// ---------- helpers ----------

function stripFence(text) {
  return text.replace(/```json/gi, "").replace(/```/g, "").trim();
}

function extractJSON(text) {
  const cleaned = stripFence(text);
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]); } catch (e2) { /* fall through */ }
    }
    throw new Error("Could not parse response");
  }
}

// Calls our own backend (server/index.js), which holds the real Anthropic
// API key and forwards the request. The browser never sees the key and
// never talks to api.anthropic.com directly (that call would be blocked by
// CORS anyway, outside the Claude.ai artifact sandbox).
async function askClaude({ system, prompt, useSearch }) {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ system, prompt, useSearch }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Request failed (" + res.status + ")");
  }
  const { text } = await res.json();
  if (!text) throw new Error("Empty response");
  return extractJSON(text);
}

function fmtMoney(n) {
  if (n == null || isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e12) return "$" + (n / 1e12).toFixed(1) + "T";
  if (abs >= 1e9) return "$" + (n / 1e9).toFixed(1) + "B";
  if (abs >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (abs >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
  return "$" + n;
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function uid() { return Math.random().toString(36).slice(2, 10); }

// ---------- steps config ----------

const STEPS = [
  { key: "sizing", label: "Sizing the market" },
  { key: "competitors", label: "Mapping the field" },
  { key: "summary", label: "Drafting the assessment" },
];

export default function MarketIntel() {
  const [idea, setIdea] = useState("");
  const [industry, setIndustry] = useState("");
  const [geography, setGeography] = useState("Global");
  const [stage, setStage] = useState("form"); // form | loading | report | error
  const [stepIndex, setStepIndex] = useState(0);
  const [error, setError] = useState("");
  const [report, setReport] = useState(null);
  const [history, setHistory] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const cancelRef = useRef(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await storage.get(HISTORY_KEY, false);
        if (res && res.value) setHistory(JSON.parse(res.value));
      } catch (e) { /* no history yet */ }
    })();
  }, []);

  async function saveToHistory(entry) {
    try {
      const next = [entry, ...history].slice(0, 20);
      setHistory(next);
      await storage.set(HISTORY_KEY, JSON.stringify(next), false);
    } catch (e) { /* best effort */ }
  }

  async function deleteHistoryItem(id) {
    const next = history.filter((h) => h.id !== id);
    setHistory(next);
    try { await storage.set(HISTORY_KEY, JSON.stringify(next), false); } catch (e) {}
  }

  function openHistoryItem(item) {
    setReport(item.report);
    setIdea(item.idea);
    setIndustry(item.industry);
    setGeography(item.geography);
    setStage("report");
    setShowHistory(false);
  }

  async function generate() {
    if (!idea.trim()) return;
    cancelRef.current = false;
    setStage("loading");
    setStepIndex(0);
    setError("");
    const context = `Product/startup idea: "${idea.trim()}"` +
      (industry ? `\nIndustry / category: ${industry.trim()}` : "") +
      (geography ? `\nTarget geography: ${geography.trim()}` : "");

    try {
      // Step 1 — market sizing
      const sizing = await askClaude({
        useSearch: true,
        system: "You are a market-research analyst. Research the idea using web search, grounding figures in real, current industry data where possible. Respond with ONLY one raw JSON object, no markdown fences, no commentary, no preamble. Keep every text field terse. Schema: {\"tam\":{\"label\":string (e.g. \\\"$42B\\\"),\"raw_usd\":number,\"note\":string (<=18 words)},\"sam\":{\"label\":string,\"raw_usd\":number,\"note\":string (<=18 words)},\"som\":{\"label\":string,\"raw_usd\":number,\"note\":string (<=18 words)},\"methodology\":string (<=45 words, plain text),\"trends\":[string (<=14 words) x3],\"sources\":[string (<=8 words, publication or org names only) x2 to 3]}. raw_usd must be a plain number in USD (no symbols, no commas). tam > sam > som always.",
        prompt: context + "\n\nProduce the market sizing JSON now.",
      });
      if (cancelRef.current) return;
      setStepIndex(1);

      // Step 2 — competitors
      const comp = await askClaude({
        useSearch: true,
        system: "You are a competitive-intelligence analyst. Research the idea using web search and identify real, currently active competitors or closest analogues. Respond with ONLY one raw JSON object, no markdown fences, no commentary. Schema: {\"competitors\":[{\"name\":string,\"funding\":string (<=8 words, e.g. \\\"$120M Series C\\\" or \\\"Bootstrapped\\\" or \\\"Public\\\"),\"description\":string (<=16 words),\"positioning\":\"Direct\"|\"Adjacent\"} x4]}. Order by competitive threat, most direct first.",
        prompt: context + "\n\nProduce the competitor JSON now.",
      });
      if (cancelRef.current) return;
      setStepIndex(2);

      // Step 3 — synthesis (no search, uses prior findings)
      const summary = await askClaude({
        useSearch: false,
        system: "You are a principal analyst writing the top-line verdict of an intelligence briefing, based on findings your team already gathered. Respond with ONLY one raw JSON object, no markdown fences, no commentary. Schema: {\"summary\":string (<=45 words, punchy, specific, no hedging filler),\"opportunity_score\":\"High\"|\"Medium\"|\"Low\",\"key_risk\":string (<=20 words)}.",
        prompt: context +
          `\n\nMarket sizing findings: TAM ${sizing.tam.label}, SAM ${sizing.sam.label}, SOM ${sizing.som.label}. Methodology: ${sizing.methodology}` +
          `\n\nCompetitors found: ` + comp.competitors.map((c) => c.name + " (" + c.funding + ")").join(", ") +
          `\n\nWrite the verdict JSON now.`,
      });
      if (cancelRef.current) return;

      const full = { sizing, competitors: comp.competitors, ...summary, generatedAt: new Date().toISOString() };
      setReport(full);
      setStage("report");
      saveToHistory({ id: uid(), idea: idea.trim(), industry: industry.trim(), geography: geography.trim(), timestamp: Date.now(), report: full });
    } catch (e) {
      setError(e.message || "Something went wrong while researching this idea.");
      setStage("error");
    }
  }

  function resetForm() {
    cancelRef.current = true;
    setReport(null);
    setStage("form");
    setError("");
  }

  return (
    <div className="min-h-screen w-full" style={{ background: "#12192B" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&family=IBM+Plex+Mono:wght@400;500;600&display=swap');
        .mi-eyebrow { font-family:'Space Grotesk',sans-serif; letter-spacing:0.14em; }
        .mi-display { font-family:'Space Grotesk',sans-serif; }
        .mi-serif { font-family:'Source Serif 4',serif; }
        .mi-mono { font-family:'IBM Plex Mono',monospace; }
        .mi-sweep { transform-origin: 50% 50%; animation: mi-spin 6s linear infinite; }
        @keyframes mi-spin { from { transform: rotate(0deg);} to { transform: rotate(360deg);} }
        @media (prefers-reduced-motion: reduce) { .mi-sweep { animation: none; } }
        .mi-scroll::-webkit-scrollbar { width:6px; }
        .mi-scroll::-webkit-scrollbar-thumb { background:#2C3A5C; border-radius:4px; }
      `}</style>

      <div className="max-w-5xl mx-auto px-5 py-8 sm:px-8 sm:py-12">
        <Header onHistory={() => setShowHistory(true)} historyCount={history.length} />

        {stage === "form" && (
          <FormView
            idea={idea} setIdea={setIdea}
            industry={industry} setIndustry={setIndustry}
            geography={geography} setGeography={setGeography}
            onSubmit={generate}
          />
        )}

        {stage === "loading" && <LoadingView stepIndex={stepIndex} onCancel={resetForm} />}

        {stage === "error" && <ErrorView error={error} onRetry={generate} onBack={resetForm} />}

        {stage === "report" && report && (
          <ReportView idea={idea} industry={industry} geography={geography} report={report} onNew={resetForm} />
        )}
      </div>

      {showHistory && (
        <HistoryPanel
          history={history}
          onOpen={openHistoryItem}
          onDelete={deleteHistoryItem}
          onClose={() => setShowHistory(false)}
        />
      )}
    </div>
  );
}

// ---------- subcomponents ----------

function Header({ onHistory, historyCount }) {
  return (
    <div className="flex items-center justify-between mb-10">
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "#1B2540", border: "1px solid #2C3A5C" }}>
          <Crosshair size={16} color="#E8A33D" strokeWidth={2} />
        </div>
        <div>
          <div className="mi-eyebrow text-[11px] uppercase text-[#8B96B8]">Field Office · Market Intelligence</div>
          <div className="mi-display text-[15px] text-[#EDEAE0] font-semibold tracking-wide">DOSSIER</div>
        </div>
      </div>
      <button
        onClick={onHistory}
        className="mi-mono text-[12px] text-[#8B96B8] hover:text-[#EDEAE0] transition-colors flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#2C3A5C] hover:border-[#5FA8A0]"
      >
        <Clock size={13} /> ARCHIVE ({historyCount})
      </button>
    </div>
  );
}

function FormView({ idea, setIdea, industry, setIndustry, geography, setGeography, onSubmit }) {
  return (
    <div>
      <div className="mb-10">
        <div className="mi-eyebrow text-[11px] uppercase text-[#E8A33D] mb-3">Requisition · New Briefing</div>
        <h1 className="mi-display text-[32px] sm:text-[40px] leading-[1.1] font-semibold text-[#EDEAE0] max-w-xl">
          Size the market. Map the field. Ship the case.
        </h1>
        <p className="mi-serif text-[15px] text-[#8B96B8] mt-4 max-w-lg leading-relaxed">
          Describe a product or startup idea. This desk will research live sources, estimate TAM / SAM / SOM,
          and return a competitor map with a top-line verdict.
        </p>
      </div>

      <div className="rounded-lg p-6 sm:p-8" style={{ background: "#1B2540", border: "1px solid #2C3A5C" }}>
        <label className="mi-eyebrow text-[11px] uppercase text-[#8B96B8] block mb-2">Subject of inquiry</label>
        <textarea
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          placeholder="e.g. An AI copilot that helps freelance accountants auto-categorize client transactions and flag audit risk"
          rows={3}
          className="mi-serif w-full bg-transparent text-[#EDEAE0] text-[16px] leading-relaxed placeholder-[#4E5A7D] outline-none resize-none border-b border-[#2C3A5C] focus:border-[#5FA8A0] pb-3 transition-colors"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-6">
          <div>
            <label className="mi-eyebrow text-[11px] uppercase text-[#8B96B8] block mb-2">Category (optional)</label>
            <input
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="fintech, devtools, healthcare..."
              className="mi-mono w-full bg-transparent text-[#EDEAE0] text-[13px] placeholder-[#4E5A7D] outline-none border-b border-[#2C3A5C] focus:border-[#5FA8A0] pb-2 transition-colors"
            />
          </div>
          <div>
            <label className="mi-eyebrow text-[11px] uppercase text-[#8B96B8] block mb-2">Territory</label>
            <input
              value={geography}
              onChange={(e) => setGeography(e.target.value)}
              placeholder="Global, US, EU, India..."
              className="mi-mono w-full bg-transparent text-[#EDEAE0] text-[13px] placeholder-[#4E5A7D] outline-none border-b border-[#2C3A5C] focus:border-[#5FA8A0] pb-2 transition-colors"
            />
          </div>
        </div>

        <button
          onClick={onSubmit}
          disabled={!idea.trim()}
          className="mi-eyebrow mt-8 w-full sm:w-auto px-6 py-3 rounded text-[12px] uppercase tracking-wider font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
          style={{ background: "#E8A33D", color: "#12192B" }}
        >
          <Search size={14} strokeWidth={2.5} /> Open the file
        </button>
      </div>
    </div>
  );
}

function LoadingView({ stepIndex, onCancel }) {
  return (
    <div className="rounded-lg p-10 sm:p-14 flex flex-col items-center text-center" style={{ background: "#1B2540", border: "1px solid #2C3A5C" }}>
      <div className="relative w-20 h-20 mb-8">
        <svg viewBox="0 0 100 100" className="w-full h-full">
          <circle cx="50" cy="50" r="44" fill="none" stroke="#2C3A5C" strokeWidth="1.5" />
          <circle cx="50" cy="50" r="30" fill="none" stroke="#2C3A5C" strokeWidth="1.5" />
          <g className="mi-sweep">
            <line x1="50" y1="50" x2="50" y2="8" stroke="#E8A33D" strokeWidth="2" strokeLinecap="round" opacity="0.9" />
          </g>
          <circle cx="50" cy="50" r="3" fill="#E8A33D" />
        </svg>
      </div>
      <div className="mi-eyebrow text-[11px] uppercase text-[#5FA8A0] mb-2">Researching in progress</div>
      <div className="mi-display text-[20px] text-[#EDEAE0] font-medium mb-8">
        {STEPS[stepIndex]?.label}…
      </div>
      <div className="flex items-center gap-3 mb-10">
        {STEPS.map((s, i) => (
          <div key={s.key} className="flex items-center gap-3">
            <div
              className="w-2 h-2 rounded-full transition-colors"
              style={{ background: i < stepIndex ? "#5FA8A0" : i === stepIndex ? "#E8A33D" : "#2C3A5C" }}
            />
            {i < STEPS.length - 1 && <div className="w-8 h-px" style={{ background: "#2C3A5C" }} />}
          </div>
        ))}
      </div>
      <button onClick={onCancel} className="mi-mono text-[12px] text-[#8B96B8] hover:text-[#EDEAE0] transition-colors">
        Cancel
      </button>
    </div>
  );
}

function ErrorView({ error, onRetry, onBack }) {
  return (
    <div className="rounded-lg p-10 text-center" style={{ background: "#1B2540", border: "1px solid #C1584B" }}>
      <AlertTriangle size={28} color="#C1584B" className="mx-auto mb-4" />
      <div className="mi-eyebrow text-[11px] uppercase text-[#C1584B] mb-2">Briefing incomplete</div>
      <p className="mi-serif text-[#EDEAE0] mb-8 max-w-md mx-auto">{error}</p>
      <div className="flex items-center justify-center gap-3">
        <button onClick={onBack} className="mi-mono text-[12px] px-4 py-2 rounded border border-[#2C3A5C] text-[#8B96B8] hover:text-[#EDEAE0] transition-colors">
          Back
        </button>
        <button onClick={onRetry} className="mi-mono text-[12px] px-4 py-2 rounded flex items-center gap-2" style={{ background: "#E8A33D", color: "#12192B" }}>
          <RotateCcw size={13} /> Retry
        </button>
      </div>
    </div>
  );
}

function MarketRings({ sizing }) {
  const outerR = 140;
  const samR = clamp(outerR * Math.sqrt(sizing.sam.raw_usd / Math.max(sizing.tam.raw_usd, 1)), 60, 118);
  const somR = clamp(outerR * Math.sqrt(sizing.som.raw_usd / Math.max(sizing.tam.raw_usd, 1)), 28, samR - 18);
  const cx = 160, cy = 160;

  return (
    <svg viewBox="0 0 320 320" className="w-full max-w-[320px] mx-auto">
      {[...Array(24)].map((_, i) => {
        const angle = (i / 24) * Math.PI * 2;
        const r1 = outerR + 6, r2 = outerR + (i % 3 === 0 ? 14 : 10);
        return (
          <line
            key={i}
            x1={cx + r1 * Math.cos(angle)} y1={cy + r1 * Math.sin(angle)}
            x2={cx + r2 * Math.cos(angle)} y2={cy + r2 * Math.sin(angle)}
            stroke="#2C3A5C" strokeWidth="1"
          />
        );
      })}
      <circle cx={cx} cy={cy} r={outerR} fill="none" stroke="#3A4A70" strokeWidth="1.5" />
      <circle cx={cx} cy={cy} r={samR} fill="#213258" stroke="#5FA8A0" strokeWidth="1.5" />
      <circle cx={cx} cy={cy} r={somR} fill="#E8A33D" opacity="0.9" />
      <text x={cx} y={cy - somR - 12} textAnchor="middle" className="mi-mono" fontSize="11" fill="#5FA8A0">SAM {sizing.sam.label}</text>
      <text x={cx} y={38} textAnchor="middle" className="mi-mono" fontSize="11" fill="#8B96B8">TAM {sizing.tam.label}</text>
      <text x={cx} y={cy + 4} textAnchor="middle" className="mi-mono" fontSize="12" fontWeight="600" fill="#12192B">{sizing.som.label}</text>
      <text x={cx} y={cy + 17} textAnchor="middle" className="mi-mono" fontSize="8" fill="#12192B" opacity="0.7">SOM</text>
    </svg>
  );
}

function scoreColor(score) {
  if (score === "High") return "#5FA8A0";
  if (score === "Low") return "#C1584B";
  return "#E8A33D";
}

function ReportView({ idea, industry, geography, report, onNew }) {
  const date = new Date(report.generatedAt);
  return (
    <div>
      <div className="flex items-start justify-between mb-6 gap-4 flex-wrap">
        <div>
          <div className="mi-eyebrow text-[11px] uppercase text-[#E8A33D] mb-2 flex items-center gap-2">
            <Radio size={12} /> Briefing complete
            {industry && <span className="text-[#4E5A7D]">· {industry}</span>}
            <span className="text-[#4E5A7D]">· {geography || "Global"}</span>
          </div>
          <h1 className="mi-display text-[24px] sm:text-[28px] leading-tight font-semibold text-[#EDEAE0] max-w-2xl">{idea}</h1>
        </div>
        <button onClick={onNew} className="mi-mono text-[12px] text-[#8B96B8] hover:text-[#EDEAE0] flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#2C3A5C] hover:border-[#5FA8A0] transition-colors shrink-0">
          <ArrowLeft size={13} /> New briefing
        </button>
      </div>

      {/* Verdict strip */}
      <div className="rounded-lg p-5 mb-6 flex flex-col sm:flex-row sm:items-center gap-4" style={{ background: "#1B2540", border: "1px solid #2C3A5C" }}>
        <div className="flex items-center gap-2 shrink-0">
          <Signal size={16} color={scoreColor(report.opportunity_score)} />
          <span className="mi-eyebrow text-[11px] uppercase" style={{ color: scoreColor(report.opportunity_score) }}>
            Signal: {report.opportunity_score}
          </span>
        </div>
        <div className="w-px h-4 bg-[#2C3A5C] hidden sm:block" />
        <p className="mi-serif text-[14px] text-[#EDEAE0] leading-relaxed">{report.summary}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Left: rings + risk */}
        <div className="lg:col-span-2 rounded-lg p-6" style={{ background: "#1B2540", border: "1px solid #2C3A5C" }}>
          <div className="mi-eyebrow text-[11px] uppercase text-[#8B96B8] mb-4">Market map</div>
          <MarketRings sizing={report.sizing} />
          <div className="mt-6 space-y-3">
            <RingStat label="TAM" val={report.sizing.tam} dot="#8B96B8" />
            <RingStat label="SAM" val={report.sizing.sam} dot="#5FA8A0" />
            <RingStat label="SOM" val={report.sizing.som} dot="#E8A33D" />
          </div>
          <p className="mi-serif text-[12.5px] text-[#8B96B8] leading-relaxed mt-5 pt-5 border-t border-[#2C3A5C]">
            {report.sizing.methodology}
          </p>
          <div className="mt-5 pt-5 border-t border-[#2C3A5C] flex items-start gap-2">
            <AlertTriangle size={14} color="#C1584B" className="mt-0.5 shrink-0" />
            <p className="mi-serif text-[12.5px] text-[#EDEAE0]"><span className="text-[#C1584B]">Key risk —</span> {report.key_risk}</p>
          </div>
        </div>

        {/* Right: trends + competitors */}
        <div className="lg:col-span-3 flex flex-col gap-6">
          <div className="rounded-lg p-6" style={{ background: "#1B2540", border: "1px solid #2C3A5C" }}>
            <div className="mi-eyebrow text-[11px] uppercase text-[#8B96B8] mb-4 flex items-center gap-2">
              <TrendingUp size={13} /> Signals in the field
            </div>
            <ul className="space-y-2.5">
              {report.sizing.trends.map((t, i) => (
                <li key={i} className="mi-serif text-[14px] text-[#EDEAE0] flex gap-2.5">
                  <span className="mi-mono text-[11px] text-[#E8A33D] mt-1">{String(i + 1).padStart(2, "0")}</span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg p-6" style={{ background: "#1B2540", border: "1px solid #2C3A5C" }}>
            <div className="mi-eyebrow text-[11px] uppercase text-[#8B96B8] mb-4 flex items-center gap-2">
              <Users size={13} /> Known operators
            </div>
            <div className="space-y-3">
              {report.competitors.map((c, i) => (
                <div key={i} className="flex items-start justify-between gap-3 pb-3 border-b border-[#2C3A5C] last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="mi-display text-[14px] font-semibold text-[#EDEAE0]">{c.name}</span>
                      <span
                        className="mi-mono text-[9px] uppercase px-1.5 py-0.5 rounded"
                        style={{
                          color: c.positioning === "Direct" ? "#C1584B" : "#5FA8A0",
                          border: "1px solid " + (c.positioning === "Direct" ? "#C1584B" : "#5FA8A0"),
                        }}
                      >
                        {c.positioning}
                      </span>
                    </div>
                    <p className="mi-serif text-[12.5px] text-[#8B96B8] mt-1">{c.description}</p>
                  </div>
                  <span className="mi-mono text-[11px] text-[#E8A33D] shrink-0 text-right">{c.funding}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg p-5 flex items-center justify-between flex-wrap gap-2" style={{ background: "#161E36", border: "1px solid #2C3A5C" }}>
            <div className="mi-mono text-[10.5px] text-[#4E5A7D] flex items-center gap-1.5">
              <FileText size={11} /> Sources: {report.sizing.sources.join(" · ")}
            </div>
            <div className="mi-mono text-[10.5px] text-[#4E5A7D]">
              Filed {date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function RingStat({ label, val, dot }) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span className="w-2 h-2 rounded-full" style={{ background: dot }} />
        <span className="mi-eyebrow text-[11px] uppercase text-[#8B96B8]">{label}</span>
      </div>
      <div className="text-right">
        <div className="mi-mono text-[13px] text-[#EDEAE0] font-medium">{val.label}</div>
        <div className="mi-serif text-[10.5px] text-[#5F6B8C] max-w-[160px]">{val.note}</div>
      </div>
    </div>
  );
}

function HistoryPanel({ history, onOpen, onDelete, onClose }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end" style={{ background: "rgba(10,14,26,0.6)" }} onClick={onClose}>
      <div
        className="w-full sm:w-[380px] h-full mi-scroll overflow-y-auto p-6"
        style={{ background: "#161E36", borderLeft: "1px solid #2C3A5C" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <div className="mi-eyebrow text-[11px] uppercase text-[#8B96B8]">Archive</div>
          <button onClick={onClose} className="text-[#8B96B8] hover:text-[#EDEAE0]"><X size={18} /></button>
        </div>
        {history.length === 0 && (
          <p className="mi-serif text-[13px] text-[#5F6B8C]">No filed briefings yet. Run one and it'll land here.</p>
        )}
        <div className="space-y-2">
          {history.map((h) => (
            <div
              key={h.id}
              className="group rounded p-3 cursor-pointer transition-colors"
              style={{ border: "1px solid #2C3A5C" }}
              onClick={() => onOpen(h)}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="mi-serif text-[13px] text-[#EDEAE0] leading-snug line-clamp-2">{h.idea}</p>
                <button
                  onClick={(e) => { e.stopPropagation(); onDelete(h.id); }}
                  className="opacity-0 group-hover:opacity-100 text-[#5F6B8C] hover:text-[#C1584B] transition-opacity shrink-0"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="flex items-center gap-2 mt-2">
                <span className="mi-mono text-[10px] text-[#5FA8A0]">{h.report?.sizing?.tam?.label}</span>
                <span className="mi-mono text-[10px] text-[#4E5A7D]">·</span>
                <span className="mi-mono text-[10px] text-[#4E5A7D]">{new Date(h.timestamp).toLocaleDateString()}</span>
                <ChevronRight size={11} className="text-[#4E5A7D] ml-auto" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
