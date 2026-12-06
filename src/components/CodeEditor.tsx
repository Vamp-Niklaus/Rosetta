import React, { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface CodeEditorProps {
  value: string;
  onChange?: (val: string) => void;
  readOnly?: boolean;
  minHeight?: string;
  className?: string;
  showLineNumbers?: boolean;
  mode?: "prose" | "code";
  placeholder?: string;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Single-pass tokenizer so replacements never mutate HTML attributes
const CODE_TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|return|if|else|for|while|do|break|continue|import|export|class|def|public|private|protected|void|int|double|float|bool|string|char|struct|auto|template|typename|std|vector|map|set|include|using|namespace|true|false|null|nullptr|undefined|async|await|try|catch|new|delete)\b|\b(\d+(?:\.\d+)?)\b/g;

function highlightCode(code: string): string {
  if (!code) return " ";
  let out = "";
  let last = 0;
  for (const m of code.matchAll(CODE_TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out += escapeHtml(code.slice(last, idx));
    const full = escapeHtml(m[0]);
    if (m[1]) out += `<span class="text-muted-foreground italic">${full}</span>`;
    else if (m[2]) out += `<span class="text-success">${full}</span>`;
    else if (m[3]) out += `<span class="text-[var(--accent-ink)] font-semibold">${full}</span>`;
    else if (m[4]) out += `<span class="text-warning">${full}</span>`;
    else out += full;
    last = idx + m[0].length;
  }
  if (last < code.length) out += escapeHtml(code.slice(last));
  return out + (code.endsWith("\n") ? "\n " : "");
}

export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  minHeight = "200px",
  className,
  showLineNumbers = true,
  mode = "code",
  placeholder,
}: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const lineNumbersRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);

  const lines = value.split("\n");
  const [lineHeights, setLineHeights] = useState<number[]>([]);
  const [resizeTick, setResizeTick] = useState(0);

  // Measure each logical line's exact wrapped height so gutter numbers stay aligned
  useLayoutEffect(() => {
    if (!showLineNumbers) return;
    const mirror = mirrorRef.current;
    const ta = textareaRef.current;
    if (!mirror || !ta) return;

    const measure = () => {
      if (ta.clientWidth > 0) {
        mirror.style.width = `${ta.clientWidth}px`;
      }
      const next: number[] = [];
      for (let i = 0; i < mirror.children.length; i++) {
        next.push((mirror.children[i] as HTMLElement).getBoundingClientRect().height);
      }
      setLineHeights(next);
    };

    measure();
  }, [value, showLineNumbers, resizeTick]);

  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(ta);
    return () => ro.disconnect();
  }, []);

  const handleScroll = () => {
    if (!textareaRef.current) return;
    const { scrollTop, scrollLeft } = textareaRef.current;
    if (preRef.current) {
      preRef.current.scrollTop = scrollTop;
      preRef.current.scrollLeft = scrollLeft;
    }
    if (lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || !onChange) return;
    const textarea = textareaRef.current;
    if (!textarea) return;

    const { selectionStart, selectionEnd, value: val } = textarea;

    if (e.key === "Tab") {
      e.preventDefault();
      if (!e.shiftKey) {
        if (selectionStart === selectionEnd) {
          const newText = val.substring(0, selectionStart) + "  " + val.substring(selectionEnd);
          onChange(newText);
          setTimeout(() => {
            textarea.selectionStart = textarea.selectionEnd = selectionStart + 2;
          }, 0);
        } else {
          const lineStart = val.lastIndexOf("\n", selectionStart - 1) + 1;
          const lineEnd = val.indexOf("\n", selectionEnd);
          const actualEnd = lineEnd === -1 ? val.length : lineEnd;
          const selectedText = val.substring(lineStart, actualEnd);
          const indented = selectedText.split("\n").map((l) => "  " + l).join("\n");
          const newText = val.substring(0, lineStart) + indented + val.substring(actualEnd);
          onChange(newText);
          setTimeout(() => {
            textarea.selectionStart = selectionStart + 2;
            textarea.selectionEnd = selectionEnd + (indented.length - selectedText.length);
          }, 0);
        }
      } else {
        const lineStart = val.lastIndexOf("\n", selectionStart - 1) + 1;
        const lineEnd = val.indexOf("\n", selectionEnd);
        const actualEnd = lineEnd === -1 ? val.length : lineEnd;
        const selectedText = val.substring(lineStart, actualEnd);
        const outdented = selectedText.split("\n").map((l) => l.replace(/^ {1,2}/, "")).join("\n");
        const newText = val.substring(0, lineStart) + outdented + val.substring(actualEnd);
        onChange(newText);
        setTimeout(() => {
          textarea.selectionStart = Math.max(lineStart, selectionStart - 2);
          textarea.selectionEnd = Math.max(lineStart, selectionEnd - (selectedText.length - outdented.length));
        }, 0);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const currentLineStart = val.lastIndexOf("\n", selectionStart - 1) + 1;
      const currentLine = val.substring(currentLineStart, selectionStart);
      const match = currentLine.match(/^(\s+)/);
      const indent = match ? match[1] : "";

      const newText = val.substring(0, selectionStart) + "\n" + indent + val.substring(selectionEnd);
      onChange(newText);
      setTimeout(() => {
        textarea.selectionStart = textarea.selectionEnd = selectionStart + 1 + indent.length;
      }, 0);
    }
  };

  return (
    <div
      className={cn(
        "relative flex rounded-lg border border-border bg-card font-mono text-sm shadow-inner overflow-hidden",
        className,
      )}
      style={{ minHeight }}
    >
      {/* Line Numbers Gutter synced 1:1 with wrapped logical line heights */}
      {showLineNumbers && (
        <div
          ref={lineNumbersRef}
          aria-hidden="true"
          className="select-none py-3 pl-3 pr-2.5 text-right font-mono text-xs text-muted-foreground border-r border-border bg-muted overflow-hidden shrink-0"
          style={{ minWidth: "3.2rem" }}
        >
          {lines.map((_, i) => (
            <div
              key={i}
              className="leading-6"
              style={lineHeights[i] ? { height: `${lineHeights[i]}px` } : undefined}
            >
              {i + 1}
            </div>
          ))}
        </div>
      )}

      {/* Editor Content Box */}
      <div className="relative flex-1 overflow-hidden">
        {/* Invisible wrap-measurement mirror for accurate line heights */}
        {showLineNumbers && (
          <div
            ref={mirrorRef}
            aria-hidden="true"
            className="pointer-events-none invisible absolute left-0 top-0 -z-10 px-3 font-mono text-sm leading-6 whitespace-pre-wrap break-words"
          >
            {lines.map((line, i) => (
              <div key={i} className="min-h-6">
                {line || "\u00a0"}
              </div>
            ))}
          </div>
        )}

        {/* Syntax Highlight Backdrop (code mode only) */}
        {mode === "code" && (
          <pre
            ref={preRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-0 overflow-auto p-3 font-mono text-sm leading-6 whitespace-pre-wrap break-words text-foreground"
            dangerouslySetInnerHTML={{ __html: highlightCode(value) }}
          />
        )}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          readOnly={readOnly}
          placeholder={placeholder}
          spellCheck={mode === "prose"}
          className={cn(
            "absolute inset-0 h-full w-full resize-none border-0 bg-transparent p-3 font-mono text-sm leading-6 caret-[var(--ink)] outline-none",
            mode === "code"
              ? "code-editor-transparent text-transparent"
              : "text-[var(--ink)] placeholder:text-[var(--muted-ink)]",
          )}
          style={{ minHeight }}
        />
      </div>
    </div>
  );
}
