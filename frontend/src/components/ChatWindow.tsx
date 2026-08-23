import React, { useState, useEffect, useRef } from "react";
import { Send, Bot, User } from "lucide-react";

interface Message {
  role: "user" | "assistant";
  content: string;
}

interface ChatWindowProps {
  projectId: string | null;
}

/* ── Inline markdown parser ──────────────────────────────── */
const parseInline = (text: string): React.ReactNode[] => {
  const codeParts = text.split(/(`[^`]+`)/g);
  return codeParts.flatMap((part, i) => {
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={i}
          style={{
            background: "rgba(77,124,115,0.15)",
            border: "1px solid rgba(77,124,115,0.2)",
            borderRadius: 4,
            padding: "1px 6px",
            fontSize: "0.85em",
            fontFamily: "JetBrains Mono, monospace",
            color: "var(--accent-hover)",
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const boldParts = part.split(/(\*\*[^*]+\*\*)/g);
    return boldParts.map((b, bi) =>
      b.startsWith("**") && b.endsWith("**") ? (
        <strong
          key={`${i}-${bi}`}
          style={{ fontWeight: 600, color: "var(--sage)" }}
        >
          {b.slice(2, -2)}
        </strong>
      ) : (
        b
      ),
    );
  });
};

const parseMarkdown = (text: string): React.ReactNode =>
  text.split("\n").map((line, idx) => {
    // 1. Headings
    const hm = line.match(/^(#{1,6})\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      const sz = lvl === 1 ? 15 : lvl === 2 ? 14 : 13;
      return (
        <p
          key={idx}
          style={{
            margin: "18px 0 8px",
            fontFamily: "Manrope, Inter, sans-serif",
            fontWeight: 700,
            fontSize: sz,
            color: "var(--txt-primary)",
            letterSpacing: "-0.01em",
          }}
        >
          {parseInline(hm[2])}
        </p>
      );
    }

    // 2. Blockquotes / Callouts
    const bq = line.match(/^>\s+(.*)$/);
    if (bq) {
      return (
        <div
          key={idx}
          style={{
            borderLeft: "3px solid var(--accent)",
            paddingLeft: 14,
            margin: "12px 0",
            color: "var(--txt-second)",
            fontStyle: "italic",
            fontSize: 12,
            lineHeight: 1.8,
          }}
        >
          {parseInline(bq[1])}
        </div>
      );
    }

    // 3. Bullet lists
    const lm = line.match(/^[-*]\s+(.*)$/);
    if (lm)
      return (
        <div
          key={idx}
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
            margin: "6px 0",
            paddingLeft: 4,
          }}
        >
          <span
            style={{
              color: "var(--accent)",
              fontSize: 10,
              marginTop: 4,
              flexShrink: 0,
            }}
          >
            ▸
          </span>
          <span
            style={{
              fontSize: 12,
              color: "var(--txt-second)",
              lineHeight: 1.8,
            }}
          >
            {parseInline(lm[1])}
          </span>
        </div>
      );

    // 4. Whitespace spacer
    if (line.trim() === "") return <div key={idx} style={{ height: 8 }} />;

    // 5. Normal paragraphs
    return (
      <p
        key={idx}
        style={{
          margin: "0 0 10px",
          fontSize: 12.2,
          color: "var(--txt-second)",
          lineHeight: 1.8,
          letterSpacing: "0.01em",
        }}
      >
        {parseInline(line)}
      </p>
    );
  });

/* ── Code block ─────────────────────────────────────────── */
const CodeBlock: React.FC<{ language: string; code: string }> = ({
  language,
  code,
}) => {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div
      style={{
        margin: "12px 0",
        borderRadius: 12,
        overflow: "hidden",
        border: "1px solid rgba(255,255,255,0.07)",
        boxShadow: "0 2px 12px rgba(0,0,0,0.3)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "7px 14px",
          background: "#1C2420",
          borderBottom: "1px solid rgba(255,255,255,0.06)",
        }}
      >
        <span
          style={{
            fontSize: 9,
            color: "var(--txt-muted)",
            fontFamily: "JetBrains Mono, monospace",
            textTransform: "uppercase",
            letterSpacing: "0.1em",
          }}
        >
          {language}
        </span>
        <button
          onClick={copy}
          style={{
            fontSize: 9,
            color: copied ? "var(--success)" : "var(--txt-disabled)",
            background: "rgba(255,255,255,0.05)",
            border: "1px solid rgba(255,255,255,0.06)",
            borderRadius: 5,
            padding: "2px 8px",
            cursor: "pointer",
            fontFamily: "JetBrains Mono, monospace",
            transition: "color 220ms ease",
          }}
        >
          {copied ? "✓ copied" : "copy"}
        </button>
      </div>
      <pre
        style={{
          margin: 0,
          padding: "14px 16px",
          background: "#161D1A",
          fontSize: 11,
          lineHeight: 1.7,
          color: "#CAD2CE",
          fontFamily: "JetBrains Mono, monospace",
          overflowX: "auto",
        }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
};

/* ── Full content renderer ──────────────────────────────── */
const renderContent = (content: string) => {
  if (!content) return null;
  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts.map((part, i) => {
    if (part.startsWith("```") && part.endsWith("```")) {
      const lines = part.slice(3, -3).trim().split("\n");
      const firstLine = lines[0].trim();
      let lang = "code",
        codeLines = lines;
      if (firstLine && !firstLine.includes(" ") && firstLine.length < 20) {
        lang = firstLine;
        codeLines = lines.slice(1);
      }
      return <CodeBlock key={i} language={lang} code={codeLines.join("\n")} />;
    }
    return <div key={i}>{parseMarkdown(part)}</div>;
  });
};

/* ── Suggestion section parser ───────────────────────────── */
const splitSuggestions = (
  content: string,
): { main: string; questions: string[] } => {
  let main = content.replace("[EXPLAIN_DONE]", "");
  const questions: string[] = [];

  // 1. Try to extract JSON-like structures that contain "question": "..."
  const jsonRegex = /\{[\s\S]*?"question"\s*:\s*"((?:[^"\\]|\\.)*)"[\s\S]*?\}/g;
  let match;
  const matchesToStrip: string[] = [];

  while ((match = jsonRegex.exec(content)) !== null) {
    const fullMatch = match[0];
    const qText = match[1]
      .replace(/\\"/g, '"') // unescape double quotes
      .replace(/\\n/g, " ") // clean up newlines
      .trim();
    if (qText) {
      questions.push(qText);
      matchesToStrip.push(fullMatch);
    }
  }

  if (questions.length > 0) {
    let cleaned = content;
    for (const block of matchesToStrip) {
      cleaned = cleaned.replace(block, "");
    }
    cleaned = cleaned.replace(/[\s,\[\]\{\}]*$/, "").trim();
    main = cleaned;
  }

  // 2. Fallback to standard "consider asking:" text matching
  const marker = "consider asking:";
  const markerIdx = main.toLowerCase().indexOf(marker);
  if (markerIdx !== -1) {
    const headerStart = main.slice(0, markerIdx).lastIndexOf("\nTo ");
    const splitAt = headerStart > 0 ? headerStart : markerIdx - 30;
    if (splitAt > 0) {
      const textMain = main.slice(0, splitAt).trim();
      const followUp = main.slice(splitAt);
      const textQuestions = followUp
        .split("\n")
        .map((l) => l.trim().match(/^\d+\.\s+(.+)$/)?.[1])
        .filter(Boolean) as string[];

      if (textQuestions.length > 0) {
        return { main: textMain, questions: [...questions, ...textQuestions] };
      }
    }
  }

  // 3. Fallback to parsing trailing numbered question blocks (e.g. "1. Why... \n 2. How...") at the end of the text
  const lines = main.split("\n");
  const parsedQuestions: string[] = [];
  let startIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const match = l.match(/^\d+\.\s+(.+)$/);
    if (match) {
      if (startIndex === -1) {
        if (l.startsWith("1.")) {
          startIndex = i;
          parsedQuestions.push(match[1].trim());
        }
      } else {
        parsedQuestions.push(match[1].trim());
      }
    } else {
      if (startIndex !== -1 && l !== "") {
        startIndex = -1;
        parsedQuestions.length = 0;
      }
    }
  }

  if (startIndex !== -1 && parsedQuestions.length > 0) {
    return {
      main: lines.slice(0, startIndex).join("\n").trim(),
      questions: [...questions, ...parsedQuestions],
    };
  }

  return { main, questions };
};

/* ── Typing indicator ───────────────────────────────────── */
const TypingIndicator = () => (
  <div className="flex items-center gap-1.5" style={{ padding: "4px 0" }}>
    {[0, 1, 2].map((i) => (
      <div key={i} className="typing-dot" />
    ))}
  </div>
);

/* ════════════════════════════════════════════════════════════ */
export const ChatWindow: React.FC<ChatWindowProps> = ({ projectId }) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const typewriterTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );

  const stopTypewriter = () => {
    if (typewriterTimerRef.current) {
      clearInterval(typewriterTimerRef.current);
      typewriterTimerRef.current = null;
    }
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:8000/api/ws");
    wsRef.current = ws;
    ws.onmessage = () => {};
    return () => {
      ws.close();
      stopTypewriter();
    };
  }, []);

  const handleStop = () => {
    stopTypewriter();
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsLoading(false);
    setMessages((prev) => {
      const u = [...prev];
      if (u.length > 0 && u[u.length - 1].role === "assistant") {
        const lastMsg = u[u.length - 1];
        if (!lastMsg.content.trim()) {
          return u.slice(0, -1);
        } else {
          u[u.length - 1] = {
            role: "assistant",
            content:
              lastMsg.content.replace(/\[EXPLAIN_DONE\]/g, "") +
              "\n\n⚠️ *[Generation interrupted by user]*",
          };
          return u;
        }
      }
      return u;
    });
  };

  /* ── Core streaming fetch with smooth Typewriter Pacing Queue ── */
  const streamQuery = async (query: string, history: Message[]) => {
    setIsLoading(true);
    stopTypewriter();
    setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    let targetText = "";
    let currentLength = 0;

    // Smooth typewriter pacing interval (types 3 chars per 15ms ~ 200 chars/sec)
    typewriterTimerRef.current = setInterval(() => {
      const cleanTarget = targetText.replace(/\[EXPLAIN_DONE\]/g, "");
      if (currentLength < cleanTarget.length) {
        const step = Math.min(3, cleanTarget.length - currentLength);
        currentLength += step;
        const visibleSlice = cleanTarget.slice(0, currentLength);
        setMessages((prev) => {
          const u = [...prev];
          if (u.length > 0 && u[u.length - 1].role === "assistant") {
            u[u.length - 1] = { role: "assistant", content: visibleSlice };
          }
          return u;
        });
      }
    }, 15);

    try {
      const res = await fetch("http://localhost:8000/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: projectId,
          query,
          history: history.map((m) => ({ role: m.role, content: m.content })),
        }),
        signal: controller.signal,
      });
      if (res.ok && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          targetText += decoder.decode(value, { stream: true });
        }

        // Wait smoothly until typewriter finishes typing targetText
        await new Promise<void>((resolve) => {
          const checkDone = setInterval(() => {
            const cleanTarget = targetText.replace(/\[EXPLAIN_DONE\]/g, "");
            if (
              currentLength >= cleanTarget.length ||
              !abortControllerRef.current
            ) {
              clearInterval(checkDone);
              resolve();
            }
          }, 30);
        });
      } else {
        stopTypewriter();
        setMessages((prev) => [
          ...prev.slice(0, -1),
          {
            role: "assistant",
            content:
              "Sorry — I encountered an issue querying the model. Please check your Ollama connection.",
          },
        ]);
      }
    } catch (err: any) {
      stopTypewriter();
      if (err.name === "AbortError") {
        return;
      }
      setMessages((prev) => [
        ...prev.slice(0, -1),
        {
          role: "assistant",
          content:
            "Failed to connect to the backend server. Is Uvicorn running on port 8000?",
        },
      ]);
    } finally {
      stopTypewriter();
      const finalClean = targetText.replace(/\[EXPLAIN_DONE\]/g, "");
      if (finalClean.trim()) {
        setMessages((prev) => {
          const u = [...prev];
          if (u.length > 0 && u[u.length - 1].role === "assistant") {
            u[u.length - 1] = { role: "assistant", content: finalClean };
          }
          return u;
        });
      }
      setIsLoading(false);
      abortControllerRef.current = null;
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q || !projectId || isLoading) return;
    const history = [...messages];
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setInput("");
    await streamQuery(q, history);
  };

  const handleSuggestionClick = async (q: string) => {
    if (!projectId || isLoading) return;
    const history = [...messages];
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    await streamQuery(q, history);
  };

  return (
    <div
      className="flex flex-col h-full overflow-hidden asta-grid-bg"
      style={{ background: "var(--bg-app)" }}
    >
      {/* Message Viewport */}
      <div
        className="flex-1 overflow-y-auto chat-bg"
        style={{
          padding: "24px 20px",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        {messages.length === 0 && (
          <div className="flex flex-col gap-6 w-full  mx-auto py-0 animate-fade-in">
            {/* Top Welcome Card */}
            <div
              className="rounded-3xl p-5 relative overflow-hidden flex items-center justify-between shadow-xl"
              style={{
                background: "#0e1915",
                border: "1px solid rgba(45, 106, 90, 0.35)",
              }}
            >
              <div className="flex items-center gap-4 relative z-10 min-w-0">
                {/* Pulsing Avatar Node */}
                <div className="relative flex-shrink-0">
                  <div className="w-11 h-11 rounded-full bg-[#142620] border border-[#2d6a5a] flex items-center justify-center shadow-[0_0_15px_rgba(45,106,90,0.4)]">
                    <span className="font-mono font-black text-xs text-[#88c49e] select-none">
                      &gt;_&lt;
                    </span>
                  </div>
                  <span className="absolute -top-1 -right-1 flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--success)] opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-[var(--success)]"></span>
                  </span>
                </div>

                <div className="flex flex-col min-w-0">
                  <h3 className="font-heading font-bold text-sm text-[var(--txt-primary)] tracking-tight">
                    Hello! I'm ASTA, your engineering mentor.
                  </h3>
                  <p className="font-sans text-xs text-[var(--txt-muted)] mt-1 leading-relaxed">
                    Register a codebase workspace to begin exploring
                    architecture, trade-offs, and implementation details of your
                    project.
                  </p>
                </div>
              </div>

              {/* Constellation background grid */}
              <div className="absolute right-0 top-0 bottom-0 w-1/3 opacity-15 pointer-events-none asta-grid-bg" />
            </div>

            {/* Center Hero Emblem */}
            <div className="relative flex flex-col items-center justify-center my-auto py-14 text-center select-none animate-fade-in">
              {/* Dim Green Ambient Radial Light Glow */}
              <div
                className="absolute pointer-events-none rounded-full blur-3xl opacity-70"
                style={{
                  width: 680,
                  height: 680,
                  background:
                    "radial-gradient(circle, rgba(136,196,158,0.22) 0%, rgba(45,106,90,0.18) 45%, transparent 75%)",
                }}
              />

              {/* Glowing Glassmorphic 3D Cube Emblem - Floating with gradient dissolve mask at base */}
              <div
                className="w-80 h-80 flex items-center justify-center -mb-24 select-none relative z-0 pointer-events-none transition-all duration-700"
                style={{
                  WebkitMaskImage:
                    "linear-gradient(to bottom, rgba(0,0,0,1) 50%, rgba(0,0,0,0) 90%)",
                  maskImage:
                    "linear-gradient(to bottom, rgba(0,0,0,1) 50%, rgba(0,0,0,0) 90%)",
                }}
              >
                <svg
                  width="280"
                  height="280"
                  viewBox="0 0 24 24"
                  fill="none"
                  className="filter drop-shadow-[0_0_20px_rgba(136,196,158,0.25)]"
                >
                  <defs>
                    {/* Linear Gradients for 3D Facets & Edges */}
                    <linearGradient
                      id="hexOutlineGrad"
                      x1="0"
                      y1="0"
                      x2="24"
                      y2="24"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0%" stopColor="#88c49e" stopOpacity="0.6" />
                      <stop
                        offset="50%"
                        stopColor="#2d6a5a"
                        stopOpacity="0.35"
                      />
                      <stop
                        offset="100%"
                        stopColor="#142620"
                        stopOpacity="0.15"
                      />
                    </linearGradient>

                    <linearGradient
                      id="cubeTopGrad"
                      x1="12"
                      y1="6.5"
                      x2="12"
                      y2="11.7"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop
                        offset="0%"
                        stopColor="#88c49e"
                        stopOpacity="0.22"
                      />
                      <stop
                        offset="100%"
                        stopColor="#4d7c73"
                        stopOpacity="0.08"
                      />
                    </linearGradient>

                    <linearGradient
                      id="cubeLeftGrad"
                      x1="7.5"
                      y1="9.1"
                      x2="12"
                      y2="16.9"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop
                        offset="0%"
                        stopColor="#4d7c73"
                        stopOpacity="0.18"
                      />
                      <stop
                        offset="100%"
                        stopColor="#0e1915"
                        stopOpacity="0.35"
                      />
                    </linearGradient>

                    <linearGradient
                      id="cubeRightGrad"
                      x1="16.5"
                      y1="9.1"
                      x2="12"
                      y2="16.9"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop
                        offset="0%"
                        stopColor="#a3d9b8"
                        stopOpacity="0.15"
                      />
                      <stop
                        offset="100%"
                        stopColor="#2d6a5a"
                        stopOpacity="0.25"
                      />
                    </linearGradient>

                    <linearGradient
                      id="strokeNeonGrad"
                      x1="4"
                      y1="2"
                      x2="20"
                      y2="22"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0%" stopColor="#a3d9b8" stopOpacity="0.8" />
                      <stop
                        offset="50%"
                        stopColor="#609c85"
                        stopOpacity="0.65"
                      />
                      <stop
                        offset="100%"
                        stopColor="#2d6a5a"
                        stopOpacity="0.4"
                      />
                    </linearGradient>
                  </defs>

                  {/* Outer Hexagon Background Outline */}
                  <path
                    d="M12 2.5L20 7.1V16.9L12 21.5L4 16.9V7.1L12 2.5Z"
                    stroke="url(#hexOutlineGrad)"
                    strokeWidth="0.6"
                  />

                  {/* Top Facet (Glass Filled) */}
                  <path
                    d="M12 6.5L16.5 9.1L12 11.7L7.5 9.1L12 6.5Z"
                    fill="url(#cubeTopGrad)"
                    stroke="url(#strokeNeonGrad)"
                    strokeWidth="0.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Left Facet (Glass Filled) */}
                  <path
                    d="M7.5 9.1V14.3L12 16.9V11.7L7.5 9.1Z"
                    fill="url(#cubeLeftGrad)"
                    stroke="url(#strokeNeonGrad)"
                    strokeWidth="0.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Right Facet (Glass Filled) */}
                  <path
                    d="M16.5 9.1V14.3L12 16.9V11.7L16.5 9.1Z"
                    fill="url(#cubeRightGrad)"
                    stroke="url(#strokeNeonGrad)"
                    strokeWidth="0.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>

              {/* Clean Tagline Typography */}
              <h1 className="font-heading font-medium text-2xl tracking-tight mb-8 select-none relative z-10">
                <span className="text-[#607369] font-normal">
                  Your codebase.{" "}
                </span>
                <span className="text-[#d8e0dc] font-normal">My context. </span>
                <span className="bg-gradient-to-r from-[#88c49e] via-[#a3d9b8] to-[#7fae8c] bg-clip-text text-transparent font-semibold">
                  Better decisions.
                </span>
              </h1>

              {/* Quick Action Capabilities Pills */}
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  onClick={() =>
                    handleSuggestionClick(
                      "Explain the high-level architecture of this codebase",
                    )
                  }
                  className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-[#0e1915] border border-[rgba(45,106,90,0.25)] text-xs text-[var(--txt-second)] hover:text-white hover:border-[#2d6a5a] hover:bg-[#142620] transition-all cursor-pointer shadow-md"
                >
                  <span className="text-[#88c49e] font-mono">&lt;/&gt;</span>
                  <span>Deep code understanding</span>
                </button>

                <button
                  onClick={() =>
                    handleSuggestionClick(
                      "What are the main controller sequence flows?",
                    )
                  }
                  className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-[#0e1915] border border-[rgba(45,106,90,0.25)] text-xs text-[var(--txt-second)] hover:text-white hover:border-[#2d6a5a] hover:bg-[#142620] transition-all cursor-pointer shadow-md"
                >
                  <span className="text-[#88c49e]">📑</span>
                  <span>Architecture insights</span>
                </button>

                <button
                  onClick={() =>
                    handleSuggestionClick(
                      "What architectural trade-offs exist in this project?",
                    )
                  }
                  className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-[#0e1915] border border-[rgba(45,106,90,0.25)] text-xs text-[var(--txt-second)] hover:text-white hover:border-[#2d6a5a] hover:bg-[#142620] transition-all cursor-pointer shadow-md"
                >
                  <span className="text-[#88c49e]">⚖️</span>
                  <span>Trade-off guidance</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {messages.map((msg, idx) => {
          const { main, questions } =
            msg.role === "assistant"
              ? splitSuggestions(msg.content)
              : { main: msg.content, questions: [] };

          const isUser = msg.role === "user";

          // Skip rendering if assistant message is empty to avoid rendering an empty bubble
          if (!isUser && !main.trim()) return null;

          const isLast = idx === messages.length - 1;
          const hasFinishedExplanation = msg.content.includes("[EXPLAIN_DONE]");
          const isStreamingThis =
            !isUser && isLast && isLoading && hasFinishedExplanation;

          return (
            <div
              key={idx}
              className="animate-fade-in"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
                flexDirection: isUser ? "row-reverse" : "row",
                maxWidth: "88%",
                alignSelf: isUser ? "flex-end" : "flex-start",
              }}
            >
              {/* Avatar */}
              <div
                className="flex-shrink-0 rounded-full flex items-center justify-center"
                style={{
                  width: 30,
                  height: 30,
                  background: isUser
                    ? "rgba(77,124,115,0.12)"
                    : "rgba(152,182,167,0.10)",
                  border: isUser
                    ? "1px solid rgba(77,124,115,0.25)"
                    : "1px solid rgba(152,182,167,0.18)",
                }}
              >
                {isUser ? (
                  <User size={14} style={{ color: "var(--accent-hover)" }} />
                ) : (
                  <Bot size={14} style={{ color: "var(--sage)" }} />
                )}
              </div>

              {/* Bubble */}
              <div
                style={{
                  borderRadius: isUser ? "16px 16px 4px 16px" : undefined,
                  padding: isUser ? "12px 16px" : "4px 0",
                  background: isUser ? "rgba(77,124,115,0.11)" : "transparent",
                  border: isUser ? "1px solid rgba(77,124,115,0.22)" : "none",
                  boxShadow: isUser ? "0 1px 4px rgba(0,0,0,0.1)" : "none",
                  backdropFilter: isUser ? "blur(6px)" : "none",
                  minWidth: 0,
                  flex: 1,
                }}
              >
                {renderContent(main)}

                {/* Active thinking/generating indicator */}
                {isLast && isLoading && !hasFinishedExplanation && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      marginTop: 12,
                      padding: "6px 12px",
                      background: "rgba(255, 255, 255, 0.02)",
                      border: "1px solid rgba(255, 255, 255, 0.04)",
                      borderRadius: 8,
                      width: "fit-content",
                    }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                    <span
                      style={{
                        fontSize: 10.5,
                        color: "var(--txt-muted)",
                        fontFamily: "monospace",
                      }}
                    >
                      ASTA is thinking...
                    </span>
                  </div>
                )}

                {/* Streaming suggested questions indicator */}
                {isStreamingThis && (
                  <div
                    style={{
                      marginTop: 20,
                      padding: 16,
                      background: "rgba(26, 33, 30, 0.45)",
                      border: "1px solid rgba(255, 255, 255, 0.04)",
                      borderRadius: 12,
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                    <span
                      style={{
                        fontSize: 11,
                        color: "var(--txt-second)",
                        fontFamily: "Inter, sans-serif",
                      }}
                    >
                      Formulating suggested follow-ups...
                    </span>
                  </div>
                )}

                {/* Suggested questions */}
                {questions.length > 0 && (
                  <div
                    style={{
                      marginTop: 20,
                      padding: 16,
                      background: "rgba(26, 33, 30, 0.45)",
                      border: "1px solid rgba(255, 255, 255, 0.04)",
                      borderRadius: 12,
                    }}
                  >
                    <div
                      style={{
                        fontSize: 9,
                        color: "var(--sage)",
                        fontFamily: "JetBrains Mono, monospace",
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                        marginBottom: 10,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                      Suggested follow-ups
                    </div>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      {questions.map((q, qi) => (
                        <button
                          key={qi}
                          onClick={() => handleSuggestionClick(q)}
                          className="text-left font-sans leading-relaxed cursor-pointer"
                          style={{
                            fontSize: 11.5,
                            color: "var(--txt-second)",
                            background: "rgba(255, 255, 255, 0.02)",
                            border: "1px solid rgba(255, 255, 255, 0.04)",
                            borderRadius: 8,
                            padding: "10px 14px",
                            transition: "all 200ms ease",
                          }}
                          onMouseEnter={(e) => {
                            (
                              e.currentTarget as HTMLButtonElement
                            ).style.borderColor = "rgba(77, 124, 115, 0.35)";
                            (e.currentTarget as HTMLButtonElement).style.color =
                              "var(--txt-primary)";
                            (
                              e.currentTarget as HTMLButtonElement
                            ).style.background = "rgba(77, 124, 115, 0.08)";
                            (
                              e.currentTarget as HTMLButtonElement
                            ).style.transform = "translateY(-1px)";
                          }}
                          onMouseLeave={(e) => {
                            (
                              e.currentTarget as HTMLButtonElement
                            ).style.borderColor = "rgba(255, 255, 255, 0.04)";
                            (e.currentTarget as HTMLButtonElement).style.color =
                              "var(--txt-second)";
                            (
                              e.currentTarget as HTMLButtonElement
                            ).style.background = "rgba(255, 255, 255, 0.02)";
                            (
                              e.currentTarget as HTMLButtonElement
                            ).style.transform = "none";
                          }}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Typing indicator */}
        {isLoading &&
          (messages.length === 0 ||
            messages[messages.length - 1].role !== "assistant" ||
            !messages[messages.length - 1].content) && (
            <div
              className="animate-fade-in"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
                maxWidth: "88%",
              }}
            >
              <div
                className="flex-shrink-0 rounded-full flex items-center justify-center"
                style={{
                  width: 30,
                  height: 30,
                  background: "rgba(152,182,167,0.10)",
                  border: "1px solid rgba(152,182,167,0.18)",
                }}
              >
                <Bot size={14} style={{ color: "var(--sage)" }} />
              </div>
              <div
                style={{
                  borderRadius: "4px 18px 18px 18px",
                  padding: "14px 18px",
                  background: "var(--bg-card)",
                  border: "1px solid rgba(255,255,255,0.05)",
                }}
              >
                <TypingIndicator />
              </div>
            </div>
          )}

        <div ref={bottomRef} />
      </div>

      {/* Floating Input Bar */}
      <div className="w-full px-6 flex-shrink-0 bg-transparent flex flex-col pt-2 select-none">
        <form onSubmit={handleSend} className="asta-chat-input-container">
          <input
            type="text"
            placeholder={
              projectId
                ? "Ask about architecture, modules, design decisions..."
                : "Register a workspace to begin..."
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!projectId || isLoading}
            style={{
              background: "transparent",
              border: "none",
              outline: "none",
              width: "100%",
              color: "var(--txt-primary)",
              fontSize: 12.5,
              fontFamily: "Inter, sans-serif",
              paddingRight: 10,
            }}
          />
          <button
            type={isLoading ? "button" : "submit"}
            onClick={isLoading ? handleStop : undefined}
            disabled={!projectId || (!isLoading && !input.trim())}
            className={`flex items-center justify-center rounded-full flex-shrink-0 ${
              isLoading ? "asta-stop-pulse" : ""
            }`}
            style={{
              width: 32,
              height: 32,
              background: isLoading
                ? "var(--error)"
                : !projectId || !input.trim()
                  ? "transparent"
                  : "var(--accent)",
              color: isLoading
                ? "#FFFFFF"
                : !projectId || !input.trim()
                  ? "var(--txt-disabled)"
                  : "#F4F6F5",
              border: "none",
              cursor:
                !projectId || (!isLoading && !input.trim())
                  ? "not-allowed"
                  : "pointer",
              transition: "all 220ms ease",
            }}
          >
            {isLoading ? (
              <div
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 1.5,
                  background: "#FFFFFF",
                }}
              />
            ) : (
              <Send size={13} />
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
