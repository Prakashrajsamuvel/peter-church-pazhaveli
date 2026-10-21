
import { auth, db } from "./firebase-config.js";

import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";


import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  addDoc,
  updateDoc,
  deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";


const $ = (id) => document.getElementById(id);

const loginPanel = $("loginPanel");
const dashboard = $("dashboard");
const loginMessage = $("loginMessage");
const status = $("status");

let currentUser = null;
let currentRole = null;
let families = [];
let members = [];

function setStatus(text) {
  status.textContent = text;
}

function showError(error, context) {
  console.error(context, error);

  if (error.code === "permission-denied") {
    setStatus("Permission denied. Check the user's role and Firestore rules.");
  } else if (error.code === "unavailable") {
    setStatus("Firebase is temporarily unavailable. Please try again.");
  } else {
    setStatus(context + " Please check your entries and Firebase setup.");
  }
}

function canManage() {
  return currentRole === "admin" || currentRole === "treasurer";
}

function isAdmin() {
  return currentRole === "admin";
}

function addActionButton(parent, label, onClick, className = "secondary") {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.className = className;
  button.addEventListener("click", onClick);
  parent.appendChild(button);
  return button;
}

function askValue(label, currentValue, type = "text") {
  const answer = window.prompt(label, currentValue ?? "");
  if (answer === null) return null;
  return answer.trim();
}

async function confirmDelete(kind, id, collectionName, reload) {
  if (!isAdmin()) {
    setStatus("Only the Admin can delete records.");
    return;
  }
  if (collectionName === "families" &&
      members.some((member) => member.familyNumber === id)) {
    setStatus("This family still has registered members. Move or delete those members first.");
    return;
  }
  if (!window.confirm(`Delete ${kind} "${id}" permanently? This cannot be undone.`)) return;
  try {
    await deleteDoc(doc(db, collectionName, id));
    setStatus(`${kind} deleted.`);
    await reload();
  } catch (error) {
    showError(error, `Could not delete ${kind.toLowerCase()}.`);
  }
}

function safeId(value) {
  const id = value.trim().toUpperCase();

  if (!/^[A-Z0-9_-]{1,30}$/.test(id)) {
    throw new Error(
      "Use letters, numbers, hyphens, or underscores for the record number."
    );
  }

  return id;
}

function addText(parent, tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;

  if (className) element.className = className;

  parent.appendChild(element);
  return element;
}

function clearList(id) {
  $(id).replaceChildren();
}

function recordLine(parent, label, value) {
  if (value) {
    addText(parent, "p", `${label}: ${value}`);
  }
}

function formatDate(value) {
  if (!value) return "";
  const parts = value.split("-");
  return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : value;
}

// Sign-in
$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  loginMessage.textContent = "Signing in…";

  try {
    await signInWithEmailAndPassword(
      auth,
      $("email").value.trim(),
      $("password").value
    );

    $("password").value = "";
  } catch (error) {
    console.error(error);
    loginMessage.textContent =
      "Sign-in failed. Check your credentials and Firebase settings.";
  }
});

// Sign-out
$("signOutBtn").addEventListener("click", async () => {
  try {
    await signOut(auth);
  } catch (error) {
    showError(error, "Sign-out failed.");
  }
});

// Check the Firebase user's assigned role
onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  currentRole = null;

  if (!user) {
    loginPanel.hidden = false;
    dashboard.hidden = true;
    $("signOutBtn").hidden = true;
    $("password").value = "";
    return;
  }

  try {
    const profileRef = doc(db, "users", user.uid);
    const profileSnap = await getDoc(profileRef);

    if (!profileSnap.exists()) {
      await signOut(auth);
      loginMessage.textContent =
        "This account has not been authorized for church administration.";
      return;
    }

    const profile = profileSnap.data();

    if (
      profile.active !== true ||
      !["admin", "treasurer", "committee"].includes(profile.role)
    ) {
      await signOut(auth);
      loginMessage.textContent =
        "This account is not authorized for the admin panel.";
      return;
    }

    currentRole = profile.role;

    loginPanel.hidden = true;
    dashboard.hidden = false;
    $("signOutBtn").hidden = false;
    $("userInfo").textContent = user.email || "Authorized user";
    $("roleTag").textContent = currentRole.toUpperCase();

    // Committee members can view records but cannot register them.
    $("familyForm").hidden = !canManage();
    $("memberForm").hidden = !canManage();
    $("transactionForm").hidden = !canManage();

    await loadFamilies();
    await loadMembers();
    await loadTransactions();

    setStatus("Church records loaded.");
  } catch (error) {
    showError(error, "Unable to load your authorized profile.");
  }
});

// Dashboard tabs
document.querySelectorAll("[data-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((section) => {
      section.hidden = section.id !== button.dataset.tab;
    });
  });
});

// Create a family. Document ID = Family Number.
$("familyForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!canManage() || !currentUser) return;

  const button = $("saveFamilyBtn");
  button.disabled = true;

  try {
    const familyNumber = safeId($("familyNumber").value);
    const familyData = {
      familyNumber,
      familyName: $("familyName").value.trim(),
      familyHead: $("familyHead").value.trim(),
      phone: $("familyPhone").value.trim(),
      address: $("familyAddress").value.trim(),
      createdBy: currentUser.uid,
      createdAt: serverTimestamp()
    };

    const ref = doc(db, "families", familyNumber);

    await runTransaction(db, async (transaction) => {
      const existing = await transaction.get(ref);

      if (existing.exists()) {
        throw new Error("This Family Number already exists.");
      }

      transaction.set(ref, familyData);
    });

    $("familyForm").reset();
    setStatus("Family saved successfully.");
    await loadFamilies();
  } catch (error) {
    if (error.message?.includes("already exists")) {
      setStatus(error.message);
    } else if (error.message?.includes("letters, numbers")) {
      setStatus(error.message);
    } else {
      showError(error, "Could not save family.");
    }
  } finally {
    button.disabled = false;
  }
});

// Create a member. Document ID = Member Number.
$("memberForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!canManage() || !currentUser) return;

  const button = $("saveMemberBtn");
  button.disabled = true;

  try {
    const memberNumber = safeId($("memberNumber").value);
    const familyNumber = $("memberFamily").value;

    if (!familyNumber) {
      throw new Error("Please select a family.");
    }

    const familyRef = doc(db, "families", familyNumber);
    const memberRef = doc(db, "members", memberNumber);

    const memberData = {
      memberNumber,
      familyNumber,
      memberName: $("memberName").value.trim(),
      phone: $("memberPhone").value.trim(),
      address: $("memberAddress").value.trim(),
      baptismDate: $("baptismDate").value,
      firstCommunionDate: $("communionDate").value,
      birthdayDate: $("birthdayDate").value,
      weddingDate: $("weddingDate").value,
      status: $("memberStatus").value,
      createdBy: currentUser.uid,
      createdAt: serverTimestamp()
    };

    if (!memberData.memberName) {
      throw new Error("Member name is required.");
    }

    await runTransaction(db, async (transaction) => {
      const familySnap = await transaction.get(familyRef);
      const memberSnap = await transaction.get(memberRef);

      if (!familySnap.exists()) {
        throw new Error("The selected family does not exist.");
      }

      if (memberSnap.exists()) {
        throw new Error("This Member Number already exists.");
      }

      transaction.set(memberRef, memberData);
    });

    $("memberForm").reset();
    setStatus("Member saved successfully.");
    await loadFamilies();
    await loadMembers();
  } catch (error) {
    if (
      error.message?.includes("already exists") ||
      error.message?.includes("does not exist") ||
      error.message?.includes("required") ||
      error.message?.includes("letters, numbers")
    ) {
      setStatus(error.message);
    } else {
      showError(error, "Could not save member.");
    }
  } finally {
    button.disabled = false;
  }
});

// Load and display family records
async function loadFamilies() {
  const snapshot = await getDocs(collection(db, "families"));

  families = snapshot.docs.map((item) => item.data());
  families.sort((a, b) =>
    (a.familyNumber || "").localeCompare(b.familyNumber || "")
  );

  renderFamilies();
  renderFamilyOptions();
  updateDashboardCounts();
}

function renderFamilies() {
  clearList("familyList");

  const query = $("familySearch").value.trim().toLowerCase();

  const filtered = families.filter((family) => {
    const searchable = [
      family.familyNumber,
      family.familyName,
      family.familyHead,
      family.phone,
      family.address
    ].join(" ").toLowerCase();

    return searchable.includes(query);
  });

  if (!filtered.length) {
    addText($("familyList"), "p", "No matching families found.");
    return;
  }

  for (const family of filtered) {
    const card = document.createElement("article");
    card.className = "record";

    addText(card, "h3", `Family ${family.familyNumber}`);
    recordLine(card, "Family Name", family.familyName);
    recordLine(card, "Family Head", family.familyHead);
    recordLine(card, "Phone", family.phone);
    recordLine(card, "Address", family.address);

    const familyMembers = members.filter(
      (member) => member.familyNumber === family.familyNumber
    );

    addText(
      card,
      "p",
      `Registered members: ${familyMembers.length}`,
      "meta"
    );

    if (canManage()) {
      addActionButton(card, "Edit", () => editFamily(family));
    }
    if (isAdmin()) {
      addActionButton(card, "Delete", () =>
        confirmDelete("family", family.familyNumber, "families", async () => {
          await loadFamilies();
          await loadMembers();
        }), "danger");
    }
    $("familyList").appendChild(card);
  }
}

async function editFamily(family) {
  if (!canManage()) return;
  const familyName = askValue("Family name:", family.familyName || "");
  if (familyName === null) return;
  const familyHead = askValue("Family head:", family.familyHead || "");
  if (familyHead === null) return;
  const phone = askValue("Phone:", family.phone || "");
  if (phone === null) return;
  const address = askValue("Address:", family.address || "");
  if (address === null) return;
  try {
    await updateDoc(doc(db, "families", family.familyNumber), {
      familyName, familyHead, phone, address,
      updatedBy: currentUser.uid,
      updatedAt: serverTimestamp()
    });
    setStatus("Family updated successfully.");
    await loadFamilies();
  } catch (error) {
    showError(error, "Could not update family.");
  }
}

function renderFamilyOptions() {
  const memberFamily = $("memberFamily");
  const filter = $("memberFilterFamily");
  const previousMember = memberFamily.value;
  const previousFilter = filter.value;

  memberFamily.replaceChildren();
  filter.replaceChildren();

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select a family";
  memberFamily.appendChild(placeholder);

  const allOption = document.createElement("option");
  allOption.value = "";
  allOption.textContent = "All families";
  filter.appendChild(allOption);

  for (const family of families) {
    const option = document.createElement("option");
    option.value = family.familyNumber;
    option.textContent =
      `${family.familyNumber} — ${family.familyHead || family.familyName || ""}`;
    memberFamily.appendChild(option);

    const filterOption = document.createElement("option");
    filterOption.value = family.familyNumber;
    filterOption.textContent = `${family.familyNumber}`;
    filter.appendChild(filterOption);
  }

  if (families.some((f) => f.familyNumber === previousMember)) {
    memberFamily.value = previousMember;
  }

  if (families.some((f) => f.familyNumber === previousFilter)) {
    filter.value = previousFilter;
  }
}

// Load and display member records
async function loadMembers() {
  const snapshot = await getDocs(collection(db, "members"));

  members = snapshot.docs.map((item) => item.data());
  members.sort((a, b) =>
    (a.memberNumber || "").localeCompare(b.memberNumber || "")
  );

  renderFamilies();
  renderMembers();
  updateDashboardCounts();
}

function renderMembers() {
  clearList("memberList");

  const query = $("memberSearch").value.trim().toLowerCase();
  const familyFilter = $("memberFilterFamily").value;

  const filtered = members.filter((member) => {
    const searchable = [
      member.memberNumber,
      member.familyNumber,
      member.memberName,
      member.phone,
      member.address
    ].join(" ").toLowerCase();

    return searchable.includes(query) &&
      (!familyFilter || member.familyNumber === familyFilter);
  });

  if (!filtered.length) {
    addText($("memberList"), "p", "No matching members found.");
    return;
  }

  for (const member of filtered) {
    const card = document.createElement("article");
    card.className = "record";

    addText(card, "h3", member.memberName || "Unnamed member");
    addText(
      card,
      "p",
      `Member No: ${member.memberNumber} · Family No: ${member.familyNumber}`
    );

    recordLine(card, "Phone", member.phone);
    recordLine(card, "Address", member.address);
    recordLine(card, "Baptism Date", formatDate(member.baptismDate));
    recordLine(
      card,
      "First Communion Date",
      formatDate(member.firstCommunionDate)
    );
    recordLine(card, "Birthday", formatDate(member.birthdayDate));
    recordLine(card, "Wedding Date", formatDate(member.weddingDate));

    addText(card, "p", `Status: ${member.status || "active"}`, "meta");

    if (canManage()) {
      addActionButton(card, "Edit", () => editMember(member));
    }
    if (isAdmin()) {
      addActionButton(card, "Delete", () =>
        confirmDelete("member", member.memberNumber, "members", async () => {
          await loadMembers();
          await loadFamilies();
        }), "danger");
    }
    $("memberList").appendChild(card);
  }
}

async function editMember(member) {
  if (!canManage()) return;
  const memberName = askValue("Member name:", member.memberName || "");
  if (memberName === null) return;
  const familyNumberInput = askValue("Family number (must already exist):", member.familyNumber || "");
  if (familyNumberInput === null) return;
  const familyNumber = safeId(familyNumberInput);
  if (!families.some((family) => family.familyNumber === familyNumber)) {
    setStatus("That family number does not exist. No changes saved.");
    return;
  }
  const phone = askValue("Phone:", member.phone || "");
  if (phone === null) return;
  const address = askValue("Address:", member.address || "");
  if (address === null) return;
  const baptismDate = askValue("Baptism date (YYYY-MM-DD):", member.baptismDate || "");
  if (baptismDate === null) return;
  const firstCommunionDate = askValue("First Communion date (YYYY-MM-DD):", member.firstCommunionDate || "");
  if (firstCommunionDate === null) return;
  const birthdayDate = askValue("Birthday (YYYY-MM-DD):", member.birthdayDate || "");
  if (birthdayDate === null) return;
  const weddingDate = askValue("Wedding date (YYYY-MM-DD):", member.weddingDate || "");
  if (weddingDate === null) return;
  const statusValue = askValue("Status (active/inactive):", member.status || "active");
  if (statusValue === null) return;
  if (!memberName) {
    setStatus("Member name is required. No changes saved.");
    return;
  }
  if (!["active", "inactive"].includes(statusValue.toLowerCase())) {
    setStatus("Status must be active or inactive. No changes saved.");
    return;
  }
  try {
    await updateDoc(doc(db, "members", member.memberNumber), {
      familyNumber, memberName, phone, address, baptismDate,
      firstCommunionDate, birthdayDate, weddingDate,
      status: statusValue.toLowerCase(),
      updatedBy: currentUser.uid,
      updatedAt: serverTimestamp()
    });
    setStatus("Member updated successfully.");
    await loadFamilies();
    await loadMembers();
  } catch (error) {
    showError(error, "Could not update member.");
  }
}

$("familySearch").addEventListener("input", renderFamilies);
$("memberSearch").addEventListener("input", renderMembers);
$("memberFilterFamily").addEventListener("change", renderMembers);


// Sunday income and paid expenses
const incomeCategories = [
  "1st காணிக்கை", "2nd காணிக்கை", "FWO",
  "தோதிரகாணிக்கை", "Other Income"
];
const expenseCategories = [
  "Church Maintenance", "Electricity", "Water", "Worship Expenses",
  "Pastor / Staff Expenses", "Charity", "Stationery", "Other Expense"
];

function updateTransactionCategories() {
  const typeInput = $("transactionType");
  const select = $("transactionCategory");
  if (!typeInput || !select) return;
  const categories = typeInput.value === "income" ? incomeCategories : expenseCategories;
  select.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select category";
  select.appendChild(placeholder);
  for (const category of categories) {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    select.appendChild(option);
  }
  if ($("otherCategory")) $("otherCategory").value = "";
}

function rupees(value) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value);
}


/* Dashboard summary cards */
function updateDashboardCounts() {
  const familyCount = $("dashboardFamilyCount");
  const memberCount = $("dashboardMemberCount");

  if (familyCount) familyCount.textContent = String(families.length);
  if (memberCount) memberCount.textContent = String(members.length);
}

function updateDashboardMonthlyTotals(transactions) {
  const incomeElement = $("dashboardMonthlyIncome");
  const expensesElement = $("dashboardMonthlyExpenses");

  const now = new Date();
  const currentMonth =
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  let monthlyIncome = 0;
  let monthlyExpenses = 0;

  for (const transaction of transactions) {
    if (!(transaction.date || "").startsWith(currentMonth)) continue;

    const amount = Number(transaction.amount) || 0;
    if (transaction.type === "income") monthlyIncome += amount;
    if (transaction.type === "expense") monthlyExpenses += amount;
  }

  if (incomeElement) incomeElement.textContent = rupees(monthlyIncome);
  if (expensesElement) expensesElement.textContent = rupees(monthlyExpenses);
}

function transactionMatchesDates(transaction) {
  const from = $("reportFrom")?.value || "";
  const to = $("reportTo")?.value || "";
  if (from && (transaction.date || "") < from) return false;
  if (to && (transaction.date || "") > to) return false;
  return true;
}

async function loadTransactions() {
  if (!$("transactionList")) return;
  const snapshot = await getDocs(collection(db, "transactions"));
  const transactions = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  allTransactionsForExport = [...transactions];
  updateDashboardMonthlyTotals(transactions);
  transactions.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  renderTransactions(transactions);
}

function csvEscape(value) {
  const text = String(value ?? "");
  // Prevent spreadsheet formula injection for values beginning with formula characters.
  const safeText = /^[\s]*[=+\-@]/.test(text) ? "'" + text : text;
  return '"' + safeText.replace(/"/g, '""') + '"';
}

function exportTransactionsCSV() {
  const filtered = allTransactionsForExport.filter(transactionMatchesDates);
  if (!filtered.length) {
    setStatus("No transactions to export for the selected date range.");
    return;
  }

  const rows = [
    ["Date", "Type", "Category", "Description", "Account", "Amount (INR)"],
    ...filtered.map(transaction => [
      transaction.date || "",
      transaction.type === "income" ? "Income" : "Expense",
      transaction.category || "",
      transaction.description || "",
      transaction.account || "Bank",
      Number(transaction.amount) || 0
    ])
  ];

  const csv = "\uFEFF" + rows.map(row => row.map(csvEscape).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const from = $("reportFrom")?.value || "start";
  const to = $("reportTo")?.value || "end";
  link.href = url;
  link.download = `church-transactions-${from}-to-${to}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  setStatus(`Exported ${filtered.length} transaction(s) to CSV.`);
}

let allTransactionsForExport = [];

function renderTransactions(allTransactions) {
  if (!$("transactionList")) return;
  clearList("transactionList");
  const transactions = allTransactions.filter(transactionMatchesDates);
  let income = 0;
  let expenses = 0;
  for (const transaction of transactions) {
    const amount = Number(transaction.amount) || 0;
    if (transaction.type === "income") income += amount;
    if (transaction.type === "expense") expenses += amount;
  }
  if ($("totalIncome")) $("totalIncome").textContent = rupees(income);
  if ($("totalExpenses")) $("totalExpenses").textContent = rupees(expenses);
  if ($("netBalance")) $("netBalance").textContent = rupees(income - expenses);

  if (!transactions.length) {
    addText($("transactionList"), "p", "No transactions found for this date range.");
    return;
  }
  for (const transaction of transactions) {
    const card = document.createElement("article");
    card.className = "record";
    addText(card, "h3", transaction.type === "income" ? "Income" : "Paid Expense");
    recordLine(card, "Date", formatDate(transaction.date));
    recordLine(card, "Category", transaction.category);
    recordLine(card, "Description", transaction.description);
    recordLine(card, "Account", transaction.account || "Bank");
    addText(card, "p", rupees(Number(transaction.amount) || 0), "meta");
    if (canManage()) {
      addActionButton(card, "Edit", () => editTransaction(transaction));
    }
    if (isAdmin()) {
      addActionButton(card, "Delete", () =>
        confirmDelete("transaction", transaction.id, "transactions", loadTransactions), "danger");
    }
    $("transactionList").appendChild(card);
  }
}

async function editTransaction(transaction) {
  if (!canManage()) return;
  const date = askValue("Transaction date (YYYY-MM-DD):", transaction.date || "");
  if (date === null) return;
  const type = askValue("Type (income/expense):", transaction.type || "income");
  if (type === null) return;
  if (!["income", "expense"].includes(type.toLowerCase())) {
    setStatus("Type must be income or expense. No changes saved.");
    return;
  }
  const category = askValue("Category:", transaction.category || "");
  if (category === null) return;
  const description = askValue("Description / notes:", transaction.description || "");
  if (description === null) return;
  const amountText = askValue("Amount (₹):", String(transaction.amount ?? ""));
  if (amountText === null) return;
  const amount = Number(amountText);
  if (!date || !category || !description || !Number.isFinite(amount) || amount <= 0) {
    setStatus("Date, category, description and a positive amount are required. No changes saved.");
    return;
  }
  try {
    await updateDoc(doc(db, "transactions", transaction.id), {
      date, type: type.toLowerCase(), category, description, amount,
      updatedBy: currentUser.uid,
      updatedAt: serverTimestamp()
    });
    setStatus("Transaction updated successfully.");
    await loadTransactions();
  } catch (error) {
    showError(error, "Could not update transaction.");
  }
}

if ($("transactionType")) {
  $("transactionType").addEventListener("change", updateTransactionCategories);
  updateTransactionCategories();
}

if ($("transactionForm")) {
  $("transactionForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!currentUser || !canManage()) {
      setStatus("You do not have permission to record transactions.");
      return;
    }
    const button = $("saveTransactionBtn");
    button.disabled = true;
    try {
      const type = $("transactionType").value;
      const selectedCategory = $("transactionCategory").value;
      const otherCategory = $("otherCategory").value.trim();
      const amount = Number($("transactionAmount").value);
      const date = $("transactionDate").value;
      const description = $("transactionDescription").value.trim();

      if (!date || !selectedCategory || !description) {
        throw new Error("Please complete all required transaction fields.");
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Enter an amount greater than zero.");
      }
      const isOther = selectedCategory === "Other Income" || selectedCategory === "Other Expense";
      if (isOther && !otherCategory) throw new Error("Please enter the other category.");

      await addDoc(collection(db, "transactions"), {
        type,
        date,
        category: isOther ? otherCategory : selectedCategory,
        description,
        amount,
        account: "bank",
        createdBy: currentUser.uid,
        createdAt: serverTimestamp()
      });

      $("transactionForm").reset();
      updateTransactionCategories();
      setStatus("Transaction saved successfully.");
      await loadTransactions();
    } catch (error) {
      if (error.message?.startsWith("Please") || error.message?.startsWith("Enter")) {
        setStatus(error.message);
      } else {
        showError(error, "Could not save transaction.");
      }
    } finally {
      button.disabled = false;
    }
  });
}

if ($("exportTransactionsBtn")) {
  $("exportTransactionsBtn").addEventListener("click", exportTransactionsCSV);
}

if ($("filterTransactionsBtn")) {
  $("filterTransactionsBtn").addEventListener("click", async () => {
    try {
      const from = $("reportFrom").value;
      const to = $("reportTo").value;
      if (from && to && from > to) {
        setStatus("The From Date must be before or equal to the To Date.");
        return;
      }
      await loadTransactions();
      setStatus("Summary updated.");
    } catch (error) {
      showError(error, "Could not load the transaction summary.");
    }
  });
}

