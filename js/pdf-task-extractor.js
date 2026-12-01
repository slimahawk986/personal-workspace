const PDFJS_VERSION = "4.10.38";
const PDFJS_MODULE_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.mjs`;
const PDFJS_WORKER_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.mjs`;
const MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 30;
const MAX_EXTRACTED_CHARACTERS = 300_000;
const MAX_TASK_MARKS = 1_000_000;

let pdfJsPromise;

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

export function initializePdfTaskExtractor(app) {
  const openButton = document.getElementById("openPdfTaskExtractorBtn");
  const modal = document.getElementById("pdfTaskExtractorModal");
  const closeButton = document.getElementById("closePdfTaskExtractorBtn");
  const cancelButton = document.getElementById("cancelPdfTaskExtractorBtn");
  const form = document.getElementById("pdfTaskExtractorForm");
  const fileInput = document.getElementById("pdfTaskFileInput");
  const extractButton = document.getElementById("extractPdfTextBtn");
  const status = document.getElementById("pdfTaskExtractorStatus");
  const extractedContent = document.getElementById("pdfTaskExtractedContent");
  const snippetSelect = document.getElementById("pdfTaskSnippetSelect");
  const extractedText = document.getElementById("pdfTaskExtractedText");
  const titleInput = document.getElementById("pdfTaskTitleInput");
  const subjectSelect = document.getElementById("pdfTaskSubjectSelect");
  const workModeSelect = document.getElementById("pdfTaskWorkModeSelect");
  const dueDateInput = document.getElementById("pdfTaskDueDateInput");
  const marksInput = document.getElementById("pdfTaskMarksInput");
  const submitButton = document.getElementById("savePdfTaskBtn");

  if (!app || !openButton || !modal || !form) {
    throw new Error("PDF task extraction requires the workspace app and modal elements.");
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("hidden", !message);
    status.classList.toggle("text-rose-600", isError);
    status.classList.toggle("dark:text-rose-400", isError);
    status.classList.toggle("text-slate-500", Boolean(message) && !isError);
    status.classList.toggle("dark:text-slate-400", Boolean(message) && !isError);
  }

  function populateSubjects() {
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
    const defaultSpace = activeSpaces.find((space) => space.id === state?.activeSpaceId) || activeSpaces[0];
    if (defaultSpace) subjectSelect.value = defaultSpace.id;
    submitButton.disabled = !defaultSpace;
  }

  function clearExtraction() {
    extractedContent.classList.add("hidden");
    extractedText.textContent = "";
    snippetSelect.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose an extracted line…";
    snippetSelect.appendChild(placeholder);
  }

  function openExtractor() {
    form.reset();
    fileInput.value = "";
    clearExtraction();
    setStatus("");
    populateSubjects();
    app.openModal("pdfTaskExtractorModal");
    titleInput.focus();
  }

  function closeExtractor() {
    app.closeModal("pdfTaskExtractorModal");
  }

  function addSnippetOptions(pages) {
    let snippetCount = 0;
    pages.forEach(({ pageNumber, text }) => {
      text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((line) => {
        if (snippetCount >= 300) return;
        const option = document.createElement("option");
        option.value = line.slice(0, 160);
        const preview = line.length > 120 ? `${line.slice(0, 117)}…` : line;
        option.textContent = `Page ${pageNumber}: ${preview}`;
        snippetSelect.appendChild(option);
        snippetCount += 1;
      });
    });
  }

  async function extractPdfText() {
    const file = fileInput.files?.[0];
    if (!file) {
      setStatus("Choose a PDF file to extract text.", true);
      return;
    }
    if (file.size > MAX_PDF_SIZE_BYTES) {
      setStatus("This PDF is larger than the 10 MB limit. Choose a smaller file.", true);
      fileInput.value = "";
      return;
    }
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setStatus("Choose a PDF file.", true);
      fileInput.value = "";
      return;
    }

    extractButton.disabled = true;
    extractButton.textContent = "Extracting…";
    clearExtraction();
    setStatus("Reading the PDF locally in your browser…");
    let pdfDocument;
    let loadingTask;

    try {
      const pdfjs = await loadPdfJs();
      const fileData = new Uint8Array(await file.arrayBuffer());
      loadingTask = pdfjs.getDocument({
        data: fileData,
        isEvalSupported: false
      });
      pdfDocument = await loadingTask.promise;

      if (pdfDocument.numPages > MAX_PDF_PAGES) {
        setStatus("This PDF has more than 30 pages. Choose a shorter PDF.", true);
        return;
      }

      const pages = [];
      let totalCharacters = 0;
      let wasTruncated = false;
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        const page = await pdfDocument.getPage(pageNumber);
        const pageText = getPageText(await page.getTextContent());
        const availableCharacters = MAX_EXTRACTED_CHARACTERS - totalCharacters;
        const safeText = pageText.slice(0, availableCharacters);
        pages.push({ pageNumber, text: safeText });
        totalCharacters += safeText.length;
        if (safeText.length < pageText.length) {
          wasTruncated = true;
          break;
        }
      }

      if (!pages.some(({ text }) => text.trim())) {
        setStatus("No selectable text was found. This may be a scanned PDF; enter the task title manually.");
        return;
      }

      const fullText = pages
        .map(({ pageNumber, text }) => `Page ${pageNumber}\n${text}`)
        .join("\n\n")
        .trim();

      extractedText.textContent = fullText;
      addSnippetOptions(pages);
      extractedContent.classList.remove("hidden");
      setStatus(wasTruncated
        ? "Text extracted. The preview was shortened for safety; you can still enter or edit the task title."
        : "Text extracted. Choose a line to use as the task title, or edit it below.");
    } catch (error) {
      console.error("PDF text extraction failed:", error);
      setStatus("Could not read this PDF. Try another file or enter the task title manually.", true);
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

  openButton.addEventListener("click", openExtractor);
  closeButton?.addEventListener("click", closeExtractor);
  cancelButton?.addEventListener("click", closeExtractor);
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeExtractor();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) closeExtractor();
  });
  extractButton.addEventListener("click", () => void extractPdfText());
  fileInput.addEventListener("change", () => {
    clearExtraction();
    setStatus("");
  });
  snippetSelect.addEventListener("change", () => {
    if (snippetSelect.value) {
      titleInput.value = snippetSelect.value;
      titleInput.focus();
    }
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const state = app.getState();
    const space = state.spaces.find((item) => item.id === subjectSelect.value);
    const title = titleInput.value.trim();
    const dueDate = dueDateInput.value;
    const marksText = marksInput.value.trim();
    const marks = marksText ? Number(marksText) : null;
    const workMode = workModeSelect.value;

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
      return;
    }
    if (marksText && (!Number.isFinite(marks) || marks < 0 || marks > MAX_TASK_MARKS)) {
      setStatus("Marks must be a number from 0 to 1,000,000.", true);
      marksInput.focus();
      return;
    }
    if (!["Individual", "Group"].includes(workMode)) {
      setStatus("Choose Individual or Group work mode.", true);
      return;
    }

    if (!Array.isArray(space.tasks)) space.tasks = [];
    const id = `tsk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const task = {
      id,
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
      ...(marks === null ? {} : { marks })
    };
    space.tasks.unshift(task);

    app.saveState();
    app.renderAll();
    closeExtractor();
    app.showToast("Task added");
  });
}

const app = window.workspaceApp;
if (!app) {
  throw new Error("PDF task extraction requires the workspace application API.");
}
initializePdfTaskExtractor(app);
