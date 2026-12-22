import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface FoldableTableProps {
  children: ReactNode;
  /** Retained for existing call sites; tables now stay expanded. */
  title?: string;
  className?: string;
}

export function FoldableTable({ children, className }: FoldableTableProps) {
  return (
    <div
      className={cn(
        "w-full [&_th]:py-1.5 [&_td]:py-1.5 [&_th]:text-xs [&_td]:text-xs",
        className,
      )}
    >
      {children}
    </div>
  );
}

export default FoldableTable;
