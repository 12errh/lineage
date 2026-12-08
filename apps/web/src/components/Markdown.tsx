import { memo, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { Check, Copy } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../utils/cn";

function Pre({ children }: ComponentPropsWithoutRef<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const text = ref.current?.querySelector("code")?.textContent ?? ref.current?.textContent ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* Clipboard can be unavailable outside a secure context. */
    }
  };

  return (
    <div className="group/code relative my-2.5">
      <pre
        ref={ref}
        className="overflow-x-auto rounded-[10px] border-[0.5px] border-line-strong bg-hover/60 p-3 text-[12px] leading-[19px] [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-[12px]"
      >
        {children}
      </pre>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied code" : "Copy code"}
        className="press absolute top-1.5 right-1.5 flex h-6 items-center gap-1 rounded-[6px] border-[0.5px] border-line-strong bg-surface px-1.5 text-[11px] text-ink-3 opacity-0 transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100 hover:text-ink"
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

const components: Components = {
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => <h1 className="mt-3 mb-1.5 text-[16px] font-semibold first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-3 mb-1.5 text-[15px] font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-2.5 mb-1 text-[14px] font-semibold first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mt-2.5 mb-1 text-[13.5px] font-semibold first:mt-0">{children}</h4>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-ink-4">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-ink-4">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5 [&>p]:my-0">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="text-ink-3 line-through">{children}</del>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-line-strong pl-3 text-ink-2">{children}</blockquote>,
  hr: () => <hr className="my-3 border-line-strong" />,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="rounded-[3px] font-medium text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-hidden"
    >
      {children}
    </a>
  ),
  code: ({ className, children }) => {
    const block = Boolean(className?.startsWith("language-"));
    return (
      <code
        className={cn(
          "font-mono",
          block
            ? "block"
            : "rounded-[4px] border-[0.5px] border-line-strong bg-hover px-1 py-0.5 text-[12px] text-ink",
          className,
        )}
      >
        {children}
      </code>
    );
  },
  pre: Pre,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-[8px] border-[0.5px] border-line-strong">
      <table className="w-full border-collapse text-left text-[12.5px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-hover text-ink-2">{children}</thead>,
  th: ({ children }) => <th className="border-b-[0.5px] border-line-strong px-2.5 py-1.5 font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b-[0.5px] border-line px-2.5 py-1.5 align-top last:border-b-0">{children}</td>,
  tr: ({ children }) => <tr className="last:[&>td]:border-b-0">{children}</tr>,
  img: ({ src, alt }) => (
    <img src={typeof src === "string" ? src : undefined} alt={alt ?? ""} loading="lazy" className="my-2 max-h-64 rounded-[8px] border-[0.5px] border-line-strong object-contain" />
  ),
};

/** Markdown for model prose: GFM, safe HTML, clickable links, copyable code. */
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("text-pretty text-[14px] leading-[22px] text-ink", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
