import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

interface FoldableTableProps {
  children: ReactNode;
  /** Optional label for the fold toggle. Defaults to the enclosing card's title. */
  title?: string;
  className?: string;
}

/**
 * Wraps an admin table so long tables start folded behind a click-to-open bar.
 * Short tables stay open by default but can still be folded manually.
 */
export function FoldableTable({ children, title, className }: FoldableTableProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const userToggled = useRef(false);
  const [open, setOpen] = useState(true);
  const [isLong, setIsLong] = useState(false);
  const [rowCount, setRowCount] = useState<number | null>(null);
  const [autoTitle, setAutoTitle] = useState("Table");

  useEffect(() => {
    const card = wrapperRef.current?.closest("div.rounded-xl");
    const heading = card?.querySelector("h2, h3, h4");
    if (heading?.textContent?.trim()) {
      setAutoTitle(heading.textContent.trim());
    }

    const el = contentRef.current;
    if (!el) return;

    const measure = () => {
      const rows = el.querySelectorAll("tbody tr").length;
      const long = el.scrollHeight > 420 || rows > 8;
      setRowCount(rows);
      setIsLong(long);
      if (!userToggled.current) setOpen(!long);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const label = title || autoTitle;

  return (
    <div ref={wrapperRef} className={cn("w-full", className)}>
      <button
        type="button"
        onClick={() => {
          userToggled.current = true;
          setOpen((current) => !current);
        }}
        aria-expanded={open}
        className="mb-2 flex w-full items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
      >
        <span className="flex items-center gap-2 truncate">
          {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
          <span className="truncate">{label}</span>
          {rowCount !== null ? (
            <span className="shrink-0 rounded bg-background px-1.5 py-0.5 text-[10px]">
              {rowCount} {rowCount === 1 ? "row" : "rows"}
            </span>
          ) : null}
          {isLong && !open ? (
            <span className="shrink-0 text-primary">Click to expand</span>
          ) : null}
        </span>
        <span className="shrink-0">{open ? "Fold" : "Expand"}</span>
      </button>
      <div
        ref={contentRef}
        className={cn(
          "transition-[max-height] duration-200 ease-in-out",
          open ? "max-h-[70vh] overflow-auto" : "max-h-0 overflow-hidden",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export default FoldableTable;
