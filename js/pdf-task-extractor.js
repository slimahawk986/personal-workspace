const PDFJS_VERSION = "4.10.38";
const PDFJS_MODULE_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.mjs`;
const PDFJS_WORKER_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.mjs`;
const MAMMOTH_URL = "https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js";
const MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 30;
const MAX_EXTRACTED_CHARACTERS = 300_000;
const MAX_PREVIEW_TASKS = 30;
const MAX_SCANNED_LINES = 5_000;
const MAX_DOCX_SEGMENTS = 5_000;
const MAX_DOCX_NODES = 10_000;
const CANDIDATE_YIELD_INTERVAL = 250;
const MAX_TASK_MARKS = 1_000_000;
const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};
const MONTH_NAME_PATTERN = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const TASK_SIGNAL_PATTERN = /\b(?:assignment|assessment|project|report|presentation|slides?|essay|lab|quiz|exam|demo|prototype|deliverable|submit|submission|prepare|create|write|complete|build|design|research|upload|develop|draft|produce|task|read|review|practice|solve|discuss|attend|annotate|reflect|evaluate|compare|summarize)\b/i;
const FORMAT_DETECTORS = [
  { label: "PDF", pattern: /\bpdf\b/i },
  { label: "Report", pattern: /\breports?\b/i },
  { label: "Slides", pattern: /\bslides?\b|\bslide deck\b|\bpptx?\b/i },
  { label: "Link", pattern: /\blinks?\b|\burl\b|\bhyperlink\b/i },
  { label: "Demo", pattern: /\bdemos?\b|\bprototype\b/i },
  { label: "Presentation", pattern: /\bpresentations?\b/i }
];

let pdfJsPromise;
let mammothPromise;

function yieldToBrowser() {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function loadPdfJs() {
  if (!pdfJsPromise) {
    pdfJsPromise = import(PDFJS_MODULE_URL).then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
      return pdfjs;
    }).catch((error) => {
      pdfJsPromise = null;
      throw error;
    });
  }
  return pdfJsPromise;
}

function getPageText(textContent) {
  return textContent.items
    .filter((item) => typeof item.str === "string")
    .map((item) => `${item.str}${item.hasEOL ? "\n" : " "}`)
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function isValidDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day;
}

function normalizeDateParts(year, month, day) {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return "";
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function findDateInText(text) {
  const patterns = [
    {
      regex: /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/,
      parts: (match) => [Number(match[1]), Number(match[2]), Number(match[3])]
    },
    {
      regex: /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/,
      parts: (match) => [Number(match[3]), Number(match[2]), Number(match[1])]
    },
    {
      regex: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAME_PATTERN})\\s+(\\d{4})\\b`, "i"),
      parts: (match) => [Number(match[3]), MONTHS[match[2].toLowerCase()], Number(match[1])]
    },
    {
      regex: new RegExp(`\\b(${MONTH_NAME_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?[,]?\\s+(\\d{4})\\b`, "i"),
      parts: (match) => [Number(match[3]), MONTHS[match[1].toLowerCase()], Number(match[2])]
    }
  ];

  for (const { regex, parts } of patterns) {
    const match = regex.exec(text);
    if (!match) continue;
    const dueDate = normalizeDateParts(...parts(match));
    if (dueDate) return { dueDate, match };
  }
  return null;
}

function getDetectedFormats(text) {
  return FORMAT_DETECTORS
    .filter(({ pattern }) => pattern.test(text))
    .map(({ label }) => label);
}

function cleanCandidateTitle(line, dateMatch) {
  let title = dateMatch
    ? `${line.slice(0, dateMatch.index)} ${line.slice(dateMatch.index + dateMatch[0].length)}`
    : line;
  title = title
    .replace(/\b(?:due date|deadline|due|submission deadline|submission date|submit by|submission by|by|on)\s*[:\-]?\s*$/i, "")
    .replace(/\b(?:due|deadline|submission deadline|submission date)\s*[:\-]?\s*$/i, "")
    .replace(/^\s*(?:due|deadline|submission date|submission deadline)(?:\s+(?:is|on|by))?\s*[:\-]?\s*/i, "")
    .replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, "")
    .replace(/[\s|–—:;,-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return title.length > 160 ? title.slice(0, 157).trimEnd() + "..." : title;
}

async function getDocxTextSegments(html) {
  const parsedDocument = new DOMParser().parseFromString(html, "text/html");
  const segments = [];
  let paragraphNumber = 0;
  let tableNumber = 0;
  let totalCharacters = 0;
  let processedNodes = 0;
  let wasTruncated = false;

  function addSegment(label, value) {
    const text = String(value || "");
    const availableCharacters = MAX_EXTRACTED_CHARACTERS - totalCharacters;
    if (availableCharacters <= 0 || segments.length >= MAX_DOCX_SEGMENTS) {
      wasTruncated = true;
      return;
    }
    const safeText = text.slice(0, availableCharacters);
    if (safeText.length < text.length) wasTruncated = true;
    if (!safeText.trim()) return;
    segments.push({ label, text: safeText });
    totalCharacters += safeText.length;
  }

  async function visit(parent) {
    for (const element of parent.children) {
      if (
        wasTruncated ||
        segments.length >= MAX_DOCX_SEGMENTS ||
        totalCharacters >= MAX_EXTRACTED_CHARACTERS ||
        processedNodes >= MAX_DOCX_NODES
      ) {
        wasTruncated = true;
        return;
      }
      processedNodes += 1;
      if (processedNodes % CANDIDATE_YIELD_INTERVAL === 0) await yieldToBrowser();
      const tagName = element.tagName.toLowerCase();
      if (tagName === "table") {
        tableNumber += 1;
        let rowNumber = 0;
        for (const row of element.rows) {
          if (
            segments.length >= MAX_DOCX_SEGMENTS ||
            totalCharacters >= MAX_EXTRACTED_CHARACTERS ||
            processedNodes >= MAX_DOCX_NODES
          ) {
            wasTruncated = true;
            return;
          }
          processedNodes += 1;
          if (processedNodes % CANDIDATE_YIELD_INTERVAL === 0) await yieldToBrowser();
          const cells = Array.from(row.cells)
            .map((cell) => cell.textContent.trim().replace(/\s+/g, " "))
            .filter(Boolean);
          if (cells.length) {
            rowNumber += 1;
            addSegment(`Table ${tableNumber}, row ${rowNumber}`, cells.join(" | "));
          }
        }
      } else if (tagName === "p" || /^h[1-6]$/.test(tagName) || tagName === "li") {
        const text = element.textContent.trim().replace(/\s+/g, " ");
        if (text) {
          paragraphNumber += 1;
          addSegment(`Paragraph ${paragraphNumber}`, text);
        }
      } else {
        await visit(element);
      }
    }
  }

  await visit(parsedDocument.body);
  return { segments, wasTruncated };
}

function loadMammoth() {
  if (window.mammoth) return Promise.resolve(window.mammoth);
  if (!mammothPromise) {
    mammothPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = MAMMOTH_URL;
      script.async = true;
      script.onload = () => {
        if (window.mammoth) resolve(window.mammoth);
        else reject(new Error("The DOCX reader loaded without exposing its API."));
      };
      script.onerror = () => reject(new Error("The DOCX reader could not be downloaded."));
      document.head.appendChild(script);
    }).catch((error) => {
      mammothPromise = null;
      throw error;
    });
  }
  return mammothPromise;
}

export function initializePdfTaskExtractor(app) {
  const openButton = document.getElementById("openPdfTaskExtractorBtn");
  const modal = document.getElementById("pdfTaskExtractorModal");
  const closeButton = document.getElementById("closePdfTaskExtractorBtn");
  const cancelButton = document.getElementById("cancelPdfTaskExtractorBtn");
  const form = document.getElementById("pdfTaskExtractorForm");
  const fileInput = document.getElementById("pdfTaskFileInput");
  const extractButton = document.getElementById("extractPdfTextBtn");
  const status = document.getElementById("pdfTaskExtractorStatus");
  const progressTrack = document.getElementById("pdfTaskProgressTrack");
  const progressFill = document.getElementById("pdfTaskProgressFill");
  const progressPercent = document.getElementById("pdfTaskProgressPercent");
  const extractedContent = document.getElementById("pdfTaskExtractedContent");
  const snippetSelect = document.getElementById("pdfTaskSnippetSelect");
  const extractedText = document.getElementById("pdfTaskExtractedText");
  const candidatePreview = document.getElementById("pdfTaskCandidatePreview");
  const candidateCount = document.getElementById("pdfTaskCandidateCount");
  const candidateList = document.getElementById("pdfTaskCandidateList");
  const titleInput = document.getElementById("pdfTaskTitleInput");
  const subjectSelect = document.getElementById("pdfTaskSubjectSelect");
  const workModeSelect = document.getElementById("pdfTaskWorkModeSelect");
  const dueDateInput = document.getElementById("pdfTaskDueDateInput");
  const marksInput = document.getElementById("pdfTaskMarksInput");
  const submitButton = document.getElementById("savePdfTaskBtn");
  const manualTitleField = titleInput.parentElement;
  const manualSubjectField = subjectSelect.parentElement;
  const manualDueDateField = dueDateInput.parentElement;
  let previewItems = [];
  let fileSuggestedTitle = "";
  let fileSuggestedDueDate = "";
  let extractionProgress = 0;
  let isSavingTasks = false;
  let saveCompletionTimer = null;

  if (
    !app || !openButton || !modal || !form || !status ||
    !progressTrack || !progressFill || !progressPercent ||
    !candidatePreview || !candidateCount || !candidateList
  ) {
    throw new Error("PDF task extraction requires the workspace app and modal elements.");
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("hidden", !message);
    status.classList.toggle("text-rose-600", isError);
    status.classList.toggle("dark:text-rose-400", isError);
    status.classList.toggle("text-slate-500", Boolean(message) && !isError);
    status.classList.toggle("dark:text-slate-400", Boolean(message) && !isError);
    progressTrack.classList.add("hidden");
    progressPercent.classList.add("hidden");
  }

  function setProgress(message, value, isError = false) {
    extractionProgress = Math.max(0, Math.min(100, Math.round(value)));
    status.textContent = message;
    status.classList.toggle("hidden", !message);
    status.classList.toggle("text-rose-600", isError);
    status.classList.toggle("dark:text-rose-400", isError);
    status.classList.toggle("text-slate-500", Boolean(message) && !isError);
    status.classList.toggle("dark:text-slate-400", Boolean(message) && !isError);
    progressPercent.textContent = `${extractionProgress}%`;
    progressPercent.classList.toggle("hidden", !message);
    progressTrack.classList.toggle("hidden", !message);
    progressTrack.setAttribute("aria-valuenow", String(extractionProgress));
    progressTrack.setAttribute("aria-valuetext", `${message}, ${extractionProgress}%`);
    progressFill.style.width = `${extractionProgress}%`;
  }

  function populateSubjects(preferredSpaceId = "") {
    const activeSpaces = (app.getState()?.spaces || [])
      .filter((space) => space.lifecycleStatus !== "Archived");
    subjectSelect.replaceChildren();

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = activeSpaces.length ? "Choose a subject" : "Add an active subject first";
    placeholder.disabled = true;
    placeholder.selected = true;
    subjectSelect.appendChild(placeholder);

    activeSpaces.forEach((space) => {
      const option = document.createElement("option");
      option.value = space.id;
      option.textContent = space.courseCode
        ? `${space.courseCode} · ${space.courseTitle || space.title}`
        : space.title;
      subjectSelect.appendChild(option);
    });

    const state = app.getState();
    const defaultSpace = activeSpaces.find((space) => space.id === preferredSpaceId) ||
      activeSpaces.find((space) => space.id === state?.activeSpaceId) ||
      activeSpaces[0];
    if (defaultSpace) subjectSelect.value = defaultSpace.id;
    submitButton.disabled = !defaultSpace;
    return activeSpaces;
  }

  function clearTaskPreview() {
    previewItems = [];
    candidatePreview.classList.add("hidden");
    candidateCount.textContent = "";
    candidateList.replaceChildren();
    manualTitleField.classList.remove("hidden");
    manualSubjectField.classList.remove("hidden");
    manualDueDateField.classList.remove("hidden");
    submitButton.textContent = "Add task";
  }

  function clearExtraction() {
    extractedContent.classList.add("hidden");
    extractedText.textContent = "";
    clearTaskPreview();
    snippetSelect.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose an extracted line…";
    snippetSelect.appendChild(placeholder);
  }

  function openExtractor() {
    if (isSavingTasks) return;
    form.reset();
    fileInput.value = "";
    fileSuggestedTitle = "";
    fileSuggestedDueDate = "";
    extractionProgress = 0;
    progressFill.style.width = "0%";
    progressTrack.setAttribute("aria-valuenow", "0");
    clearExtraction();
    setStatus("");
    populateSubjects();
    app.openModal("pdfTaskExtractorModal");
    titleInput.focus();
  }

  function closeExtractor() {
    if (saveCompletionTimer !== null) {
      window.clearTimeout(saveCompletionTimer);
      saveCompletionTimer = null;
      isSavingTasks = false;
      submitButton.disabled = false;
    }
    app.closeModal("pdfTaskExtractorModal");
  }

  function clearFileSuggestedValues() {
    if (fileSuggestedTitle && titleInput.value === fileSuggestedTitle) titleInput.value = "";
    if (fileSuggestedDueDate && dueDateInput.value === fileSuggestedDueDate) dueDateInput.value = "";
    fileSuggestedTitle = "";
    fileSuggestedDueDate = "";
  }

  function addSnippetOptions(segments) {
    let snippetCount = 0;
    for (const { label, text } of segments) {
      const linePattern = /[^\r\n]+/g;
      let match;
      while ((match = linePattern.exec(text)) !== null) {
        const line = match[0].trim();
        if (!line) continue;
        if (snippetCount >= 300) return;
        const option = document.createElement("option");
        option.value = line.slice(0, 160);
        const preview = line.length > 120 ? `${line.slice(0, 117)}…` : line;
        option.textContent = `${label}: ${preview}`;
        snippetSelect.appendChild(option);
        snippetCount += 1;
      }
    }
  }

  function findMatchingSubjectId(text, spaces, fallbackId) {
    const normalizedText = text.toLocaleLowerCase();
    const matches = [];
    spaces.forEach((space) => {
      [
        { value: space.courseCode, minimumLength: 2 },
        { value: space.courseTitle, minimumLength: 3 },
        { value: space.title, minimumLength: 3 }
      ].forEach(({ value, minimumLength }) => {
        const label = String(value || "").trim();
        if (label.length >= minimumLength && normalizedText.includes(label.toLocaleLowerCase())) {
          matches.push({ id: space.id, length: label.length });
        }
      });
    });
    matches.sort((first, second) => second.length - first.length);
    return matches[0]?.id || fallbackId;
  }

  async function detectTaskCandidates(segments, spaces, defaultSpaceId) {
    const candidates = [];
    const seen = new Set();
    let scannedLines = 0;
    let wasLimited = false;
    let wasScanLimited = false;
    for (const segment of segments) {
      const linePattern = /[^\r\n]+/g;
      let match;
      while ((match = linePattern.exec(segment.text)) !== null) {
        const line = match[0].trim();
        if (!line) continue;
        scannedLines += 1;
        if (scannedLines > MAX_SCANNED_LINES) {
          wasScanLimited = true;
          break;
        }
        if (scannedLines % CANDIDATE_YIELD_INTERVAL === 0) await yieldToBrowser();

        const dateInfo = findDateInText(line);
        const title = cleanCandidateTitle(line, dateInfo?.match);
        const hasTaskSignal = TASK_SIGNAL_PATTERN.test(line);
        const hasDeadlineSignal = /\b(?:due|deadline|submission|submit|by)\b/i.test(line);
        if (
          title.length < 3 ||
          /^(?:due|deadline|submission|date|task|assignment|assessment)\s*$/i.test(title) ||
          (!hasTaskSignal && !hasDeadlineSignal)
        ) {
          if (dateInfo && hasDeadlineSignal && candidates.length && !candidates[candidates.length - 1].dueDate) {
            candidates[candidates.length - 1].dueDate = dateInfo.dueDate;
          }
          continue;
        }

        const dueDate = dateInfo?.dueDate || "";
        const key = `${title.toLocaleLowerCase()}|${dueDate}`;
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          title,
          dueDate,
          subjectId: findMatchingSubjectId(line, spaces, defaultSpaceId),
          formats: getDetectedFormats(line),
          selected: true,
          label: segment.label
        });
        if (candidates.length > MAX_PREVIEW_TASKS) {
          wasLimited = true;
          break;
        }
      }
      if (wasLimited || wasScanLimited) break;
    }

    return {
      items: candidates.slice(0, MAX_PREVIEW_TASKS),
      wasLimited,
      wasScanLimited
    };
  }

  function createPreviewField(labelText, control) {
    const label = document.createElement("label");
    label.className = "block min-w-0";
    const caption = document.createElement("span");
    caption.className = "mb-1 block text-[10px] font-semibold text-slate-600 dark:text-slate-400";
    caption.textContent = labelText;
    control.className = "w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20 dark:border-[#37314f] dark:bg-[#131122] dark:text-slate-100";
    label.append(caption, control);
    return label;
  }

  function renderTaskPreview(items, spaces, wasLimited, wasScanLimited) {
    previewItems = items;
    candidateList.replaceChildren();
    items.forEach((item, index) => {
      const card = document.createElement("fieldset");
      card.className = "py-3 first:pt-1";

      const heading = document.createElement("div");
      heading.className = "flex items-center justify-between gap-3";
      const includeLabel = document.createElement("label");
      includeLabel.className = "flex min-w-0 items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300";
      const includeInput = document.createElement("input");
      includeInput.type = "checkbox";
      includeInput.checked = item.selected;
      includeInput.className = "h-4 w-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500 dark:border-[#4a4562]";
      const includeText = document.createElement("span");
      includeText.textContent = `Include suggestion ${index + 1}`;
      includeLabel.append(includeInput, includeText);

      const source = document.createElement("span");
      source.className = "shrink-0 text-[10px] text-slate-500 dark:text-slate-400";
      source.textContent = item.label;
      heading.append(includeLabel, source);

      const taskTitleInput = document.createElement("input");
      taskTitleInput.type = "text";
      taskTitleInput.maxLength = 160;
      taskTitleInput.value = item.title;
      taskTitleInput.setAttribute("aria-label", `Suggested task ${index + 1} title`);

      const dueDateField = document.createElement("input");
      dueDateField.type = "date";
      dueDateField.value = item.dueDate;
      dueDateField.setAttribute("aria-label", `Suggested task ${index + 1} due date`);

      const taskSubjectSelect = document.createElement("select");
      taskSubjectSelect.setAttribute("aria-label", `Suggested task ${index + 1} subject`);
      spaces.forEach((space) => {
        const option = document.createElement("option");
        option.value = space.id;
        option.textContent = space.courseCode
          ? `${space.courseCode} · ${space.courseTitle || space.title}`
          : space.title;
        taskSubjectSelect.appendChild(option);
      });
      taskSubjectSelect.value = item.subjectId;

      const formatsInput = document.createElement("input");
      formatsInput.type = "text";
      formatsInput.maxLength = 120;
      formatsInput.value = item.formats.join(", ");
      formatsInput.placeholder = "e.g. PDF, report";
      formatsInput.setAttribute("aria-label", `Suggested task ${index + 1} deliverable formats`);

      const titleField = createPreviewField("Task title", taskTitleInput);
      titleField.classList.add("mt-3");
      const fields = document.createElement("div");
      fields.className = "mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3";
      fields.append(
        createPreviewField("Due date", dueDateField),
        createPreviewField("Subject", taskSubjectSelect),
        createPreviewField("Format tags", formatsInput)
      );
      card.append(heading, titleField, fields);
      candidateList.appendChild(card);

      item.controls = { includeInput, taskTitleInput, dueDateField, taskSubjectSelect, formatsInput, card };
      includeInput.addEventListener("change", () => {
        item.selected = includeInput.checked;
        card.classList.toggle("opacity-50", !item.selected);
      });
      taskTitleInput.addEventListener("input", () => {
        item.title = taskTitleInput.value;
      });
      dueDateField.addEventListener("change", () => {
        item.dueDate = dueDateField.value;
      });
      taskSubjectSelect.addEventListener("change", () => {
        item.subjectId = taskSubjectSelect.value;
      });
      formatsInput.addEventListener("input", () => {
        item.formats = formatsInput.value.split(",").map((format) => format.trim()).filter(Boolean);
      });
    });

    candidateCount.textContent = wasScanLimited
      ? `Scan capped at ${MAX_SCANNED_LINES.toLocaleString()} lines`
      : wasLimited
        ? `Showing first ${items.length} suggestions`
        : `${items.length} suggestion${items.length === 1 ? "" : "s"} found`;
    candidatePreview.classList.toggle("hidden", items.length === 0);
    manualTitleField.classList.toggle("hidden", items.length > 0);
    manualSubjectField.classList.toggle("hidden", items.length > 0);
    manualDueDateField.classList.toggle("hidden", items.length > 0);
    submitButton.textContent = items.length ? "Add selected tasks" : "Add task";
  }

  async function processExtractedSegments(segments, spaces, wasTruncated) {
    let totalCharacters = 0;
    let textWasTruncated = wasTruncated;
    const safeSegments = [];
    for (const segment of segments) {
      const availableCharacters = MAX_EXTRACTED_CHARACTERS - totalCharacters;
      if (availableCharacters <= 0) {
        textWasTruncated = true;
        break;
      }
      const text = String(segment.text || "").slice(0, availableCharacters);
      if (text.length < String(segment.text || "").length) textWasTruncated = true;
      if (text.trim()) safeSegments.push({ label: segment.label, text });
      totalCharacters += text.length;
    }
    if (!safeSegments.length) return { hasText: false };

    extractedText.textContent = safeSegments
      .map(({ label, text }) => `${label}\n${text}`)
      .join("\n\n");
    addSnippetOptions(safeSegments);
    extractedContent.classList.remove("hidden");

    const defaultSpaceId = subjectSelect.value;
    setProgress("Structuring and cleaning text", 82);
    await yieldToBrowser();
    const { items, wasLimited, wasScanLimited } = await detectTaskCandidates(safeSegments, spaces, defaultSpaceId);
    renderTaskPreview(items, spaces, wasLimited, wasScanLimited);
    if (items[0]) {
      titleInput.value = items[0].title;
      subjectSelect.value = items[0].subjectId;
      dueDateInput.value = items[0].dueDate;
      fileSuggestedTitle = items[0].title;
      fileSuggestedDueDate = items[0].dueDate;
    }
    setProgress("Preparing editable suggestions", 96);
    return {
      hasText: true,
      candidateCount: items.length,
      wasLimited,
      wasScanLimited,
      wasTruncated: textWasTruncated
    };
  }

  async function extractDocumentText() {
    const file = fileInput.files?.[0];
    if (!file) {
      setStatus("Choose a PDF or DOCX file to extract text.", true);
      return;
    }
    if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
      setStatus("This document is larger than the 10 MB limit. Choose a smaller file.", true);
      fileInput.value = "";
      return;
    }
    const fileName = file.name.toLowerCase();
    const documentType = fileName.endsWith(".pdf")
      ? "pdf"
      : fileName.endsWith(".docx")
        ? "docx"
        : "";
    if (!documentType) {
      setStatus("Choose a .pdf or .docx file.", true);
      fileInput.value = "";
      return;
    }

    extractionProgress = 0;
    extractButton.disabled = true;
    extractButton.textContent = "Extracting…";
    clearExtraction();
    setProgress("Reading file locally", 5);
    let pdfDocument;
    let loadingTask;

    try {
      let segments = [];
      let wasTruncated = false;
      if (documentType === "pdf") {
        setProgress("Loading PDF reader", 10);
        const pdfjs = await loadPdfJs();
        setProgress("Reading PDF file", 16);
        const fileData = new Uint8Array(await file.arrayBuffer());
        loadingTask = pdfjs.getDocument({
          data: fileData,
          isEvalSupported: false
        });
        pdfDocument = await loadingTask.promise;

        if (pdfDocument.numPages > MAX_PDF_PAGES) {
          setProgress("This PDF has more than 30 pages. Choose a shorter PDF.", 100, true);
          return;
        }

        let totalCharacters = 0;
        for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
          const pageStartProgress = 20 + Math.floor(((pageNumber - 1) / pdfDocument.numPages) * 55);
          setProgress(`Extracting page ${pageNumber}/${pdfDocument.numPages}`, pageStartProgress);
          const page = await pdfDocument.getPage(pageNumber);
          const pageText = getPageText(await page.getTextContent());
          const availableCharacters = MAX_EXTRACTED_CHARACTERS - totalCharacters;
          const safeText = pageText.slice(0, availableCharacters);
          segments.push({ label: `Page ${pageNumber}`, text: safeText });
          totalCharacters += safeText.length;
          setProgress(
            `Extracting page ${pageNumber}/${pdfDocument.numPages}`,
            20 + Math.floor((pageNumber / pdfDocument.numPages) * 55)
          );
          if (safeText.length < pageText.length) {
            wasTruncated = true;
            break;
          }
        }
      } else {
        setProgress("Loading Word reader", 10);
        const mammoth = await loadMammoth();
        setProgress("Reading Word file", 18);
        const arrayBuffer = await file.arrayBuffer();
        setProgress("Extracting Word paragraphs and tables", 45);
        const result = await mammoth.convertToHtml({ arrayBuffer });
        setProgress("Structuring Word text", 72);
        await yieldToBrowser();
        const docxText = await getDocxTextSegments(result.value);
        segments = docxText.segments;
        wasTruncated = docxText.wasTruncated;
      }

      const spaces = populateSubjects(subjectSelect.value);
      const result = await processExtractedSegments(segments, spaces, wasTruncated);
      if (!result.hasText) {
        setProgress(documentType === "pdf"
          ? "No selectable text was found. This may be a scanned PDF; enter the task title manually."
          : "No readable paragraphs or table text were found. Enter the task title manually.", 100);
        return;
      }
      if (!result.candidateCount) {
        setProgress(result.wasScanLimited
          ? `No task lines were detected in the first ${MAX_SCANNED_LINES.toLocaleString()} lines. Use a line above or enter the task title manually.`
          : "Text extracted, but no clear task lines were detected. Use a line above or enter the task title manually.", 100);
        return;
      }
      const previewStatus = result.wasScanLimited
        ? `Scanned the first ${MAX_SCANNED_LINES.toLocaleString()} lines and found ${result.candidateCount} suggestion${result.candidateCount === 1 ? "" : "s"}.`
        : result.wasLimited
          ? `Found more than ${MAX_PREVIEW_TASKS} suggestions; review the first ${MAX_PREVIEW_TASKS}.`
          : `Found ${result.candidateCount} suggested task${result.candidateCount === 1 ? "" : "s"}. Review or edit them before adding.`;
      setProgress(result.wasTruncated
        ? `${previewStatus} Extracted text was shortened for safety.`
        : previewStatus, 100);
    } catch (error) {
      console.error(`${documentType.toUpperCase()} text extraction failed:`, error);
      setProgress(documentType === "pdf"
        ? "Could not read this PDF. Try another file or enter the task title manually."
        : "Could not read this Word document. Check that it is a valid DOCX file and try again.", extractionProgress, true);
    } finally {
      try {
        if (pdfDocument) await pdfDocument.destroy();
        else await loadingTask?.destroy();
      } catch (error) {
        console.warn("Could not release the PDF document cleanly:", error);
      }
      extractButton.disabled = false;
      extractButton.textContent = "Extract text";
    }
  }

  function parseFormatTags(value) {
    return [...new Set(
      String(value || "")
        .split(",")
        .map((format) => format.trim().slice(0, 40))
        .filter(Boolean)
    )].slice(0, 8);
  }

  function createTaskRecord({ title, dueDate, workMode, marks, formats }) {
    return {
      id: `tsk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      categoryId: "",
      status: "To Do",
      priority: "Medium",
      dueDate,
      resourceUrl: "",
      canvaUrl: "",
      isGroupWork: workMode === "Group",
      groupMembers: [],
      instructions: "",
      pinned: false,
      archived: false,
      steps: [],
      ...(marks === null ? {} : { marks }),
      ...(formats.length ? { deliverableFormats: formats } : {})
    };
  }

  async function saveTasksToWorkspace(tasksBySpaceId, taskCount) {
    if (isSavingTasks) return;
    isSavingTasks = true;
    submitButton.disabled = true;
    setProgress("Saving tasks to workspace", 96);
    try {
      await yieldToBrowser();
      const state = app.getState();
      const targets = [...tasksBySpaceId].map(([spaceId, tasks]) => {
        const space = state.spaces.find((candidate) =>
          candidate.id === spaceId && candidate.lifecycleStatus !== "Archived"
        );
        if (!space) throw new Error("An active subject changed before the tasks could be saved.");
        return { space, tasks };
      });
      targets.forEach(({ space, tasks }) => {
        if (!Array.isArray(space.tasks)) space.tasks = [];
        space.tasks.unshift(...tasks);
      });
      app.saveState();
      app.renderAll();
      setProgress(`${taskCount} task${taskCount === 1 ? "" : "s"} added to the workspace`, 100);
      app.showToast(`${taskCount} task${taskCount === 1 ? "" : "s"} added`);
      saveCompletionTimer = window.setTimeout(() => {
        saveCompletionTimer = null;
        isSavingTasks = false;
        submitButton.disabled = false;
        closeExtractor();
      }, 450);
    } catch (error) {
      console.error("Could not save extracted tasks to the workspace:", error);
      setProgress("Could not add the tasks. Check the workspace and try again.", extractionProgress, true);
      app.showToast("Could not add the tasks. Please try again.", "error");
      isSavingTasks = false;
      submitButton.disabled = false;
    }
  }

  openButton.addEventListener("click", openExtractor);
  closeButton?.addEventListener("click", closeExtractor);
  cancelButton?.addEventListener("click", closeExtractor);
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeExtractor();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) closeExtractor();
  });
  extractButton.addEventListener("click", () => void extractDocumentText());
  fileInput.addEventListener("change", () => {
    clearFileSuggestedValues();
    clearExtraction();
    extractionProgress = 0;
    setStatus("");
  });
  titleInput.addEventListener("input", () => {
    fileSuggestedTitle = "";
  });
  dueDateInput.addEventListener("input", () => {
    fileSuggestedDueDate = "";
  });
  snippetSelect.addEventListener("change", () => {
    if (snippetSelect.value) {
      titleInput.value = snippetSelect.value;
      fileSuggestedTitle = snippetSelect.value;
      const selectedItem = previewItems.find((item) => item.selected);
      if (selectedItem?.controls) {
        selectedItem.title = snippetSelect.value;
        selectedItem.controls.taskTitleInput.value = snippetSelect.value;
        const dateInfo = findDateInText(snippetSelect.value);
        if (dateInfo) {
          selectedItem.dueDate = dateInfo.dueDate;
          selectedItem.controls.dueDateField.value = dateInfo.dueDate;
          dueDateInput.value = dateInfo.dueDate;
          fileSuggestedDueDate = dateInfo.dueDate;
        }
      } else {
        const dateInfo = findDateInText(snippetSelect.value);
        if (dateInfo) {
          dueDateInput.value = dateInfo.dueDate;
          fileSuggestedDueDate = dateInfo.dueDate;
        }
      }
      if (selectedItem?.controls) selectedItem.controls.taskTitleInput.focus();
      else titleInput.focus();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSavingTasks) return;
    const state = app.getState();
    const marksText = marksInput.value.trim();
    const marks = marksText ? Number(marksText) : null;
    const workMode = workModeSelect.value;

    if (marksText && (!Number.isFinite(marks) || marks < 0 || marks > MAX_TASK_MARKS)) {
      setStatus("Marks must be a number from 0 to 1,000,000.", true);
      marksInput.focus();
      return;
    }
    if (!["Individual", "Group"].includes(workMode)) {
      setStatus("Choose Individual or Group work mode.", true);
      return;
    }

    if (previewItems.length) {
      const selectedItems = previewItems.filter((item) => item.selected);
      if (!selectedItems.length) {
        setStatus("Select at least one suggested task to add.", true);
        return;
      }

      const tasksBySpace = new Map();
      for (const item of selectedItems) {
        const title = item.controls.taskTitleInput.value.trim();
        const dueDate = item.controls.dueDateField.value;
        const space = state.spaces.find((candidate) =>
          candidate.id === item.controls.taskSubjectSelect.value &&
          candidate.lifecycleStatus !== "Archived"
        );
        if (!space) {
          setStatus("Choose an active subject for each selected suggestion.", true);
          item.controls.taskSubjectSelect.focus();
          return;
        }
        if (!title || title.length > 160) {
          setStatus("Each selected task needs a title of 160 characters or fewer.", true);
          item.controls.taskTitleInput.focus();
          return;
        }
        if (!isValidDate(dueDate)) {
          setStatus("Choose a valid due date for each selected task.", true);
          item.controls.dueDateField.focus();
          return;
        }

        const formats = parseFormatTags(item.controls.formatsInput.value);
        const tasks = tasksBySpace.get(space) || [];
        tasks.push(createTaskRecord({ title, dueDate, workMode, marks, formats }));
        tasksBySpace.set(space, tasks);
      }

      const tasksBySpaceId = new Map(
        [...tasksBySpace].map(([space, tasks]) => [space.id, tasks])
      );
      await saveTasksToWorkspace(tasksBySpaceId, selectedItems.length);
      return;
    }

    const space = state.spaces.find((item) => item.id === subjectSelect.value);
    const title = titleInput.value.trim();
    const dueDate = dueDateInput.value;
    if (!space || space.lifecycleStatus === "Archived") {
      setStatus("Choose an active subject before adding the task.", true);
      return;
    }
    if (!title || title.length > 160) {
      setStatus("Enter a task title of 160 characters or fewer.", true);
      titleInput.focus();
      return;
    }
    if (!isValidDate(dueDate)) {
      setStatus("Choose a valid due date.", true);
      dueDateInput.focus();
      return;
    }

    await saveTasksToWorkspace(
      new Map([[space.id, [createTaskRecord({ title, dueDate, workMode, marks, formats: [] })]]]),
      1
    );
  });
}

const app = window.workspaceApp;
if (!app) {
  throw new Error("PDF task extraction requires the workspace application API.");
}
initializePdfTaskExtractor(app);
