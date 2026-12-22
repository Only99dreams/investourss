import { jsPDF } from "jspdf";
import {
  type BookmakerBook,
  bookWordCount,
  coverPalette,
  formatBookDate,
  purposeLabel,
  resolveTheme,
} from "./bookmaker";
import { parseBookMarkup, type Block } from "./bookmakerMarkup";

const PAGE_W = 148;
const PAGE_H = 210;
const MARGIN_TOP = 16;
const MARGIN_SIDE = 14;
const MARGIN_BOTTOM = 16;
const CONTENT_W = PAGE_W - MARGIN_SIDE * 2;
const CONTENT_BOTTOM = PAGE_H - MARGIN_BOTTOM;
const PT_TO_MM = 0.3528;

export interface BookPdfOptions {
  authorName?: string;
  coverUrl?: string;
}

type Doc = jsPDF;

function hexToRgb(hex: string | undefined, fallback: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const value = String(hex ?? "").replace("#", "").trim();
  if (!/^[0-9a-f]{6}$/i.test(value)) return fallback;
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function setFill(doc: Doc, hex: string | undefined, fallback?: [number, number, number]) {
  const [r, g, b] = hexToRgb(hex, fallback);
  doc.setFillColor(r, g, b);
}

function setText(doc: Doc, hex: string | undefined, fallback?: [number, number, number]) {
  const [r, g, b] = hexToRgb(hex, fallback);
  doc.setTextColor(r, g, b);
}

function setStroke(doc: Doc, hex: string | undefined, fallback?: [number, number, number]) {
  const [r, g, b] = hexToRgb(hex, fallback);
  doc.setDrawColor(r, g, b);
}

/**
 * jsPDF core fonts use WinAnsi. Keep text readable by replacing unsupported
 * symbols and typographic punctuation.
 */
function clean(value: unknown): string {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2192|\u21D2/g, "->")
    .replace(/\u2713|\u2714/g, "[x]")
    .replace(/\u00A0/g, " ")
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, "");
}

/** Strip inline markdown so the PDF shows clean prose. */
function plainInline(value: string): string {
  return clean(
    String(value ?? "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,;:!?)]|$)/g, "$1$2")
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,;:!?)]|$)/g, "$1$2"),
  ).trim();
}

function linesOf(doc: Doc, text: string, width: number): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const part of text.split("\n")) {
    const wrapped = doc.splitTextToSize(part || " ", width) as string[];
    if (wrapped.length) out.push(...wrapped);
    else out.push("");
  }
  return out;
}

function fontFor(cssFont: string): "helvetica" | "times" {
  return /georgia|times|serif/i.test(cssFont) && !/sans-serif/i.test(cssFont) ? "times" : "helvetica";
}

async function loadImageDataUrl(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function imageFormatFromSource(src: string): "JPEG" | "PNG" | "WEBP" | null {
  if (/^data:image\/png/i.test(src)) return "PNG";
  if (/^data:image\/webp/i.test(src)) return "WEBP";
  if (/^data:image\/jpe?g/i.test(src)) return "JPEG";
  return null;
}

/** Build a downloadable A5 PDF for a Bookmaker book. */
export async function buildBookPdfBlob(
  book: BookmakerBook,
  options: BookPdfOptions = {},
): Promise<Blob> {
  const doc = new jsPDF({ unit: "mm", format: [PAGE_W, PAGE_H], orientation: "portrait" });
  const theme = resolveTheme(book);
  const palette = theme.palette;
  const cover = coverPalette(book);
  const headingFont = fontFor(theme.headingFont);
  const bodyFont = fontFor(theme.bodyFont);
  const authorName = options.authorName?.trim() || "";
  const title = plainInline(book.title) || "Untitled Book";

  let y = MARGIN_TOP;

  const newPage = () => {
    doc.addPage();
    y = MARGIN_TOP;
  };

  const ensure = (height: number) => {
    if (y + height > CONTENT_BOTTOM) newPage();
  };

  const lineHeightFor = (size: number, factor: number) => size * PT_TO_MM * factor;

  interface TextOptions {
    size?: number;
    font?: "helvetica" | "times" | "courier";
    style?: "" | "normal" | "bold" | "italic" | "bolditalic";
    color?: string;
    colorFallback?: [number, number, number];
    lineFactor?: number;
    indent?: number;
    rightIndent?: number;
    align?: "left" | "center" | "right";
    spaceBefore?: number;
    spaceAfter?: number;
    upper?: boolean;
  }

  const drawText = (text: string, opts: TextOptions = {}) => {
    const size = opts.size ?? 10;
    const font = opts.font ?? bodyFont;
    const style = opts.style ?? "normal";
    const indent = opts.indent ?? 0;
    const width = CONTENT_W - indent - (opts.rightIndent ?? 0);
    const lh = lineHeightFor(size, opts.lineFactor ?? 1.5);
    const content = opts.upper ? plainInline(text).toUpperCase() : plainInline(text);
    doc.setFont(font, style);
    doc.setFontSize(size);
    setText(doc, opts.color ?? palette.text);
    const lines = linesOf(doc, content, width);
    if (opts.spaceBefore) y += opts.spaceBefore;
    for (const line of lines) {
      ensure(lh);
      let x = MARGIN_SIDE + indent;
      if (opts.align === "center") x = MARGIN_SIDE + indent + width / 2;
      else if (opts.align === "right") x = MARGIN_SIDE + indent + width;
      doc.text(line, x, y, { baseline: "top", align: opts.align ?? "left" });
      y += lh;
    }
    if (opts.spaceAfter) y += opts.spaceAfter;
    return lines.length;
  };

  const rule = (color: string | undefined, width = CONTENT_W, thickness = 0.4, indent = 0) => {
    ensure(thickness + 2);
    setFill(doc, color ?? palette.accent, [181, 139, 42]);
    doc.rect(MARGIN_SIDE + indent, y, width, thickness, "F");
    y += thickness;
  };

  // ------- Cover page -------
  let coverImage: string | null = null;
  if (options.coverUrl) coverImage = await loadImageDataUrl(options.coverUrl);

  if (coverImage) {
    const fmt = imageFormatFromSource(coverImage);
    if (fmt) {
      try {
        doc.addImage(coverImage, fmt, 0, 0, PAGE_W, PAGE_H);
        doc.addPage();
        y = MARGIN_TOP;
      } catch {
        coverImage = null;
      }
    } else {
      coverImage = null;
    }
  }

  if (!coverImage) {
    setFill(doc, cover.background, [59, 29, 110]);
    doc.rect(0, 0, PAGE_W, PAGE_H, "F");
    setFill(doc, cover.accent, [181, 139, 42]);
    doc.circle(PAGE_W * 0.84, PAGE_H * 0.1, 30, "F");
    doc.rect(0, PAGE_H - 7, PAGE_W, 7, "F");
    const coverFont = /georgia|times|serif/i.test(theme.headingFont) && !/sans-serif/i.test(theme.headingFont) ? "times" : "helvetica";
    const design = book.cover?.design;
    const headline = clean(design?.headline || book.title || "Your Book Title");
    const subheadline = plainInline(design?.subheadline || book.subtitle || "");
    const tagline = plainInline(design?.tagline || purposeLabel(book));
    const pad = 14;
    const textWidth = PAGE_W - pad * 2;
    doc.setFont(coverFont, "bold");
    doc.setFontSize(headline.length > 54 ? 22 : 28);
    const headLines = linesOf(doc, headline, textWidth);
    let cy = 34;
    setText(doc, cover.text, [255, 255, 255]);
    for (const line of headLines) {
      doc.text(line, pad, cy, { baseline: "top" });
      cy += 10.5;
    }
    if (subheadline) {
      cy += 3;
      doc.setFont(bodyFont, "normal");
      doc.setFontSize(10);
      for (const line of linesOf(doc, subheadline, textWidth - 6)) {
        doc.text(line, pad, cy, { baseline: "top" });
        cy += 5;
      }
    }
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(8);
    doc.text(tagline.toUpperCase(), pad, PAGE_H - 36, { baseline: "top" });
    if (authorName) {
      doc.setFont(coverFont, "bold");
      doc.setFontSize(11);
      doc.text(clean(authorName), pad, PAGE_H - 26, { baseline: "top" });
    }
    doc.addPage();
    y = MARGIN_TOP;
  }

  // ------- Title page -------
  {
    const titleFont = headingFont;
    doc.setFont(titleFont, "bold");
    doc.setFontSize(20);
    const titleLines = linesOf(doc, title, CONTENT_W - 10);
    let ty = 56;
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(7);
    setText(doc, palette.muted);
    doc.text(purposeLabel(book).toUpperCase(), PAGE_W / 2, ty - 12, { align: "center" });
    doc.setFont(titleFont, "bold");
    doc.setFontSize(20);
    setText(doc, palette.primary);
    for (const line of titleLines) {
      doc.text(line, PAGE_W / 2, ty, { align: "center", baseline: "top" });
      ty += 9.5;
    }
    if (book.subtitle) {
      ty += 3;
      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9.5);
      setText(doc, palette.muted);
      for (const line of linesOf(doc, plainInline(book.subtitle), CONTENT_W - 24)) {
        doc.text(line, PAGE_W / 2, ty, { align: "center", baseline: "top" });
        ty += 5;
      }
    }
    ty += 8;
    setFill(doc, palette.accent);
    doc.rect(PAGE_W / 2 - 9, ty, 18, 0.6, "F");
    ty += 8;
    if (authorName) {
      doc.setFont(titleFont, "bold");
      doc.setFontSize(11);
      setText(doc, palette.text);
      doc.text(clean(authorName), PAGE_W / 2, ty, { align: "center", baseline: "top" });
      ty += 7;
    }
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(7.5);
    setText(doc, palette.muted);
    const created = formatBookDate(book.created_at);
    if (created) doc.text(`Created ${created}`, PAGE_W / 2, ty + 2, { align: "center", baseline: "top" });
    doc.addPage();
    y = MARGIN_TOP;
  }

  // ------- Block renderer -------
  const renderBlocks = (blocks: Block[], indent = 0) => {
    const baseWidth = CONTENT_W - indent;

    for (const block of blocks) {
      switch (block.type) {
        case "heading": {
          const size = block.level === 2 ? 13.5 : block.level === 3 ? 11.5 : 10.5;
          drawText(block.text, {
            size,
            font: headingFont,
            style: "bold",
            color: palette.primary,
            lineFactor: 1.3,
            indent,
            spaceBefore: 4,
            spaceAfter: 2,
          });
          break;
        }
        case "paragraph": {
          drawText(block.text, {
            size: 9.5,
            indent,
            lineFactor: 1.55,
            spaceAfter: 2.6,
          });
          break;
        }
        case "list": {
          block.items.forEach((item, index) => {
            const marker = block.ordered ? `${index + 1}.` : "-";
            doc.setFont(bodyFont, "normal");
            doc.setFontSize(9.5);
            setText(doc, palette.text);
            const lh = lineHeightFor(9.5, 1.5);
            ensure(lh);
            doc.text(marker, MARGIN_SIDE + indent + 1, y, { baseline: "top" });
            drawText(item, { size: 9.5, indent: indent + 6, lineFactor: 1.5, spaceAfter: 1 });
          });
          y += 1.5;
          break;
        }
        case "quote": {
          const before = y;
          setFill(doc, palette.accent);
          const startPage = doc.getCurrentPageInfo().pageNumber;
          drawText(block.text, {
            size: 9.5,
            font: headingFont,
            style: "italic",
            color: palette.muted,
            indent: indent + 5,
            lineFactor: 1.5,
            spaceAfter: 2.5,
          });
          if (doc.getCurrentPageInfo().pageNumber === startPage) {
            doc.rect(MARGIN_SIDE + indent, before, 0.7, Math.max(1, y - before - 2.5), "F");
          }
          break;
        }
        case "divider": {
          y += 2;
          ensure(3);
          setStroke(doc, palette.muted, [160, 160, 160]);
          doc.setLineWidth(0.2);
          doc.line(MARGIN_SIDE + indent, y, MARGIN_SIDE + indent + baseWidth, y);
          y += 5;
          break;
        }
        case "code": {
          doc.setFont("courier", "normal");
          doc.setFontSize(8);
          const lh = lineHeightFor(8, 1.4);
          const lines = linesOf(doc, clean(block.text), baseWidth - 6);
          const boxH = Math.max(lh + 5, lines.length * lh + 5);
          ensure(boxH);
          setFill(doc, palette.surface);
          doc.rect(MARGIN_SIDE + indent, y, baseWidth, boxH, "F");
          y += 2.5;
          setText(doc, palette.text);
          for (const line of lines) {
            ensure(lh);
            doc.text(line, MARGIN_SIDE + indent + 3, y, { baseline: "top" });
            y += lh;
          }
          y += 5;
          break;
        }
        case "table": {
          const header = block.headers ?? [];
          const rows = block.rows ?? [];
          const colCount = Math.max(header.length, ...rows.map((r) => r.length), 1);
          const colW = baseWidth / colCount;
          const size = 8.5;
          const lh = lineHeightFor(size, 1.35);
          const allRows = [header, ...rows].filter((row) => row.some((cell) => String(cell ?? "").trim()));
          for (let r = 0; r < allRows.length; r += 1) {
            const row = allRows[r];
            const isHeader = r === 0 && header.length > 0;
            const cellLines: string[][] = [];
            let maxLines = 1;
            for (let c = 0; c < colCount; c += 1) {
              doc.setFont(bodyFont, isHeader ? "bold" : "normal");
              doc.setFontSize(size);
              const cellText = plainInline(row[c] ?? "");
              const lines = linesOf(doc, cellText, colW - 3);
              cellLines.push(lines.length ? lines : [""]);
              maxLines = Math.max(maxLines, Math.max(lines.length, 1));
            }
            const rowH = maxLines * lh + 3;
            if (y + rowH > CONTENT_BOTTOM) {
              newPage();
            }
            if (isHeader) {
              setFill(doc, palette.surface);
              doc.rect(MARGIN_SIDE + indent, y, baseWidth, rowH, "F");
            }
            setStroke(doc, palette.muted, [170, 170, 170]);
            doc.setLineWidth(0.15);
            for (let c = 0; c < colCount; c += 1) {
              const x = MARGIN_SIDE + indent + c * colW;
              doc.rect(x, y, colW, rowH, "S");
              doc.setFont(bodyFont, isHeader ? "bold" : "normal");
              doc.setFontSize(size);
              setText(doc, palette.text);
              let ty = y + 1.5;
              for (const line of cellLines[c]) {
                doc.text(line, x + 1.5, ty, { baseline: "top" });
                ty += lh;
              }
            }
            y += rowH;
          }
          y += 4;
          break;
        }
        case "callout":
        case "keypoints":
        case "checklist": {
          const items =
            block.type === "keypoints"
              ? block.items.map((item, i) => `${i + 1}. ${item}`)
              : block.type === "checklist"
                ? block.items.map((item) => `${item.checked ? "[x]" : "[ ]"} ${item.text}`)
                : block.body.split(/\n{2,}/).filter((p) => p.trim());
          const accentColor =
            block.type === "callout"
              ? block.variant === "warning"
                ? "#b45309"
                : block.variant === "quote"
                  ? palette.primary
                  : palette.accent
              : block.type === "checklist"
                ? palette.accent
                : palette.primary;
          const bodySize = 9;
          const bodyLh = lineHeightFor(bodySize, 1.45);
          const prefix = block.type === "callout" ? "" : "";
          void prefix;
          doc.setFont(bodyFont, "normal");
          doc.setFontSize(bodySize);
          const wrappedItems = items.map((item) => {
            const text = plainInline(item);
            return block.type === "callout" ? linesOf(doc, text, baseWidth - 10) : linesOf(doc, text, baseWidth - 12);
          });
          const titleLines = linesOf(doc, plainInline(block.title), baseWidth - 10);
          const titleH = titleLines.length * lineHeightFor(10, 1.3) + 2;
          const bodyH = wrappedItems.reduce((sum, lines) => sum + lines.length * bodyLh + 1, 0);
          const totalH = titleH + bodyH + 6;
          ensure(Math.min(totalH, CONTENT_BOTTOM - MARGIN_TOP));
          const startY = y;
          const pageAtStart = doc.getCurrentPageInfo().pageNumber;
          // Background can span pages only in part; draw on the starting page.
          const available = CONTENT_BOTTOM - startY;
          const boxH = Math.min(totalH, available);
          setFill(doc, block.type === "callout" && block.variant === "warning" ? "#fdf3df" : palette.surface);
          doc.rect(MARGIN_SIDE + indent, startY, baseWidth, boxH, "F");
          setFill(doc, accentColor);
          doc.rect(MARGIN_SIDE + indent, startY, 0.9, boxH, "F");
          y = startY + 3;
          doc.setFont(headingFont, "bold");
          doc.setFontSize(10);
          setText(doc, accentColor);
          for (const line of titleLines) {
            ensure(lineHeightFor(10, 1.3));
            doc.text(line, MARGIN_SIDE + indent + 4, y, { baseline: "top" });
            y += lineHeightFor(10, 1.3);
          }
          y += 1.5;
          for (const lines of wrappedItems) {
            for (const line of lines) {
              ensure(bodyLh);
              doc.setFont(bodyFont, "normal");
              doc.setFontSize(bodySize);
              setText(doc, palette.text);
              doc.text(line, MARGIN_SIDE + indent + 4, y, { baseline: "top" });
              y += bodyLh;
            }
            y += 1;
          }
          if (doc.getCurrentPageInfo().pageNumber === pageAtStart) {
            y = Math.max(y, startY + boxH) + 5;
          } else {
            y += 4;
          }
          break;
        }
        case "diagram": {
          drawText(block.title, {
            size: 10,
            font: headingFont,
            style: "bold",
            indent,
            spaceBefore: 3,
            spaceAfter: 1.5,
          });
          const rows = block.edges.length
            ? block.edges.map((edge) => `${edge.from} -> ${edge.to}${edge.label ? ` (${edge.label})` : ""}`)
            : block.nodes;
          for (const row of rows) {
            drawText(row, { size: 9, indent: indent + 4, lineFactor: 1.4, spaceAfter: 0.8 });
          }
          break;
        }
        case "chart": {
          drawText(block.title, {
            size: 10,
            font: headingFont,
            style: "bold",
            indent,
            spaceBefore: 3,
            spaceAfter: 1.5,
          });
          for (const item of block.data) {
            drawText(`${item.label}: ${item.value.toLocaleString("en-NG")}${block.unit ? ` ${block.unit}` : ""}`, {
              size: 9,
              indent: indent + 4,
              lineFactor: 1.4,
              spaceAfter: 0.8,
            });
          }
          break;
        }
        case "figure": {
          if (block.src && /^data:image\//i.test(block.src)) {
            const fmt = imageFormatFromSource(block.src);
            if (fmt) {
              try {
                const props = doc.getImageProperties(block.src);
                const imgW = Math.min(baseWidth, 110);
                const imgH = (props.height / props.width) * imgW;
                ensure(Math.min(imgH, CONTENT_BOTTOM - MARGIN_TOP) + 4);
                doc.addImage(block.src, fmt, MARGIN_SIDE + indent, y, imgW, imgH);
                y += imgH + 3;
              } catch {
                // ignore bad image data
              }
            }
          }
          if (block.title) {
            drawText(block.title, {
              size: 9.5,
              font: headingFont,
              style: "bold",
              indent,
              lineFactor: 1.35,
              spaceBefore: 2,
              spaceAfter: 1,
            });
          }
          if (block.caption) {
            drawText(block.caption, {
              size: 8.5,
              style: "italic",
              color: palette.muted,
              indent,
              lineFactor: 1.4,
              spaceAfter: 2,
            });
          }
          break;
        }
        default:
          break;
      }
    }
  };

  // ------- Abstract -------
  const abstract = plainInline(book.outline?.abstract ?? "");
  if (abstract.trim()) {
    drawText("Abstract", { size: 7, style: "bold", color: palette.accent, upper: true, spaceAfter: 2 });
    drawText("About this book", {
      size: 18,
      font: headingFont,
      style: "bold",
      color: palette.primary,
      lineFactor: 1.2,
      spaceAfter: 5,
    });
    renderBlocks(parseBookMarkup(book.outline?.abstract ?? ""));
    doc.addPage();
    y = MARGIN_TOP;
  }

  const written = (book.chapters ?? [])
    .map((chapter, index) => ({ chapter, number: Number(chapter.number) || index + 1 }))
    .filter((entry) => entry.chapter && entry.chapter.content);

  // ------- Table of contents -------
  interface TocEntry {
    tocPage: number;
    y: number;
    chapterPage: number;
  }
  const tocEntries: TocEntry[] = [];
  if (written.length) {
    const tocPage = doc.getCurrentPageInfo().pageNumber;
    drawText("Contents", { size: 7, style: "bold", color: palette.accent, upper: true, spaceAfter: 2 });
    drawText("What's inside", {
      size: 18,
      font: headingFont,
      style: "bold",
      color: palette.primary,
      lineFactor: 1.2,
      spaceAfter: 6,
    });
    const tocStartPage = doc.getCurrentPageInfo().pageNumber;
    for (const entry of written) {
      const size = 9.5;
      const lh = lineHeightFor(size, 1.4);
      ensure(lh + 2);
      const rowPage = doc.getCurrentPageInfo().pageNumber;
      const numText = String(entry.number).padStart(2, "0");
      doc.setFont(bodyFont, "bold");
      doc.setFontSize(size);
      setText(doc, palette.accent);
      doc.text(numText, MARGIN_SIDE, y, { baseline: "top" });
      doc.setFont(bodyFont, "normal");
      setText(doc, palette.text);
      const titleLines = linesOf(doc, plainInline(entry.chapter.title) || `Chapter ${entry.number}`, CONTENT_W - 16);
      for (const line of titleLines) {
        ensure(lh);
        doc.text(line, MARGIN_SIDE + 9, y, { baseline: "top" });
        y += lh;
      }
      tocEntries.push({ tocPage: rowPage, y: y - lh, chapterPage: 0 });
      y += 2;
    }
    void tocPage;
    void tocStartPage;
    doc.addPage();
    y = MARGIN_TOP;
  }

  // ------- Chapters -------
  written.forEach((entry, index) => {
    if (index > 0 || written.length > 0) {
      if (index > 0) newPage();
    }
    const chapterPage = doc.getCurrentPageInfo().pageNumber;
    if (tocEntries[index]) tocEntries[index].chapterPage = chapterPage;
    drawText(`Chapter ${entry.number}`, {
      size: 7,
      style: "bold",
      color: palette.muted,
      upper: true,
      spaceAfter: 1.2,
    });
    drawText(entry.chapter.title || `Chapter ${entry.number}`, {
      size: 18,
      font: headingFont,
      style: "bold",
      color: palette.primary,
      lineFactor: 1.2,
      spaceAfter: 3,
    });
    rule(palette.accent, CONTENT_W, 0.7);
    y += 5;
    renderBlocks(parseBookMarkup(entry.chapter.content));
  });

  // ------- Back cover -------
  {
    doc.addPage();
    y = MARGIN_TOP;
    const pageNumber = doc.getCurrentPageInfo().pageNumber;
    setFill(doc, cover.background, [59, 29, 110]);
    doc.rect(0, 0, PAGE_W, PAGE_H, "F");
    setFill(doc, cover.accent, [181, 139, 42]);
    doc.rect(16, PAGE_H - 24, 22, 0.7, "F");
    const coverFont = /georgia|times|serif/i.test(theme.headingFont) && !/sans-serif/i.test(theme.headingFont) ? "times" : "helvetica";
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(7);
    setText(doc, cover.text, [255, 255, 255]);
    doc.text("ABOUT THE BOOK", 16, 22, { baseline: "top" });
    doc.setFont(coverFont, "bold");
    doc.setFontSize(21);
    let by = 32;
    for (const line of linesOf(doc, title, PAGE_W - 32)) {
      doc.text(line, 16, by, { baseline: "top" });
      by += 9.5;
    }
    const blurb =
      plainInline(
        (book.outline?.abstract ?? "")
          .replace(/^:::.*$/gm, " ")
          .replace(/[*_#>`]/g, ""),
      ) ||
      plainInline(book.subtitle || "") ||
      purposeLabel(book);
    by += 4;
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9.5);
    for (const line of linesOf(doc, blurb, PAGE_W - 32)) {
      by += 5;
      if (by > PAGE_H - 44) break;
      doc.text(line, 16, by - 5, { baseline: "top" });
    }
    if (authorName) {
      doc.setFont(coverFont, "bold");
      doc.setFontSize(11);
      doc.text(clean(authorName), 16, PAGE_H - 18, { baseline: "top" });
    }
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(6.5);
    doc.text("Bookmaker by Investours", 16, PAGE_H - 11, { baseline: "top" });
    void pageNumber;
  }

  // ------- Fill TOC page numbers -------
  for (const entry of tocEntries) {
    doc.setPage(entry.tocPage);
    doc.setFont(bodyFont, "bold");
    doc.setFontSize(8);
    setText(doc, palette.muted);
    doc.text(String(entry.chapterPage), PAGE_W - MARGIN_SIDE, entry.y + 0.8, { align: "right", baseline: "top" });
  }

  // ------- Footers on content pages -------
  const totalPages = doc.getNumberOfPages();
  // Page 1 is the cover, the last page is the back cover.
  const firstContent = 2;
  const lastContent = totalPages - 1;
  const contentCount = Math.max(0, lastContent - firstContent + 1);
  for (let p = firstContent; p <= lastContent; p += 1) {
    doc.setPage(p);
    const label = `Page ${p - firstContent + 1} of ${contentCount}`;
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(7);
    setText(doc, palette.muted);
    doc.text(label, PAGE_W - MARGIN_SIDE, PAGE_H - 9, { align: "right", baseline: "top" });
  }

  void bookWordCount;
  doc.setProperties({
    title,
    author: authorName || undefined,
    subject: purposeLabel(book),
    creator: "Bookmaker by Investours",
  });

  return doc.output("blob");
}

export async function buildBookPdfFile(
  book: BookmakerBook,
  fileNameBase: string,
  options: BookPdfOptions = {},
): Promise<File> {
  const blob = await buildBookPdfBlob(book, options);
  const safe = (fileNameBase || "book").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "book";
  return new File([blob], `${safe}.pdf`, { type: "application/pdf" });
}
