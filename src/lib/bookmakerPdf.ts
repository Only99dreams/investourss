import type { BookChapter, BookLength } from "@/lib/bookmaker";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_WORDS = 24_000;
const WORDS_PER_CHAPTER = 1_800;

type PdfjsModule = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfjsModule> | null = null;

async function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

function lengthForWordCount(count: number): BookLength {
  if (count <= 6_000) return "short";
  if (count <= 14_000) return "medium";
  return "long";
}

export interface ImportedPdfBook {
  title: string;
  originalFilename: string;
  author: string;
  language: "English" | "Arabic";
  length: BookLength;
  wordCount: number;
  pageCount: number;
  chapters: BookChapter[];
}

export async function extractPdfForNarration(
  file: File,
  language: "English" | "Arabic",
): Promise<ImportedPdfBook> {
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    throw new Error("Please choose a PDF ebook.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("PDF ebooks must be 25 MB or smaller.");
  }

  const pdfjs = await loadPdfjs();
  const document = await pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  }).promise;

  try {
    const textParts: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (pageText) textParts.push(pageText);
      page.cleanup();
    }

    const words = textParts.join("\n").match(/\S+/g) ?? [];
    if (words.length === 0) {
      throw new Error("No selectable text was found. Scanned PDFs need OCR before they can be narrated.");
    }
    if (words.length > MAX_WORDS) {
      throw new Error("This PDF has more than 24,000 words. Split it into shorter volumes to use the current narration credit tiers.");
    }

    const chapters: BookChapter[] = [];
    for (let offset = 0; offset < words.length; offset += WORDS_PER_CHAPTER) {
      const number = chapters.length + 1;
      chapters.push({
        number,
        title: `Part ${number}`,
        content: words.slice(offset, offset + WORDS_PER_CHAPTER).join(" "),
        status: "approved",
      });
    }

    let title = file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
    let author = "";
    const metadata = await document.getMetadata();
    const info = metadata.info as { Title?: unknown; Author?: unknown } | undefined;
    if (typeof info?.Title === "string" && info.Title.trim()) title = info.Title.trim();
    if (typeof info?.Author === "string") author = info.Author.trim();

    return {
      title: title || "Imported ebook",
      originalFilename: file.name,
      author,
      language,
      length: lengthForWordCount(words.length),
      wordCount: words.length,
      pageCount: document.numPages,
      chapters,
    };
  } finally {
    await document.destroy();
  }
}
