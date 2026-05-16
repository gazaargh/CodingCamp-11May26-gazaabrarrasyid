/**
 * Expense & Budget Visualizer
 * All application logic is wrapped in an IIFE to avoid polluting the global scope.
 * No application-defined properties are added to the window object.
 */
(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Storage Key Constants
  // ---------------------------------------------------------------------------
  const STORAGE_KEY = "expense-tracker-transactions";
  const THEME_KEY = "expense-tracker-theme";

  // ---------------------------------------------------------------------------
  // AppState — single source of truth for in-memory application state
  // Never mutate directly; use dedicated functions to update each field.
  // ---------------------------------------------------------------------------
  const state = {
    transactions: [], // Transaction[]
    theme: "light",   // "light" | "dark"
    sortBy: "date",   // "date" | "amount" | "category"
    activeView: "list" // "list" | "monthly"
  };

  // ---------------------------------------------------------------------------
  // Storage Module
  // Handles all localStorage read/write operations with safe fallbacks.
  // ---------------------------------------------------------------------------

  /**
   * Persist the transactions array to localStorage as a JSON string.
   * Silently logs a warning and allows the app to continue with in-memory
   * state if the write fails (QuotaExceededError, SecurityError, etc.).
   * @param {Transaction[]} transactions
   */
  function saveTransactions(transactions) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    } catch (err) {
      console.warn(
        "[expense-tracker] saveTransactions failed — data will not persist this session.",
        err
      );
    }
  }

  /**
   * Read and validate transactions from localStorage.
   * - Returns [] if the key is absent.
   * - Discards any entry that does not have a numeric `amount`, a non-empty
   *   `name` string, and a parseable ISO 8601 `date`.
   * - If the raw value cannot be parsed as JSON, or if every entry is invalid,
   *   overwrites the corrupted entry with "[]" and returns [].
   * @returns {Transaction[]}
   */
  function loadTransactions() {
    const raw = localStorage.getItem(STORAGE_KEY);

    // Key absent — nothing stored yet
    if (raw === null) {
      return [];
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_err) {
      // Corrupted JSON — reset and return empty
      try {
        localStorage.setItem(STORAGE_KEY, "[]");
      } catch (_writeErr) {
        // Ignore write failure during recovery
      }
      return [];
    }

    // Must be an array
    if (!Array.isArray(parsed)) {
      try {
        localStorage.setItem(STORAGE_KEY, "[]");
      } catch (_writeErr) {
        // Ignore write failure during recovery
      }
      return [];
    }

    /**
     * Validate a single entry against the Transaction schema.
     * Requires:
     *   - amount: finite number
     *   - name:   non-empty string (after trimming)
     *   - date:   parseable ISO 8601 string (Date.parse returns a valid timestamp)
     */
    const valid = parsed.filter(function (entry) {
      if (!entry || typeof entry !== "object") return false;

      const hasNumericAmount =
        typeof entry.amount === "number" && isFinite(entry.amount);

      const hasNonEmptyName =
        typeof entry.name === "string" && entry.name.trim().length > 0;

      const hasParseableDate =
        typeof entry.date === "string" && !isNaN(Date.parse(entry.date));

      return hasNumericAmount && hasNonEmptyName && hasParseableDate;
    });

    // If nothing survived validation, overwrite corrupted data and return []
    if (valid.length === 0) {
      try {
        localStorage.setItem(STORAGE_KEY, "[]");
      } catch (_writeErr) {
        // Ignore write failure during recovery
      }
      return [];
    }

    return valid;
  }

  /**
   * Persist the theme preference to localStorage.
   * Logs a warning on failure; does not throw.
   * @param {string} theme - "light" | "dark"
   */
  function saveTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (err) {
      console.warn(
        "[expense-tracker] saveTheme failed — theme preference will not persist.",
        err
      );
    }
  }

  /**
   * Read the theme preference from localStorage.
   * Returns "light" if the key is absent, empty, null, or any value that is
   * not exactly "light" or "dark".
   * @returns {"light"|"dark"}
   */
  function loadTheme() {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") {
      return stored;
    }
    return "light";
  }

  // ---------------------------------------------------------------------------
  // Transaction Manager
  // Handles creation, deletion, and querying of transactions.
  // ---------------------------------------------------------------------------

  /**
   * Create a new Transaction object without mutating state.
   * @param {string} name - Non-empty trimmed item name
   * @param {number} amount - Finite positive number
   * @param {string} category - One of "Food" | "Transport" | "Fun"
   * @returns {Transaction}
   */
  function createTransaction(name, amount, category) {
    const id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : Date.now().toString();

    return {
      id: id,
      name: name,
      amount: amount,
      category: category,
      date: new Date().toISOString()
    };
  }

  /**
   * Remove the transaction with the given id from state.transactions.
   * If no transaction matches, the array is left unchanged.
   * @param {string} id
   */
  function removeTransaction(id) {
    state.transactions = state.transactions.filter(function (tx) {
      return tx.id !== id;
    });
  }

  /**
   * Compute the sum of all transaction amounts, rounded to 2 decimal places.
   * Returns exactly 0 when the transactions array is empty.
   * @returns {number}
   */
  function getTotalBalance() {
    if (state.transactions.length === 0) {
      return 0;
    }
    const sum = state.transactions.reduce(function (acc, tx) {
      return acc + tx.amount;
    }, 0);
    return Math.round(sum * 100) / 100;
  }

  /**
   * Return a sorted shallow copy of state.transactions without mutating the original.
   * @param {"date"|"amount"|"category"} sortBy
   * @returns {Transaction[]}
   */
  function getSortedTransactions(sortBy) {
    const sorted = [...state.transactions];

    if (sortBy === "amount") {
      // Descending by amount; date descending as tie-break
      sorted.sort(function (a, b) {
        if (b.amount !== a.amount) {
          return b.amount - a.amount;
        }
        return new Date(b.date) - new Date(a.date);
      });
    } else if (sortBy === "category") {
      // Ascending alphabetically by category; date descending as tie-break
      sorted.sort(function (a, b) {
        const catCmp = a.category.localeCompare(b.category);
        if (catCmp !== 0) {
          return catCmp;
        }
        return new Date(b.date) - new Date(a.date);
      });
    } else {
      // Default: "date" — newest first
      sorted.sort(function (a, b) {
        return new Date(b.date) - new Date(a.date);
      });
    }

    return sorted;
  }

  /**
   * Compute the total amount spent per category across all transactions.
   * Always returns an object with all three category keys; missing categories default to 0.
   * @returns {{ Food: number, Transport: number, Fun: number }}
   */
  function getSpendingByCategory() {
    const totals = { Food: 0, Transport: 0, Fun: 0 };

    state.transactions.forEach(function (tx) {
      if (Object.prototype.hasOwnProperty.call(totals, tx.category)) {
        totals[tx.category] += tx.amount;
      }
    });

    return totals;
  }

  /**
   * Return all transactions whose date falls within the given year and 0-indexed month
   * in the user's local timezone.
   * @param {number} year  - Full calendar year (e.g. 2025)
   * @param {number} month - 0-indexed month (0 = January … 11 = December)
   * @returns {Transaction[]}
   */
  function getMonthlyTransactions(year, month) {
    return state.transactions.filter(function (tx) {
      const d = new Date(tx.date);
      return d.getFullYear() === year && d.getMonth() === month;
    });
  }

  // ---------------------------------------------------------------------------
  // Form Controller
  // Manages input form validation, submission, and reset.
  // ---------------------------------------------------------------------------

  /**
   * Insert an inline error message adjacent to the specified field.
   * The error container is identified by the convention "error-{fieldId}".
   * Returns false if the error container element is missing (signals that
   * form submission must be blocked entirely per Requirement 10.6).
   * @param {string} fieldId - The input element's id (e.g. "name", "amount", "category")
   * @param {string} message - Human-readable reason for failure
   * @returns {boolean} true if the error was rendered, false if the container is missing
   */
  function showFieldError(fieldId, message) {
    const errorEl = document.getElementById("error-" + fieldId);
    if (!errorEl) {
      return false;
    }
    errorEl.textContent = message;
    return true;
  }

  /**
   * Remove all existing inline error messages before re-validating.
   * Clears the textContent of every .field-error span in the document.
   */
  function clearFieldErrors() {
    const errorSpans = document.querySelectorAll(".field-error");
    errorSpans.forEach(function (span) {
      span.textContent = "";
    });
  }

  /**
   * Validate all three transaction fields simultaneously.
   * Calls showFieldError for every failing field so all errors appear at once.
   * Returns false immediately (blocking submission) if any error container
   * element is missing from the DOM (Requirement 10.6).
   * @param {string} name     - Trimmed item name
   * @param {string} amount   - Raw amount string from the input
   * @param {string} category - Selected category value
   * @returns {boolean} true only when all three fields pass validation
   */
  function validateForm(name, amount, category) {
    var isValid = true;
    var errorContainerMissing = false;

    // --- Name validation (Requirements 2.6, 10.1) ---
    if (name.length === 0) {
      var nameResult = showFieldError("name", "Item name is required.");
      if (!nameResult) { errorContainerMissing = true; }
      isValid = false;
    } else if (name.length > 100) {
      var nameResult2 = showFieldError("name", "Item name must be 100 characters or fewer.");
      if (!nameResult2) { errorContainerMissing = true; }
      isValid = false;
    }

    // --- Amount validation (Requirements 2.7, 10.2, 11.2) ---
    var parsedAmount = parseFloat(amount);
    var amountValid = true;

    if (amount === "" || amount === null || amount === undefined) {
      amountValid = false;
    } else if (!isFinite(parsedAmount) || isNaN(parsedAmount)) {
      amountValid = false;
    } else if (parsedAmount < 0.01 || parsedAmount > 999999999.99) {
      amountValid = false;
    } else {
      // Enforce up to two decimal places
      var amountStr = String(amount).trim();
      var decimalMatch = amountStr.match(/\.(\d+)$/);
      if (decimalMatch && decimalMatch[1].length > 2) {
        amountValid = false;
      }
    }

    if (!amountValid) {
      var amountResult = showFieldError("amount", "Enter a valid amount between 0.01 and 999,999,999.99 with up to two decimal places.");
      if (!amountResult) { errorContainerMissing = true; }
      isValid = false;
    }

    // --- Category validation (Requirements 2.8, 10.3) ---
    var validCategories = ["Food", "Transport", "Fun"];
    if (validCategories.indexOf(category) === -1) {
      var categoryResult = showFieldError("category", "Please select a valid category (Food, Transport, or Fun).");
      if (!categoryResult) { errorContainerMissing = true; }
      isValid = false;
    }

    // If any error container element was missing, block submission entirely
    // regardless of whether the fields themselves were valid (Requirement 10.6)
    if (errorContainerMissing) {
      return false;
    }

    return isValid;
  }

  /**
   * Clear all form input values and return focus to the name input field.
   * Called after a successful transaction submission.
   */
  function resetForm() {
    var form = document.getElementById("transaction-form");
    if (form) {
      form.reset();
    }
    var nameInput = document.getElementById("input-name");
    if (nameInput) {
      nameInput.focus();
    }
  }

  /**
   * Handle the transaction form's submit event.
   * - Prevents default browser submission
   * - Reads and trims field values
   * - Clears previous field errors
   * - Validates all fields; returns early if invalid
   * - Creates and stores the transaction
   * - Handles localStorage write failures gracefully (non-blocking notification)
   * - Triggers all UI updates and resets the form
   * @param {Event} event - The form submit event
   */
  function handleFormSubmit(event) {
    event.preventDefault();

    var nameInput = document.getElementById("input-name");
    var amountInput = document.getElementById("input-amount");
    var categoryInput = document.getElementById("input-category");

    var name = nameInput ? nameInput.value.trim() : "";
    var amountRaw = amountInput ? amountInput.value.trim() : "";
    var category = categoryInput ? categoryInput.value : "";

    clearFieldErrors();

    var isValid = validateForm(name, amountRaw, category);
    if (!isValid) {
      return;
    }

    // Amount MUST be stored as parseFloat — never the raw string (Requirement 11.2)
    var amount = parseFloat(amountRaw);

    var tx = createTransaction(name, amount, category);
    state.transactions.push(tx);

    // Attempt to persist; on failure retain in memory and show notification
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.transactions));
    } catch (err) {
      console.warn(
        "[expense-tracker] handleFormSubmit: saveTransactions failed — transaction retained in memory only.",
        err
      );
      // Show non-blocking save-error notification; auto-hide after 5 seconds
      var saveNotification = document.getElementById("save-error-notification");
      if (saveNotification) {
        saveNotification.hidden = false;
        setTimeout(function () {
          saveNotification.hidden = true;
        }, 5000);
      }
    }

    // Update all UI sections regardless of storage outcome.
    // Guard with typeof since Renderer functions may not yet be implemented
    // (they are defined later in the IIFE as separate tasks).
    if (typeof renderTransactionList === "function") { renderTransactionList(); }
    if (typeof updateBalanceDisplay === "function") { updateBalanceDisplay(); }
    if (typeof updateChart === "function") { updateChart(); }
    if (typeof renderMonthlySummary === "function") { renderMonthlySummary(); }

    resetForm();
  }

  // ---------------------------------------------------------------------------
  // Renderer
  // Updates the DOM to reflect the current application state.
  // ---------------------------------------------------------------------------

  // Tracks the Chart.js instance so it can be updated in-place rather than
  // destroyed and recreated on every state change (Requirement 5.2).
  let chartInstance = null;

  /**
   * Re-render the transaction list using the current sort order.
   * Uses textContent exclusively — never innerHTML — to prevent XSS (Req 11.1).
   * Shows #empty-list-message when the list is empty; hides it otherwise.
   * Requirements: 4.1, 4.2, 4.4, 7.2, 11.1
   */
  function renderTransactionList() {
    var listEl = document.getElementById("transaction-list");
    var emptyMsg = document.getElementById("empty-list-message");

    if (!listEl) return;

    // Remove all existing transaction items (leave the empty-state paragraph
    // in place so we can show/hide it without re-creating it).
    var children = listEl.querySelectorAll(".transaction-item");
    children.forEach(function (child) {
      listEl.removeChild(child);
    });

    var sorted = getSortedTransactions(state.sortBy);

    if (sorted.length === 0) {
      // Show empty state
      if (emptyMsg) emptyMsg.hidden = false;
      return;
    }

    // Hide empty state when there are transactions
    if (emptyMsg) emptyMsg.hidden = true;

    sorted.forEach(function (tx) {
      // Wrapper div
      var item = document.createElement("div");
      item.className = "transaction-item";

      // Name span
      var nameSpan = document.createElement("span");
      nameSpan.className = "transaction-name";
      nameSpan.textContent = tx.name; // textContent — safe, no XSS

      // Amount span
      var amountSpan = document.createElement("span");
      amountSpan.className = "transaction-amount";
      amountSpan.textContent = "$" + tx.amount.toFixed(2);

      // Category span — also set data-category for CSS colour hooks
      var categorySpan = document.createElement("span");
      categorySpan.className = "transaction-category";
      categorySpan.setAttribute("data-category", tx.category);
      categorySpan.textContent = tx.category; // textContent — safe, no XSS

      // Date span
      var dateSpan = document.createElement("span");
      dateSpan.className = "transaction-date";
      dateSpan.textContent = new Date(tx.date).toLocaleDateString();

      // Delete button — carries the transaction id as a data attribute
      var deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn-delete";
      deleteBtn.setAttribute("data-id", tx.id);
      deleteBtn.textContent = "Delete";
      deleteBtn.setAttribute("aria-label", "Delete transaction: " + tx.name);

      item.appendChild(nameSpan);
      item.appendChild(amountSpan);
      item.appendChild(categorySpan);
      item.appendChild(dateSpan);
      item.appendChild(deleteBtn);

      listEl.appendChild(item);
    });
  }

  /**
   * Update the balance figure shown in the page header.
   * Displays "$0.00" when the transaction list is empty (Req 4.4).
   * Requirements: 4.1, 4.2, 4.4
   */
  function updateBalanceDisplay() {
    var balanceEl = document.getElementById("balance-display");
    if (!balanceEl) return;

    var balance = getTotalBalance();
    balanceEl.textContent = "$" + balance.toFixed(2);
  }

  /**
   * Create or update the Chart.js pie chart.
   * - Checks for Chart.js availability before any chart operation.
   * - On first call: creates the chart instance on #spending-chart.
   * - On subsequent calls: updates data in-place and calls chart.update().
   * - Shows #chart-fallback with "No spending data" when all totals are zero
   *   (i.e., no transactions exist at all).
   * - Shows #chart-fallback with "Chart unavailable" if Chart.js is missing.
   * Requirements: 5.1, 5.2, 5.3, 5.4, 5.6, 13.5
   */
  function updateChart() {
    var fallbackEl = document.getElementById("chart-fallback");
    var canvasEl = document.getElementById("spending-chart");

    // Guard: Chart.js unavailable (CDN failed to load)
    if (typeof Chart === "undefined") {
      if (fallbackEl) {
        fallbackEl.textContent = "Chart unavailable";
        fallbackEl.hidden = false;
      }
      if (canvasEl) canvasEl.hidden = true;
      return;
    }

    var totals = getSpendingByCategory(); // { Food, Transport, Fun }
    var allZero = totals.Food === 0 && totals.Transport === 0 && totals.Fun === 0;

    // No transactions at all — show "No spending data"
    if (allZero) {
      if (fallbackEl) {
        fallbackEl.textContent = "No spending data";
        fallbackEl.hidden = false;
      }
      if (canvasEl) canvasEl.hidden = true;
      // Destroy any existing chart instance so it doesn't linger
      if (chartInstance) {
        chartInstance.destroy();
        chartInstance = null;
      }
      return;
    }

    // There is at least one non-zero category — show the canvas, hide fallback
    if (fallbackEl) fallbackEl.hidden = true;
    if (canvasEl) canvasEl.hidden = false;

    // Build label/data arrays, omitting zero-value categories (Req 5.6)
    var labels = [];
    var data = [];
    var backgroundColors = [];
    var colorMap = {
      Food: "#16a34a",
      Transport: "#2563eb",
      Fun: "#9333ea"
    };

    ["Food", "Transport", "Fun"].forEach(function (cat) {
      if (totals[cat] > 0) {
        labels.push(cat);
        data.push(totals[cat]);
        backgroundColors.push(colorMap[cat]);
      }
    });

    if (!chartInstance) {
      // First call — create the chart instance
      var ctx = canvasEl.getContext("2d");
      chartInstance = new Chart(ctx, {
        type: "pie",
        data: {
          labels: labels,
          datasets: [
            {
              data: data,
              backgroundColor: backgroundColors,
              borderWidth: 2
            }
          ]
        },
        options: {
          responsive: true,
          plugins: {
            legend: {
              position: "bottom"
            }
          }
        }
      });
    } else {
      // Subsequent calls — update in-place, never destroy/recreate (Req 5.2)
      chartInstance.data.labels = labels;
      chartInstance.data.datasets[0].data = data;
      chartInstance.data.datasets[0].backgroundColor = backgroundColors;
      chartInstance.update();
    }
  }

  /**
   * Build the monthly summary table for the current calendar month.
   * - Omits categories with zero total for the current month (Req 8.7).
   * - Shows #empty-monthly-message and hides the table when no transactions
   *   exist for the current month (Req 8.6).
   * - Updates #monthly-grand-total with the formatted grand total (Req 8.3).
   * Requirements: 8.2, 8.3, 8.4, 8.6, 8.7
   */
  function renderMonthlySummary() {
    var now = new Date();
    var year = now.getFullYear();
    var month = now.getMonth(); // 0-indexed

    var monthly = getMonthlyTransactions(year, month);

    var tableEl = document.getElementById("monthly-summary-table");
    var emptyMsg = document.getElementById("empty-monthly-message");
    var tbodyEl = document.getElementById("monthly-summary-body");
    var grandTotalEl = document.getElementById("monthly-grand-total");

    if (!tableEl || !tbodyEl) return;

    // Clear existing rows
    while (tbodyEl.firstChild) {
      tbodyEl.removeChild(tbodyEl.firstChild);
    }

    if (monthly.length === 0) {
      // No transactions this month — show empty state, hide table
      if (emptyMsg) emptyMsg.hidden = false;
      tableEl.hidden = true;
      if (grandTotalEl) grandTotalEl.textContent = "$0.00";
      return;
    }

    // Compute per-category totals and grand total
    var totals = { Food: 0, Transport: 0, Fun: 0 };
    var grandTotal = 0;

    monthly.forEach(function (tx) {
      if (Object.prototype.hasOwnProperty.call(totals, tx.category)) {
        totals[tx.category] += tx.amount;
        grandTotal += tx.amount;
      }
    });

    // Build table rows — omit categories with zero total (Req 8.7)
    ["Food", "Transport", "Fun"].forEach(function (cat) {
      if (totals[cat] > 0) {
        var row = document.createElement("tr");

        var thCell = document.createElement("th");
        thCell.scope = "row";
        thCell.textContent = cat; // textContent — safe

        var tdCell = document.createElement("td");
        tdCell.textContent = "$" + totals[cat].toFixed(2);

        row.appendChild(thCell);
        row.appendChild(tdCell);
        tbodyEl.appendChild(row);
      }
    });

    // Update grand total cell
    if (grandTotalEl) {
      grandTotalEl.textContent = "$" + grandTotal.toFixed(2);
    }

    // Show table, hide empty message
    if (emptyMsg) emptyMsg.hidden = true;
    tableEl.hidden = false;
  }

  /**
   * Apply the given theme to <body> by swapping CSS classes.
   * Removes both "theme-light" and "theme-dark" before adding the new one.
   * If the CSS class update fails, the theme state change is NOT rolled back
   * (Requirement 6.2).
   * @param {"light"|"dark"} theme
   * Requirements: 1.4, 6.2
   */
  function applyTheme(theme) {
    try {
      document.body.classList.remove("theme-light", "theme-dark");
      document.body.classList.add("theme-" + theme);
    } catch (err) {
      // CSS class update failed — proceed without rolling back (Req 6.2)
      console.warn("[expense-tracker] applyTheme: class update failed.", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Event Handlers
  // Wires all user interactions to the appropriate logic.
  // ---------------------------------------------------------------------------

  /**
   * Attach all event listeners for user interactions.
   * Called once during initApp, after the DOM is ready.
   * Requirements: 3.1, 3.3, 3.4, 6.1, 6.3, 7.1, 7.2, 8.1
   */
  function initEventListeners() {
    // ------------------------------------------------------------------
    // Form submit — add transaction
    // ------------------------------------------------------------------
    var form = document.getElementById("transaction-form");
    if (form) {
      form.addEventListener("submit", handleFormSubmit);
    }

    // ------------------------------------------------------------------
    // Transaction list — event delegation for delete buttons
    // ------------------------------------------------------------------
    var listContainer = document.getElementById("transaction-list");
    if (listContainer) {
      listContainer.addEventListener("click", function (event) {
        // Walk up from the click target to find a delete button with data-id
        var target = event.target;
        while (target && target !== listContainer) {
          if (
            target.classList.contains("btn-delete") &&
            target.hasAttribute("data-id")
          ) {
            var id = target.getAttribute("data-id");
            if (window.confirm("Delete this transaction?")) {
              removeTransaction(id);

              // Persist the updated list; show notification on failure
              try {
                saveTransactions(state.transactions);
              } catch (err) {
                console.warn(
                  "[expense-tracker] initEventListeners: saveTransactions failed after delete.",
                  err
                );
                var saveNotification = document.getElementById("save-error-notification");
                if (saveNotification) {
                  saveNotification.hidden = false;
                  setTimeout(function () {
                    saveNotification.hidden = true;
                  }, 5000);
                }
              }

              // Update each UI section independently so one failure
              // does not prevent the others from updating (Req 3.4)
              try { renderTransactionList(); } catch (e) {
                console.warn("[expense-tracker] renderTransactionList failed after delete.", e);
              }
              try { updateBalanceDisplay(); } catch (e) {
                console.warn("[expense-tracker] updateBalanceDisplay failed after delete.", e);
              }
              try { updateChart(); } catch (e) {
                console.warn("[expense-tracker] updateChart failed after delete.", e);
              }
              try { renderMonthlySummary(); } catch (e) {
                console.warn("[expense-tracker] renderMonthlySummary failed after delete.", e);
              }
            }
            return; // handled — stop walking
          }
          target = target.parentElement;
        }
      });
    }

    // ------------------------------------------------------------------
    // Sort select — re-render list on change
    // ------------------------------------------------------------------
    var sortSelect = document.getElementById("sort-select");
    if (sortSelect) {
      sortSelect.addEventListener("change", function () {
        state.sortBy = sortSelect.value;
        renderTransactionList();
      });
    }

    // ------------------------------------------------------------------
    // Theme toggle — switch between light and dark
    // ------------------------------------------------------------------
    var themeToggle = document.getElementById("theme-toggle");
    if (themeToggle) {
      themeToggle.addEventListener("click", function () {
        state.theme = state.theme === "light" ? "dark" : "light";
        saveTheme(state.theme);
        applyTheme(state.theme);
      });
    }

    // ------------------------------------------------------------------
    // View-switch tabs — List and Monthly Summary
    // ------------------------------------------------------------------
    var tabList = document.getElementById("tab-list");
    var tabMonthly = document.getElementById("tab-monthly");
    var panelList = document.getElementById("panel-list");
    var panelMonthly = document.getElementById("panel-monthly");

    function activateTab(view) {
      state.activeView = view;

      if (view === "list") {
        // Show list panel, hide monthly panel
        if (panelList) { panelList.hidden = false; panelList.classList.add("panel--active"); panelList.classList.remove("panel--hidden"); }
        if (panelMonthly) { panelMonthly.hidden = true; panelMonthly.classList.remove("panel--active"); panelMonthly.classList.add("panel--hidden"); }
        // Update aria-selected on tabs
        if (tabList) tabList.setAttribute("aria-selected", "true");
        if (tabMonthly) tabMonthly.setAttribute("aria-selected", "false");
      } else {
        // Show monthly panel, hide list panel
        if (panelMonthly) { panelMonthly.hidden = false; panelMonthly.classList.add("panel--active"); panelMonthly.classList.remove("panel--hidden"); }
        if (panelList) { panelList.hidden = true; panelList.classList.remove("panel--active"); panelList.classList.add("panel--hidden"); }
        // Update aria-selected on tabs
        if (tabMonthly) tabMonthly.setAttribute("aria-selected", "true");
        if (tabList) tabList.setAttribute("aria-selected", "false");
      }
    }

    if (tabList) {
      tabList.addEventListener("click", function () {
        activateTab("list");
      });
    }

    if (tabMonthly) {
      tabMonthly.addEventListener("click", function () {
        activateTab("monthly");
      });
    }
  }

  // ---------------------------------------------------------------------------
  // App Initialization
  // Entry point — called once on DOMContentLoaded.
  // ---------------------------------------------------------------------------

  /**
   * Bootstrap the application.
   * - Loads persisted data and preferences from localStorage.
   * - Applies the saved theme before any content is painted.
   * - Renders all UI sections so the page is fully populated before the
   *   user can interact with any control.
   * - Wires all event listeners.
   * - Checks localStorage availability and shows a notification if unavailable.
   * Requirements: 1.1, 1.2, 1.3, 1.4, 9.5, 9.6
   */
  function initApp() {
    // Load persisted transactions and theme
    state.transactions = loadTransactions();
    state.theme = loadTheme();

    // Apply theme before any content is painted (Req 1.4)
    applyTheme(state.theme);

    // Render all UI sections before user interaction (Req 1.3)
    renderTransactionList();
    updateBalanceDisplay();
    updateChart();
    renderMonthlySummary();

    // Wire all event listeners
    initEventListeners();

    // ------------------------------------------------------------------
    // Wire dismiss buttons on both notifications
    // ------------------------------------------------------------------
    var storageNotification = document.getElementById("storage-notification");
    var saveErrorNotification = document.getElementById("save-error-notification");

    if (storageNotification) {
      var storageNotificationDismiss = storageNotification.querySelector(".notification-dismiss");
      if (storageNotificationDismiss) {
        storageNotificationDismiss.addEventListener("click", function () {
          storageNotification.hidden = true;
        });
      }
    }

    if (saveErrorNotification) {
      var saveErrorDismiss = saveErrorNotification.querySelector(".notification-dismiss");
      if (saveErrorDismiss) {
        saveErrorDismiss.addEventListener("click", function () {
          saveErrorNotification.hidden = true;
        });
      }
    }

    // ------------------------------------------------------------------
    // Check localStorage availability (Req 9.5, 9.6)
    // ------------------------------------------------------------------
    var storageAvailable = true;
    try {
      localStorage.setItem("__test__", "1");
      localStorage.removeItem("__test__");
    } catch (err) {
      storageAvailable = false;
    }

    if (!storageAvailable && storageNotification) {
      storageNotification.hidden = false;
    }
  }

  document.addEventListener("DOMContentLoaded", initApp);
})();
