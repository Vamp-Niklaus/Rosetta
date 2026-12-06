import React, { useRef, useEffect } from "react";
import { cn } from "@/lib/utils";

interface CodeEditorProps {
  value: string;
  onChange?: (val: string) => void;
  readOnly?: boolean;
  minHeight?: string;
  className?: string;
  showLineNumbers?: boolean;
}

export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  minHeight = "200px",
  className,
  showLineNumbers = true,
}: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const lineNumbersRef = useRef<HTMLDivElement>(null);

  const lines = value.split("\n");
  const lineCount = lines.length;

  const handleScroll = () => {
    if (textareaRef.current) {
      const { scrollTop, scrollLeft } = textareaRef.current;
      if (preRef.current) {
        preRef.current.scrollTop = scrollTop;
        preRef.current.scrollLeft = scrollLeft;
      }
      if (lineNumbersRef.current) {
        lineNumbersRef.current.scrollTop = scrollTop;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || !onChange) return;
    const textarea = textareaRef.current;
    if (!textarea) return;

    const { selectionStart, selectionEnd, value: val } = textarea;

    // Tab / Shift+Tab handling
    if (e.key === "Tab") {
      e.preventDefault();
      if (!e.shiftKey) {
        // Indent
        if (selectionStart === selectionEnd) {
          const newText = val.substring(0, selectionStart) + "  " + val.substring(selectionEnd);
          onChange(newText);
          setTimeout(() => {
            textarea.selectionStart = textarea.selectionEnd = selectionStart + 2;
          }, 0);
        } else {
          // Multi-line indent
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
        // Outdent (Shift+Tab)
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
      // Auto-indent matching leading whitespace of current line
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

  const highlightCode = (code: string) => {
    if (!code) return " ";
    let html = code
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // Syntax highlighting replacements
    // Comments
    html = html.replace(/(\/\/[^\n]*|#[^\n]*)/g, '<span class="text-muted-foreground italic">$1</span>');
    // Strings
    html = html.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/g, '<span class="text-success">$1</span>');
    // Keywords
    html = html.replace(/\b(const|let|var|function|return|if|else|for|while|do|break|continue|import|export|class|def|public|private|protected|void|int|double|float|bool|string|char|struct|auto|template|typename|std|vector|map|set|include|using|namespace|true|false|null|nullptr|undefined|async|await|try|catch|new|delete)\b/g, '<span class="text-[var(--accent-ink)] font-semibold">$1</span>');
    // Numbers
    html = html.replace(/\b(\d+(\.\d+)?)\b/g, '<span class="text-warning">$1</span>');
    // Markdown Headings
    html = html.replace(/(^|\n)(#{1,6}\s+[^\n]+)/g, '$1<span class="text-accent-foreground font-bold">$2</span>');

    return html + (code.endsWith("\n") ? "\n " : "");
  };

  return (
    <div
      className={cn(
        "relative flex rounded-lg border border-border bg-card font-mono text-sm shadow-inner overflow-hidden",
        className
      )}
      style={{ minHeight }}
    >
      {/* Line Numbers Gutter */}
      {showLineNumbers && (
        <div
          ref={lineNumbersRef}
          className="select-none py-3 pl-3 pr-2.5 text-right font-mono text-xs text-muted-foreground border-r border-border bg-muted overflow-hidden"
          style={{ minWidth: "3.2rem" }}
        >
          {Array.from({ length: Math.max(lineCount, 1) }).map((_, i) => (
            <div key={i} className="leading-6">
              {i + 1}
            </div>
          ))}
        </div>
      )}

      {/* Editor Content Box */}
      <div className="relative flex-1 overflow-hidden">
        {/* Highlight Backdrop Overlay */}
        <pre
          ref={preRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m-0 overflow-auto p-3 font-mono text-sm leading-6 whitespace-pre-wrap break-words text-foreground"
          dangerouslySetInnerHTML={{ __html: highlightCode(value) }}
        />

        {/* Real Transparent Textarea */}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          readOnly={readOnly}
          spellCheck={false}
          className="absolute inset-0 h-full w-full resize-none border-0 bg-transparent p-3 font-mono text-sm leading-6 text-transparent caret-[var(--ink)] outline-none selection:bg-[var(--green-2)]/45"
          style={{ minHeight }}
        />
      </div>
    </div>
  );
}
