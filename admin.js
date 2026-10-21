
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
  deleteDoc,
  setDoc,
  writeBatch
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
    $("serviceCollectionForm").hidden = !canManage();
    $("monthlyCardForm").hidden = !canManage();
    if ($("importPanel")) $("importPanel").hidden = !canManage();

    await loadFamilies();
    await loadMembers();
    await loadTransactions();
    await loadServiceCollections();
    await loadMonthlyCards();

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
    document.querySelectorAll("[data-tab]").forEach((item) => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-current", item === button ? "page" : "false");
    });
  });
});


// Excel import: Family list draft.xlsx (S.No, F.NO, English, Tamil, Gender)
const importFileInput = $("familyExcelFile");
const importPreview = $("importPreview");
const importButton = $("importExcelBtn");
const familyHeadConfirm = $("confirmFirstPersonHead");

let excelImportRows = [];

function normalizeHeader(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function previewExcelImport() {
  if (!importPreview || !importButton) return;
  importPreview.replaceChildren();
  importButton.disabled = true;
  excelImportRows = [];

  const file = importFileInput?.files?.[0];
  if (!file) {
    addText(importPreview, "p", "Choose your Excel file to preview it.");
    return;
  }
  if (!window.XLSX) {
    addText(importPreview, "p", "Excel reader did not load. Check your internet connection and refresh.");
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const workbook = window.XLSX.read(reader.result, { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = window.XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
      if (!rows.length) throw new Error("The selected worksheet is empty.");

      const headerMap = {};
      for (const key of Object.keys(rows[0])) headerMap[normalizeHeader(key)] = key;
      const required = ["sno", "fno", "english", "tamil", "gender"];
      const missing = required.filter(key => !(key in headerMap));
      if (missing.length) {
        throw new Error("Required columns not found: " + missing.join(", ") +
          ". Expected headers: S.No, F.NO, English, Tamil, Gender.");
      }

      excelImportRows = rows.map((row, index) => {
        const get = key => String(row[headerMap[key]] ?? "").trim();
        const serial = get("sno");
        const familyRaw = get("fno");
        const familyNumber = familyRaw ? safeId(familyRaw.replace(/\.0$/, "")) : "";
        const memberName = get("english");
        const tamilName = get("tamil");
        const gender = get("gender");
        return {
          rowNumber: index + 2,
          serial,
          familyNumber,
          memberNumber: serial ? "M" + String(serial).replace(/\.0$/, "").padStart(3, "0") : "",
          memberName,
          tamilName,
          gender
        };
      });

      const invalid = excelImportRows.filter(row => !row.serial || !row.memberName);
      if (invalid.length) {
        throw new Error("Some rows have a missing S.No or English name. Correct those rows in Excel and try again.");
      }

      const familyGroups = new Map();
      for (const row of excelImportRows) {
        if (!row.familyNumber) continue;
        if (!familyGroups.has(row.familyNumber)) familyGroups.set(row.familyNumber, []);
        familyGroups.get(row.familyNumber).push(row);
      }
      const noFamily = excelImportRows.filter(row => !row.familyNumber).length;
      const memberIds = new Set();
      for (const row of excelImportRows) {
        if (memberIds.has(row.memberNumber)) throw new Error("Duplicate S.No detected: " + row.serial);
        memberIds.add(row.memberNumber);
      }

      addText(importPreview, "p",
        `Preview: ${excelImportRows.length} member rows, ${familyGroups.size} family numbers, ${noFamily} row(s) without a family number.`);
      addText(importPreview, "p",
        "Member numbers will be generated from S.No (for example, S.No 1 becomes M001). Existing records will be skipped, not overwritten.");
      if (noFamily) {
        addText(importPreview, "p",
          `${noFamily} row(s) with blank F.NO cannot be linked to a family and will be skipped. Please fill their F.NO in Excel before importing them.`,
          "warning");
      }
      const sample = document.createElement("div");
      sample.className = "import-sample";
      const sampleRows = excelImportRows.slice(0, 5);
      const list = document.createElement("ul");
      for (const row of sampleRows) {
        addText(list, "li",
          `${row.memberNumber} · ${row.memberName} · ${row.tamilName || "Tamil name blank"} · Family ${row.familyNumber || "MISSING"}`);
      }
      sample.appendChild(list);
      importPreview.appendChild(sample);
      if (!familyHeadConfirm?.checked) {
        addText(importPreview, "p",
          "Before importing, confirm that the first listed person in each F.NO group should be used as the Family Head. You can edit family heads later.");
      }
      importButton.disabled = !familyHeadConfirm?.checked;
    } catch (error) {
      excelImportRows = [];
      addText(importPreview, "p", error.message || "Could not read this Excel file.", "warning");
    }
  };
  reader.onerror = () => addText(importPreview, "p", "Could not read the selected file.", "warning");
  reader.readAsArrayBuffer(file);
}

if (importFileInput) importFileInput.addEventListener("change", previewExcelImport);
if (familyHeadConfirm) familyHeadConfirm.addEventListener("change", previewExcelImport);

if (importButton) {
  importButton.addEventListener("click", async () => {
    if (!canManage() || !currentUser) {
      setStatus("Only Admin or Treasurer can import records.");
      return;
    }
    if (!familyHeadConfirm?.checked || !excelImportRows.length) {
      setStatus("Choose and preview an Excel file, then confirm the family-head rule.");
      return;
    }
    if (!window.confirm("Import new families and members? Existing records will not be overwritten. Rows with blank F.NO will be skipped.")) return;

    importButton.disabled = true;
    try {
      const familySnapshot = await getDocs(collection(db, "families"));
      const memberSnapshot = await getDocs(collection(db, "members"));
      const existingFamilyIds = new Set(familySnapshot.docs.map(item => item.id));
      const existingMemberIds = new Set(memberSnapshot.docs.map(item => item.id));
      const familyGroups = new Map();

      for (const row of excelImportRows) {
        if (!row.familyNumber) continue;
        if (!familyGroups.has(row.familyNumber)) familyGroups.set(row.familyNumber, []);
        familyGroups.get(row.familyNumber).push(row);
      }

      const batch = writeBatch(db);
      let newFamilies = 0;
      let newMembers = 0;
      let skippedFamilies = 0;
      let skippedMembers = 0;
      let skippedMissingFamily = 0;

      for (const [familyNumber, group] of familyGroups) {
        if (existingFamilyIds.has(familyNumber)) {
          skippedFamilies++;
          continue;
        }
        const first = group[0];
        batch.set(doc(db, "families", familyNumber), {
          familyNumber,
          familyName: "",
          familyHead: first.memberName,
          phone: "",
          address: "",
          createdBy: currentUser.uid,
          createdAt: serverTimestamp(),
          importSource: "Family list draft.xlsx"
        });
        newFamilies++;
      }

      for (const row of excelImportRows) {
        if (!row.familyNumber) {
          skippedMissingFamily++;
          continue;
        }
        if (existingMemberIds.has(row.memberNumber)) {
          skippedMembers++;
          continue;
        }
        batch.set(doc(db, "members", row.memberNumber), {
          memberNumber: row.memberNumber,
          familyNumber: row.familyNumber,
          memberName: row.memberName,
          tamilName: row.tamilName,
          gender: row.gender,
          phone: "",
          address: "",
          baptismDate: "",
          firstCommunionDate: "",
          birthdayDate: "",
          weddingDate: "",
          status: "active",
          createdBy: currentUser.uid,
          createdAt: serverTimestamp(),
          importSource: "Family list draft.xlsx"
        });
        newMembers++;
      }

      if (newFamilies + newMembers > 0) await batch.commit();
      await loadFamilies();
      await loadMembers();
      setStatus(`Import finished. New families: ${newFamilies}; new members: ${newMembers}; existing families skipped: ${skippedFamilies}; existing members skipped: ${skippedMembers}; rows missing F.NO skipped: ${skippedMissingFamily}.`);
      addText(importPreview, "p",
        `Import complete — ${newFamilies} families and ${newMembers} members added. ${skippedMissingFamily} rows without F.NO were skipped.`,
        "success");
      importButton.disabled = true;
    } catch (error) {
      showError(error, "Excel import failed.");
      importButton.disabled = false;
    }
  });
}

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
  updateDashboardCounts();}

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
  updateDashboardCounts();}

function renderMembers() {
  clearList("memberList");

  const query = $("memberSearch").value.trim().toLowerCase();
  const familyFilter = $("memberFilterFamily").value;

  const filtered = members.filter((member) => {
    const searchable = [
      member.memberNumber,
      member.familyNumber,
      member.memberName,
      member.tamilName,
      member.gender,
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

    recordLine(card, "Tamil Name", member.tamilName);
    recordLine(card, "Gender", member.gender);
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

// Dashboard summary cards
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
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  let income = 0;
  let expenses = 0;
  for (const item of transactions) {
    if (!(item.date || "").startsWith(month)) continue;
    const amount = Number(item.amount) || 0;
    if (item.type === "income") income += amount;
    if (item.type === "expense") expenses += amount;
  }
  if (incomeElement) incomeElement.textContent = rupees(income);
  if (expensesElement) expensesElement.textContent = rupees(expenses);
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
  updateDashboardMonthlyTotals(transactions);
  transactions.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  renderTransactions(transactions);
}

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



// -----------------------------------------------------------------------------
// Service Collections and member-wise Monthly Cards
// Static HTML/CSS/JS + Firebase Firestore; no Node.js required.
// -----------------------------------------------------------------------------
function updateDashboardNewAccountTotals() {
  const now = new Date();
  const currentMonth = String(now.getMonth() + 1).padStart(2, "0");
  const currentYear = now.getFullYear();
  const serviceTotal = serviceCollections
    .filter(item => (item.date || "").startsWith(`${currentYear}-${currentMonth}`))
    .reduce((sum, item) => sum + sumServiceAmounts(item), 0);
  const monthlyCardTotal = monthlyCards
    .filter(item => String(item.month).padStart(2, "0") === currentMonth && Number(item.year) === currentYear)
    .reduce((sum, item) => sum + (Number(item.total) || sumMonthlyAmounts(item)), 0);
  if ($("dashboardServiceCollections")) $("dashboardServiceCollections").textContent = rupees(serviceTotal);
  if ($("dashboardMonthlyCards")) $("dashboardMonthlyCards").textContent = rupees(monthlyCardTotal);
}

const monthlyCategories = [
  { key: "monthlySubscription", label: "மாதாந்திர சந்தா" },
  { key: "titheOffering", label: "தசமபாக காணிக்கை" },
  { key: "churchMaintenance", label: "ஆலய பராமரிப்பு" },
  { key: "christmasOffering", label: "கிரிஸ்துமஸ் காணிக்கை" },
  { key: "thanksgivingOffering", label: "நன்றிக் காணிக்கை" },
  { key: "villageChurchBuildingFund", label: "கிராம ஆலய கட்டிட நிதம் வாங்க நிதி" },
  { key: "cemeteryCompoundWallFund", label: "கல்லறை தோட்ட சுற்றுச்சுவர் நிதி" },
  { key: "gospelWork", label: "நற்செய்திப் பணி" },
  { key: "kurusekaraMissionarySupport", label: "குருசேகர மிஷனரி தாங்குதல்" },
  { key: "poorRelief", label: "ஏழைகள் உதவ" },
  { key: "diocesanHouseWelfareDeposit", label: "பேராய வீட்டு நல வைப்பு நிதி" }
];
let serviceCollections = [];
let monthlyCards = [];
let editingServiceId = null;

function numberValue(id) {
  const value = Number($(id)?.value || 0);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}
function serviceAmounts() {
  return {
    offering1: numberValue("offering1"),
    offering2: numberValue("offering2"),
    offeringFwo: numberValue("offeringFwo"),
    offeringThothira: numberValue("offeringThothira"),
    offeringEla: numberValue("offeringEla")
  };
}
function sumServiceAmounts(item) {
  return [item.offering1, item.offering2, item.offeringFwo, item.offeringThothira, item.offeringEla]
    .reduce((total, value) => total + (Number(value) || 0), 0);
}
function updateServiceTotal() {
  const total = sumServiceAmounts(serviceAmounts());
  if ($("serviceTotalPreview")) $("serviceTotalPreview").textContent = rupees(total);
}
["offering1", "offering2", "offeringFwo", "offeringThothira", "offeringEla"].forEach(id => {
  $(id)?.addEventListener("input", updateServiceTotal);
});

// Account sub-tabs; preserve the main dashboard tabs above.
document.querySelectorAll("[data-account-tab]").forEach(button => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".account-panel").forEach(panel => {
      panel.hidden = panel.id !== button.dataset.accountTab;
    });
    document.querySelectorAll("[data-account-tab]").forEach(item => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-current", item === button ? "page" : "false");
    });
  });
});

function addSmallAction(parent, label, handler, className = "secondary") {
  return addActionButton(parent, label, handler, className);
}
function serviceFormReset() {
  $("serviceCollectionForm")?.reset();
  $("serviceRecordId").value = "";
  editingServiceId = null;
  $("serviceFormHeading").textContent = "Add Service Collection";
  $("saveServiceCollectionBtn").textContent = "Save Service Collection";
  $("cancelServiceEditBtn").hidden = true;
  updateServiceTotal();
}
$("cancelServiceEditBtn")?.addEventListener("click", serviceFormReset);

$("serviceCollectionForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser || !canManage()) { setStatus("You do not have permission to save service collections."); return; }
  const button = $("saveServiceCollectionBtn");
  button.disabled = true;
  try {
    const date = $("serviceDate").value;
    const serviceType = $("serviceType").value;
    const serviceName = $("serviceName").value.trim();
    const servicePerson = $("servicePerson").value.trim();
    const amounts = serviceAmounts();
    if (!date || !servicePerson) throw new Error("Service date and service person name are required.");
    if (Object.values(amounts).some(v => !Number.isFinite(v) || v < 0)) throw new Error("Collection amounts must be zero or greater.");
    const payload = {
      date, serviceType, serviceName, servicePerson, ...amounts,
      total: sumServiceAmounts(amounts),
      remarks: $("serviceRemarks").value.trim(),
      updatedBy: currentUser.uid, updatedAt: serverTimestamp()
    };
    if (editingServiceId) {
      await updateDoc(doc(db, "serviceCollections", editingServiceId), payload);
      setStatus("Service collection updated.");
    } else {
      payload.createdBy = currentUser.uid;
      payload.createdAt = serverTimestamp();
      await addDoc(collection(db, "serviceCollections"), payload);
      setStatus("Service collection saved.");
    }
    serviceFormReset();
    await loadServiceCollections();
  } catch (error) {
    if (error.message?.includes("required") || error.message?.includes("greater")) setStatus(error.message);
    else showError(error, "Could not save service collection.");
  } finally { button.disabled = false; }
});

async function loadServiceCollections() {
  if (!$("serviceCollectionList")) return;
  const snapshot = await getDocs(collection(db, "serviceCollections"));
  serviceCollections = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  serviceCollections.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  renderServiceCollections();
  updateDashboardNewAccountTotals();
}
function renderServiceCollections() {
  const host = $("serviceCollectionList");
  if (!host) return;
  host.replaceChildren();
  const from = $("serviceFrom")?.value || "";
  const to = $("serviceTo")?.value || "";
  const query = ($("serviceSearch")?.value || "").trim().toLowerCase();
  const filtered = serviceCollections.filter(item => {
    if (from && (item.date || "") < from) return false;
    if (to && (item.date || "") > to) return false;
    const searchable = [item.date, item.serviceName, item.servicePerson, item.serviceType, item.remarks].join(" ").toLowerCase();
    return searchable.includes(query);
  });
  if (!filtered.length) { addText(host, "p", "No service collections found for these filters."); return; }
  for (const item of filtered) {
    const card = document.createElement("article"); card.className = "record";
    addText(card, "h3", `${formatDate(item.date)} · ${item.serviceName || (item.serviceType === "special" ? "Special Service" : "Regular Service")}`);
    recordLine(card, "Service Person", item.servicePerson);
    recordLine(card, "Type", item.serviceType === "special" ? "Special service" : "Regular service");
    const amounts = [
      ["1st காணிக்கை", item.offering1], ["2nd காணிக்கை", item.offering2], ["FWO", item.offeringFwo],
      ["தோத்திரக் காணிக்கை", item.offeringThothira], ["ஏலக் காணிக்கை", item.offeringEla]
    ];
    for (const [label, amount] of amounts) addText(card, "p", `${label}: ${rupees(Number(amount) || 0)}`);
    addText(card, "p", `Total: ${rupees(sumServiceAmounts(item))}`, "meta");
    recordLine(card, "Remarks", item.remarks);
    if (canManage()) addSmallAction(card, "Edit", () => editServiceCollection(item));
    if (isAdmin()) addSmallAction(card, "Delete", async () => {
      if (!window.confirm(`Delete service collection on ${formatDate(item.date)}?`)) return;
      try { await deleteDoc(doc(db, "serviceCollections", item.id)); setStatus("Service collection deleted."); await loadServiceCollections(); }
      catch (error) { showError(error, "Could not delete service collection."); }
    }, "danger");
    host.appendChild(card);
  }
}
function editServiceCollection(item) {
  if (!canManage()) return;
  editingServiceId = item.id;
  $("serviceRecordId").value = item.id;
  $("serviceDate").value = item.date || "";
  $("serviceType").value = item.serviceType || "regular";
  $("serviceName").value = item.serviceName || "";
  $("servicePerson").value = item.servicePerson || "";
  $("offering1").value = Number(item.offering1) || 0;
  $("offering2").value = Number(item.offering2) || 0;
  $("offeringFwo").value = Number(item.offeringFwo) || 0;
  $("offeringThothira").value = Number(item.offeringThothira) || 0;
  $("offeringEla").value = Number(item.offeringEla) || 0;
  $("serviceRemarks").value = item.remarks || "";
  $("serviceFormHeading").textContent = "Edit Service Collection";
  $("saveServiceCollectionBtn").textContent = "Update Service Collection";
  $("cancelServiceEditBtn").hidden = false;
  updateServiceTotal();
  $("serviceCollectionForm").scrollIntoView({ behavior: "smooth", block: "start" });
}
["serviceFrom", "serviceTo", "serviceSearch"].forEach(id => $(id)?.addEventListener("input", renderServiceCollections));

function initializeMonthSelect(id, selectedMonth) {
  const select = $(id); if (!select) return;
  select.replaceChildren();
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  months.forEach((name, index) => { const option = document.createElement("option"); option.value = String(index + 1).padStart(2, "0"); option.textContent = name; select.appendChild(option); });
  select.value = selectedMonth || String(new Date().getMonth() + 1).padStart(2, "0");
}
function initializeYearSelect(id, selectedYear) {
  const select = $(id); if (!select) return;
  select.replaceChildren();
  const currentYear = new Date().getFullYear();
  for (let year = currentYear - 5; year <= currentYear + 2; year++) {
    const option = document.createElement("option"); option.value = String(year); option.textContent = String(year); select.appendChild(option);
  }
  select.value = String(selectedYear || currentYear);
}
function buildMonthlyCategoryFields() {
  const host = $("monthlyCategoryFields"); if (!host) return;
  host.replaceChildren();
  monthlyCategories.forEach((category, index) => {
    const wrapper = document.createElement("div"); wrapper.className = "monthly-category-row";
    const label = document.createElement("label"); label.htmlFor = `monthly-${category.key}`; label.textContent = `${index + 1}. ${category.label}`;
    const input = document.createElement("input"); input.id = `monthly-${category.key}`; input.dataset.categoryKey = category.key;
    input.type = "number"; input.min = "0"; input.step = "0.01"; input.value = "0"; input.required = true;
    input.addEventListener("input", updateMonthlyTotal);
    wrapper.append(label, input); host.appendChild(wrapper);
  });
}
function monthlyAmountsFromForm() {
  const result = {};
  monthlyCategories.forEach(category => { result[category.key] = Number($(`monthly-${category.key}`).value || 0); });
  return result;
}
function sumMonthlyAmounts(amounts) {
  return monthlyCategories.reduce((sum, category) => sum + (Number(amounts?.[category.key]) || 0), 0);
}
function updateMonthlyTotal() {
  if ($("monthlyCardTotal")) $("monthlyCardTotal").textContent = rupees(sumMonthlyAmounts(monthlyAmountsFromForm()));
}
function fillMonthlyMemberOptions() {
  const select = $("monthlyMember"); if (!select) return;
  const previous = select.value;
  select.replaceChildren();
  const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Select member"; select.appendChild(placeholder);
  [...members].sort((a,b) => (a.memberName || "").localeCompare(b.memberName || "")).forEach(member => {
    const option = document.createElement("option"); option.value = member.memberNumber;
    option.textContent = `${member.memberNumber} — ${member.memberName}${member.tamilName ? " / " + member.tamilName : ""}`;
    select.appendChild(option);
  });
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
  updateMonthlyFamilyDisplay();
}
function updateMonthlyFamilyDisplay() {
  const member = members.find(item => item.memberNumber === $("monthlyMember")?.value);
  const family = families.find(item => item.familyNumber === member?.familyNumber);
  if ($("monthlyFamilyDisplay")) $("monthlyFamilyDisplay").value = member ? `${member.familyNumber || ""} — ${family?.familyHead || family?.familyName || ""}` : "";
}
$("monthlyMember")?.addEventListener("change", updateMonthlyFamilyDisplay);

async function loadMonthlyCards() {
  if (!$("monthlyCardList")) return;
  initializeMonthSelect("monthlyMonth"); initializeMonthSelect("monthlyFilterMonth");
  initializeYearSelect("monthlyYear"); initializeYearSelect("monthlyFilterYear");
  buildMonthlyCategoryFields(); fillMonthlyMemberOptions();
  const snapshot = await getDocs(collection(db, "monthlyCards"));
  monthlyCards = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  renderMonthlyCards(); updateMonthlyTotal(); updateDashboardNewAccountTotals();
}
$("monthlyFilterMonth")?.addEventListener("change", renderMonthlyCards);
$("monthlyFilterYear")?.addEventListener("change", renderMonthlyCards);
$("monthlyCardSearch")?.addEventListener("input", renderMonthlyCards);

$("monthlyCardForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser || !canManage()) { setStatus("You do not have permission to save monthly cards."); return; }
  const button = $("saveMonthlyCardBtn"); button.disabled = true;
  try {
    const memberNumber = $("monthlyMember").value;
    const member = members.find(item => item.memberNumber === memberNumber);
    const month = $("monthlyMonth").value;
    const year = Number($("monthlyYear").value);
    if (!member || !month || !year) throw new Error("Select a valid member, month and year.");
    const amounts = monthlyAmountsFromForm();
    if (Object.values(amounts).some(value => !Number.isFinite(value) || value < 0)) throw new Error("All category amounts must be zero or greater.");
    // Deterministic ID guarantees one card per member and month/year.
    const cardId = `${memberNumber}_${year}-${month}`;
    const cardRef = doc(db, "monthlyCards", cardId);
    const existing = await getDoc(cardRef);
    const payload = {
      memberNumber, memberName: member.memberName || "", tamilName: member.tamilName || "",
      familyNumber: member.familyNumber || "", month, year, ...amounts,
      total: sumMonthlyAmounts(amounts), remarks: $("monthlyRemarks").value.trim(),
      updatedBy: currentUser.uid, updatedAt: serverTimestamp()
    };
    if (existing.exists()) {
      await updateDoc(cardRef, payload);
      setStatus("Existing monthly card updated. Category amounts should contain each category's combined total.");
    } else {
      payload.createdBy = currentUser.uid; payload.createdAt = serverTimestamp();
      await setDoc(cardRef, payload);
      setStatus("Monthly card saved.");
    }
    $("monthlyCardForm").reset();
    initializeMonthSelect("monthlyMonth", month); initializeYearSelect("monthlyYear", year);
    buildMonthlyCategoryFields(); fillMonthlyMemberOptions(); updateMonthlyTotal();
    await loadMonthlyCards();
  } catch (error) {
    if (error.message?.includes("Select a valid") || error.message?.includes("greater")) setStatus(error.message);
    else showError(error, "Could not save monthly card.");
  } finally { button.disabled = false; }
});
$("clearMonthlyCardBtn")?.addEventListener("click", () => {
  $("monthlyCardForm").reset(); initializeMonthSelect("monthlyMonth"); initializeYearSelect("monthlyYear");
  buildMonthlyCategoryFields(); fillMonthlyMemberOptions(); updateMonthlyTotal();
});
function renderMonthlyCards() {
  const host = $("monthlyCardList"); if (!host) return;
  host.replaceChildren();
  const month = $("monthlyFilterMonth")?.value || String(new Date().getMonth()+1).padStart(2,"0");
  const year = Number($("monthlyFilterYear")?.value || new Date().getFullYear());
  const query = ($("monthlyCardSearch")?.value || "").trim().toLowerCase();
  const filtered = monthlyCards.filter(card => {
    const searchable = [card.memberNumber, card.memberName, card.tamilName, card.familyNumber].join(" ").toLowerCase();
    return String(card.month).padStart(2,"0") === month && Number(card.year) === year && searchable.includes(query);
  }).sort((a,b) => (a.memberName || "").localeCompare(b.memberName || ""));
  const totals = Object.fromEntries(monthlyCategories.map(category => [category.key, 0]));
  filtered.forEach(card => monthlyCategories.forEach(category => totals[category.key] += Number(card[category.key]) || 0));
  const summary = $("monthlyCardSummary");
  if (summary) {
    summary.replaceChildren();
    const card = document.createElement("div"); card.className = "summary-card";
    addText(card,"span",`Cards · ${filtered.length}`); addText(card,"strong",rupees(filtered.reduce((sum,item)=>sum+(Number(item.total)||sumMonthlyAmounts(item)),0)));
    summary.appendChild(card);
    monthlyCategories.forEach(category => { const box = document.createElement("div"); box.className="summary-card"; addText(box,"span",category.label); addText(box,"strong",rupees(totals[category.key])); summary.appendChild(box); });
  }
  if (!filtered.length) { addText(host,"p","No monthly cards found for this month/year and search."); return; }
  filtered.forEach(cardData => {
    const card = document.createElement("article"); card.className = "record";
    addText(card,"h3",`${cardData.memberNumber} · ${cardData.memberName || "Member"}`);
    recordLine(card,"Tamil Name",cardData.tamilName); recordLine(card,"Family Number",cardData.familyNumber);
    addText(card,"p",`${new Date(Number(cardData.year), Number(cardData.month)-1, 1).toLocaleString("en-IN",{month:"long"})} ${cardData.year}`);
    monthlyCategories.forEach(category => addText(card,"p",`${category.label}: ${rupees(Number(cardData[category.key])||0)}`));
    addText(card,"p",`Total: ${rupees(Number(cardData.total)||sumMonthlyAmounts(cardData))}`,"meta"); recordLine(card,"Remarks",cardData.remarks);
    if (canManage()) addSmallAction(card,"Load to Edit",()=>populateMonthlyCardForm(cardData));
    if (isAdmin()) addSmallAction(card,"Delete",async()=>{
      if (!window.confirm(`Delete monthly card for ${cardData.memberName}, ${cardData.month}/${cardData.year}?`)) return;
      try { await deleteDoc(doc(db,"monthlyCards",cardData.id)); setStatus("Monthly card deleted."); await loadMonthlyCards(); }
      catch(error){ showError(error,"Could not delete monthly card."); }
    },"danger");
    host.appendChild(card);
  });
}
function populateMonthlyCardForm(card) {
  if (!canManage()) return;
  $("monthlyMember").value = card.memberNumber; updateMonthlyFamilyDisplay();
  initializeMonthSelect("monthlyMonth",String(card.month).padStart(2,"0")); initializeYearSelect("monthlyYear",card.year);
  monthlyCategories.forEach(category => { $(`monthly-${category.key}`).value = Number(card[category.key]) || 0; });
  $("monthlyRemarks").value = card.remarks || ""; updateMonthlyTotal();
  $("monthlyCardForm").scrollIntoView({behavior:"smooth",block:"start"});
}

function csvCell(value) { const text = String(value ?? ""); return `"${text.replace(/"/g,'""')}"`; }
function downloadCsv(filename, rows) {
  const content = "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([content], {type:"text/csv;charset=utf-8;"});
  const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}
$("exportServicesBtn")?.addEventListener("click", () => {
  const rows = [["Date","Service Type","Service Name","Service Person","1st Offering","2nd Offering","FWO","Thothira Offering","Ela Offering","Total","Remarks"]];
  serviceCollections.forEach(item => rows.push([item.date,item.serviceType,item.serviceName,item.servicePerson,item.offering1,item.offering2,item.offeringFwo,item.offeringThothira,item.offeringEla,sumServiceAmounts(item),item.remarks]));
  downloadCsv("service-collections.csv",rows);
});
$("exportMonthlyCardsBtn")?.addEventListener("click", () => {
  const rows = [["Member Number","Member Name","Tamil Name","Family Number","Month","Year",...monthlyCategories.map(item=>item.label),"Total","Remarks"]];
  const month = $("monthlyFilterMonth").value; const year = Number($("monthlyFilterYear").value);
  monthlyCards.filter(card => String(card.month).padStart(2,"0")===month && Number(card.year)===year).forEach(card => rows.push([card.memberNumber,card.memberName,card.tamilName,card.familyNumber,month,year,...monthlyCategories.map(item=>card[item.key]||0),card.total||sumMonthlyAmounts(card),card.remarks||""]));
  downloadCsv(`monthly-cards-${year}-${month}.csv`,rows);
});
