// Isolated client-side authentication controller for 2027 Progress Diary.
// Supports both physical keyboard input and the on-screen editorial capsule keypad.
// Never stores PINs or authentication flags in localStorage/sessionStorage.
// All verification and session state live strictly on the server via HTTP-only cookies.

const overlay = document.getElementById("authOverlay");
const promptEl = document.getElementById("authPrompt");
const statusEl = document.getElementById("authStatus");
const footnoteEl = document.getElementById("authFootnote");
const pinRow = document.getElementById("authPinRow");
const keypadEl = document.getElementById("authKeypad");
const lockBtn = document.getElementById("authLockBtn");
const flatEl = document.getElementById("flat");

const PIN_LEN = 4;
const slots = [];
const inputs = [];
const keypadButtons = keypadEl ? [...keypadEl.querySelectorAll("button")] : [];
const isTouch = () => matchMedia("(pointer: coarse)").matches;

let state = "LOCKED"; // LOCKED | VERIFYING | UNLOCKED | ERROR | SESSION_EXPIRED | SETUP_REQUIRED
let setupPhase = null; // null | "create" | "confirm"
let pendingPin = "";
let lockoutTimer = 0;
let lockedUntilMs = 0;
let expiryTimer = 0;
let busy = false;
let transitioning = false;
let beforeLockHook = null;
let afterUnlockHook = null;
let unlockResolvers = [];
const lockListeners = new Set();
const unlockListeners = new Set();

function authHeaders() {
  return {
    "Content-Type": "application/json",
    "X-Requested-With": "diary-client",
  };
}

function buildInputs() {
  if (inputs.length) return;
  pinRow.replaceChildren();
  for (let i = 0; i < PIN_LEN; i++) {
    const slot = document.createElement("div");
    slot.className = "auth-slot";

    const input = document.createElement("input");
    input.type = "password";
    input.inputMode = isTouch() ? "none" : "numeric";
    input.pattern = "[0-9]*";
    input.maxLength = 1;
    input.autocomplete = i === 0 ? "one-time-code" : "off";
    input.setAttribute("aria-label", `PIN digit ${i + 1} of ${PIN_LEN}`);

    input.addEventListener("focus", () => {
      syncDots();
      const firstEmpty = inputs.findIndex((el) => !el.value);
      if (firstEmpty !== -1 && i > firstEmpty && !input.value) {
        inputs[firstEmpty].focus({ preventScroll: true });
      }
    });
    input.addEventListener("blur", syncDots);

    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (busy || isLockedOut()) {
        e.preventDefault();
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        deleteLastDigit();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        clearPin({ focus: !isTouch() });
        return;
      }
      if (e.key === "ArrowLeft" && i > 0) {
        e.preventDefault();
        inputs[i - 1].focus({ preventScroll: true });
        return;
      }
      if (e.key === "ArrowRight" && i < PIN_LEN - 1) {
        e.preventDefault();
        inputs[i + 1].focus({ preventScroll: true });
        return;
      }
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        enterDigit(e.key);
        return;
      }
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
      }
    });

    input.addEventListener("input", () => {
      if (busy || isLockedOut()) {
        input.value = "";
        syncDots();
        return;
      }
      const digits = input.value.replace(/\D/g, "");
      if (digits.length > 1) {
        fillDigits(digits, i);
        return;
      }
      input.value = digits;
      syncDots();
      if (digits && i < PIN_LEN - 1) inputs[i + 1].focus({ preventScroll: true });
      maybeSubmit();
    });

    input.addEventListener("paste", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (busy || isLockedOut()) return;
      const text = (e.clipboardData?.getData("text") || "").replace(/\D/g, "");
      if (!text) return;
      fillDigits(text, 0);
    });

    slot.append(input);
    pinRow.append(slot);
    slots.push(slot);
    inputs.push(input);
  }
  syncDots();
}

function enterDigit(digit) {
  if (busy || isLockedOut()) return;
  const idx = inputs.findIndex((el) => !el.value);
  if (idx === -1) return;
  const keyBtn = keypadEl?.querySelector(`button[data-digit="${digit}"]`);
  if (keyBtn) {
    keyBtn.classList.add("is-pressed");
    setTimeout(() => keyBtn.classList.remove("is-pressed"), 110);
  }
  inputs[idx].value = digit;
  syncDots();
  if (!isTouch()) {
    const next = Math.min(idx + 1, PIN_LEN - 1);
    inputs[next]?.focus({ preventScroll: true });
  }
  maybeSubmit();
}

function deleteLastDigit() {
  if (busy || isLockedOut()) return;
  let idx = -1;
  for (let i = PIN_LEN - 1; i >= 0; i--) {
    if (inputs[i].value) {
      idx = i;
      break;
    }
  }
  if (idx === -1) return;
  inputs[idx].value = "";
  syncDots();
  if (!isTouch()) inputs[idx]?.focus({ preventScroll: true });
}

function fillDigits(digits, startIndex) {
  let idx = startIndex;
  for (const ch of digits) {
    if (idx >= PIN_LEN) break;
    inputs[idx].value = ch;
    idx++;
  }
  syncDots();
  if (!isTouch()) {
    (inputs[Math.min(idx, PIN_LEN - 1)] || inputs[0])?.focus({ preventScroll: true });
  }
  maybeSubmit();
}

function syncDots() {
  const activeIdx = inputs.findIndex((el) => !el.value);
  for (let i = 0; i < PIN_LEN; i++) {
    const filled = inputs[i].value.length === 1;
    slots[i].classList.toggle("is-filled", filled);
    slots[i].classList.toggle("is-active", !busy && !isLockedOut() && i === activeIdx);
  }
}

function getPin() {
  return inputs.map((el) => el.value).join("");
}

function clearPin({ focus = !isTouch() } = {}) {
  for (const el of inputs) el.value = "";
  syncDots();
  if (focus && !isLockedOut() && !overlay.hidden) {
    setTimeout(() => inputs[0]?.focus({ preventScroll: true }), 30);
  }
}

function focusCurrent() {
  if (busy || isLockedOut() || isTouch()) return;
  const firstEmpty = inputs.findIndex((el) => !el.value);
  (inputs[firstEmpty === -1 ? PIN_LEN - 1 : firstEmpty] || inputs[0])?.focus({ preventScroll: true });
}

function setDisabled(disabled) {
  for (const el of inputs) el.disabled = disabled;
  for (const btn of keypadButtons) btn.disabled = disabled;
  syncDots();
}

function isLockedOut() {
  return lockedUntilMs > Date.now();
}

function formatCountdown(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function setStatus(text, tone = "") {
  statusEl.textContent = text;
  statusEl.className = "auth-status" + (tone ? " " + tone : "");
}

function setState(next) {
  state = next;
  overlay.dataset.authState = next;
  syncDots();
}

function applyConcealed(concealed) {
  document.body.classList.toggle("auth-locked", concealed);
  document.body.classList.toggle("auth-unlocked", !concealed);
  if (flatEl) {
    if (concealed) {
      flatEl.setAttribute("inert", "");
      flatEl.setAttribute("aria-hidden", "true");
    } else {
      flatEl.removeAttribute("inert");
      flatEl.removeAttribute("aria-hidden");
    }
  }
  if (lockBtn) lockBtn.hidden = concealed;
}

function clearExpiryTimer() {
  clearTimeout(expiryTimer);
  expiryTimer = 0;
}

function scheduleExpiry(expiresAtIso) {
  clearExpiryTimer();
  if (!expiresAtIso) return;
  const ms = Date.parse(expiresAtIso) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) {
    handleSessionExpired();
    return;
  }
  const delay = Math.min(ms, 2147483000);
  expiryTimer = setTimeout(() => {
    if (Date.now() >= Date.parse(expiresAtIso) - 500) {
      handleSessionExpired();
    } else {
      scheduleExpiry(expiresAtIso);
    }
  }, delay);
}

function startLockoutCountdown(retryAfterSeconds) {
  clearInterval(lockoutTimer);
  lockedUntilMs = Date.now() + Math.max(1, retryAfterSeconds) * 1000;
  setDisabled(true);
  const tick = () => {
    const left = Math.max(0, Math.ceil((lockedUntilMs - Date.now()) / 1000));
    if (left <= 0) {
      clearInterval(lockoutTimer);
      lockoutTimer = 0;
      lockedUntilMs = 0;
      setDisabled(false);
      setState("LOCKED");
      overlay.classList.remove("is-error");
      setStatus("");
      clearPin();
      return;
    }
    setStatus(`Too many attempts · try again in ${formatCountdown(left)}`, "is-error");
  };
  tick();
  lockoutTimer = setInterval(tick, 1000);
}

function updatePromptCopy() {
  if (setupPhase === "create") {
    promptEl.textContent = "Create your 4-digit PIN";
    footnoteEl.textContent =
      "First-time setup · for permanent deployments, set TRACKER_PIN_HASH on the server.";
  } else if (setupPhase === "confirm") {
    promptEl.textContent = "Confirm your 4-digit PIN";
    footnoteEl.textContent = "Re-enter the same four digits to seal your diary.";
  } else {
    promptEl.textContent = "Enter your 4-digit PIN";
    footnoteEl.textContent = "";
  }
}

function showOverlay() {
  buildInputs();
  overlay.hidden = false;
  overlay.classList.remove("is-leaving", "is-success");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      overlay.classList.add("is-visible");
      syncDots();
      if (!isLockedOut()) focusCurrent();
    });
  });
}

function hideOverlayImmediate() {
  overlay.hidden = true;
  overlay.classList.remove("is-visible", "is-leaving", "is-error", "is-success");
}

function hideOverlayAnimated() {
  if (overlay.hidden) {
    hideOverlayImmediate();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    overlay.classList.remove("is-visible");
    overlay.classList.add("is-leaving");
    setTimeout(() => {
      hideOverlayImmediate();
      resolve();
    }, 500);
  });
}

function resolveUnlocked() {
  const pending = unlockResolvers;
  unlockResolvers = [];
  for (const fn of pending) fn();
  for (const fn of unlockListeners) fn();
}

function triggerError(message, { clear = true } = {}) {
  setState("ERROR");
  overlay.classList.remove("is-error");
  void overlay.offsetWidth;
  overlay.classList.add("is-error");
  setStatus(message, "is-error");
  if (clear) {
    setTimeout(() => {
      overlay.classList.remove("is-error");
      if (!isLockedOut() && state === "ERROR") {
        setState(setupPhase ? "SETUP_REQUIRED" : "LOCKED");
        clearPin();
      }
    }, 460);
  }
}

async function maybeSubmit() {
  if (busy || isLockedOut()) return;
  const pin = getPin();
  if (pin.length !== PIN_LEN) return;

  if (setupPhase === "create") {
    pendingPin = pin;
    setupPhase = "confirm";
    updatePromptCopy();
    setStatus("Enter your PIN once more to confirm.");
    clearPin();
    return;
  }

  if (setupPhase === "confirm") {
    if (pin !== pendingPin) {
      pendingPin = "";
      setupPhase = "create";
      updatePromptCopy();
      triggerError("PINs did not match. Please try again.");
      return;
    }
    await submitSetup(pendingPin, pin);
    return;
  }

  await submitVerify(pin);
}

async function submitVerify(pin) {
  busy = true;
  setDisabled(true);
  setState("VERIFYING");
  setStatus("Verifying…");
  try {
    const res = await fetch("/api/auth/verify", {
      method: "POST",
      credentials: "same-origin",
      headers: authHeaders(),
      body: JSON.stringify({ pin }),
    });
    const data = await res.json().catch(() => ({}));

    if (res.ok && data.state === "UNLOCKED") {
      await handleUnlockSuccess(data.expiresAt);
      return;
    }

    if (res.status === 429 && data.retryAfterSeconds) {
      clearPin({ focus: false });
      overlay.classList.add("is-error");
      startLockoutCountdown(data.retryAfterSeconds);
      return;
    }

    if (res.status === 409 && data.state === "SETUP_REQUIRED") {
      setupPhase = "create";
      updatePromptCopy();
      setState("SETUP_REQUIRED");
      setStatus("Choose four digits to seal your journal.");
      clearPin();
      return;
    }

    const left = typeof data.remainingAttempts === "number" ? data.remainingAttempts : null;
    const msg =
      left != null && left > 0
        ? `Incorrect PIN · ${left} ${left === 1 ? "attempt" : "attempts"} left`
        : "Incorrect PIN. Please try again.";
    triggerError(msg);
  } catch {
    triggerError("Unable to reach authentication server.");
  } finally {
    busy = false;
    if (!isLockedOut() && state !== "UNLOCKED" && state !== "UNLOCKING") setDisabled(false);
  }
}

async function submitSetup(pin, confirmPin) {
  busy = true;
  setDisabled(true);
  setState("VERIFYING");
  setStatus("Sealing your journal…");
  try {
    const res = await fetch("/api/auth/setup", {
      method: "POST",
      credentials: "same-origin",
      headers: authHeaders(),
      body: JSON.stringify({ pin, confirmPin }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.state === "UNLOCKED") {
      setupPhase = null;
      pendingPin = "";
      await handleUnlockSuccess(data.expiresAt);
      return;
    }
    setupPhase = "create";
    pendingPin = "";
    updatePromptCopy();
    triggerError(
      data.error === "SETUP_DISABLED"
        ? "A PIN is already configured. Please reload."
        : "Could not save PIN. Please try again."
    );
  } catch {
    setupPhase = "create";
    pendingPin = "";
    updatePromptCopy();
    triggerError("Unable to reach authentication server.");
  } finally {
    busy = false;
    if (!isLockedOut() && state !== "UNLOCKED" && state !== "UNLOCKING") setDisabled(false);
  }
}

async function handleUnlockSuccess(expiresAt) {
  transitioning = true;
  setState("UNLOCKING");
  overlay.classList.remove("is-error");
  overlay.classList.add("is-success");
  setStatus("Welcome back.", "is-success");
  scheduleExpiry(expiresAt);

  try {
    // Hydrate tracker data in the background while the success beat and fade-out play.
    const dataReady = afterUnlockHook ? afterUnlockHook() : Promise.resolve(true);
    await new Promise((r) => setTimeout(r, 520));
    await hideOverlayAnimated();
    clearPin({ focus: false });
    await dataReady;

    setState("UNLOCKED");
    applyConcealed(false);
    resolveUnlocked();
  } finally {
    transitioning = false;
  }
}

export async function checkSession() {
  try {
    const res = await fetch("/api/auth/session", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.state === "UNLOCKED") {
      setState("UNLOCKED");
      scheduleExpiry(data.expiresAt);
      return { state: "UNLOCKED", ...data };
    }
    return {
      state: data.state || "LOCKED",
      lockedOut: !!data.lockedOut,
      retryAfterSeconds: data.retryAfterSeconds || 0,
      remainingAttempts: data.remainingAttempts,
    };
  } catch {
    return { state: "LOCKED", offline: true };
  }
}

export function isUnlocked() {
  return state === "UNLOCKED";
}

export function onLock(fn) {
  lockListeners.add(fn);
  return () => lockListeners.delete(fn);
}

export function onUnlock(fn) {
  unlockListeners.add(fn);
  return () => unlockListeners.delete(fn);
}

export function setBeforeLock(fn) {
  beforeLockHook = fn;
}

export function setAfterUnlock(fn) {
  afterUnlockHook = fn;
}

export function isTransitioning() {
  return transitioning;
}

export function isPinVisible() {
  return !overlay.hidden;
}

export function markSessionUnlocked() {
  setState("UNLOCKED");
  applyConcealed(false);
  hideOverlayImmediate();
  resolveUnlocked();
}

export function presentPinScreen(sessionInfo = {}) {
  clearInterval(lockoutTimer);
  lockoutTimer = 0;
  lockedUntilMs = 0;
  applyConcealed(true);
  buildInputs();
  setupPhase = sessionInfo.state === "SETUP_REQUIRED" ? "create" : null;
  pendingPin = "";
  overlay.classList.remove("is-error", "is-success", "is-leaving");
  updatePromptCopy();

  if (sessionInfo.lockedOut && sessionInfo.retryAfterSeconds > 0) {
    setState("ERROR");
    overlay.classList.add("is-error");
    startLockoutCountdown(sessionInfo.retryAfterSeconds);
  } else if (sessionInfo.state === "SESSION_EXPIRED") {
    setState("SESSION_EXPIRED");
    setDisabled(false);
    setStatus("Session expired · enter your PIN to unlock.", "is-error");
    clearPin({ focus: false });
  } else if (sessionInfo.state === "SETUP_REQUIRED") {
    setState("SETUP_REQUIRED");
    setDisabled(false);
    setStatus("Choose four digits to seal your journal.");
    clearPin({ focus: false });
  } else {
    setState("LOCKED");
    setDisabled(false);
    setStatus("");
    clearPin({ focus: false });
  }

  showOverlay();
  return new Promise((resolve) => {
    unlockResolvers.push(resolve);
  });
}

export async function handleSessionExpired() {
  if (state !== "UNLOCKED" || transitioning) return;
  await lockNow({ skipClose: false, reason: "SESSION_EXPIRED" });
}

export async function lockNow({ skipClose = false, reason = "LOCKED" } = {}) {
  if (transitioning) return;
  const wasUnlocked = state === "UNLOCKED";
  const hadOverlay = !overlay.hidden;
  if (!wasUnlocked && !hadOverlay && !beforeLockHook) return;

  transitioning = true;
  clearInterval(lockoutTimer);
  lockoutTimer = 0;
  lockedUntilMs = 0;
  clearExpiryTimer();
  unlockResolvers = [];

  if (lockBtn) {
    lockBtn.disabled = true;
    lockBtn.hidden = true;
  }
  if (flatEl) flatEl.setAttribute("inert", "");
  applyConcealed(true);

  try {
    // 1. Dismiss the PIN screen first if visible, before starting the closing animation.
    if (hadOverlay) {
      await hideOverlayAnimated();
      clearPin({ focus: false });
    } else {
      hideOverlayImmediate();
    }

    // 2. Revoke the server session in parallel with the closing book animation.
    const logoutPromise = wasUnlocked
      ? fetch("/api/auth/logout", {
          method: "POST",
          credentials: "same-origin",
          headers: authHeaders(),
        }).catch(() => {})
      : Promise.resolve();

    // 3. Play the complete closing animation.
    if (beforeLockHook) {
      await beforeLockHook(reason, { skipClose, immediateConceal: false });
    }
    await logoutPromise;

    // 4. Finish in a clean CLOSED state with the PIN screen completely hidden.
    setupPhase = null;
    pendingPin = "";
    for (const fn of lockListeners) fn(reason);
    setState(reason === "SESSION_EXPIRED" ? "SESSION_EXPIRED" : "LOCKED");
    hideOverlayImmediate();
    applyConcealed(true);
  } finally {
    if (lockBtn) lockBtn.disabled = false;
    transitioning = false;
  }
}

// Wire on-screen capsule keypad (numbers 0–9, clear, backspace)
if (keypadEl) {
  keypadEl.addEventListener("pointerdown", (e) => {
    const btn = e.target.closest("button");
    if (btn && !btn.disabled) {
      // Keep focus steady so tapping keys on mobile does not open the OS keyboard
      e.preventDefault();
    }
  });
  keypadEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.disabled || busy || isLockedOut()) return;
    const digit = btn.dataset.digit;
    const action = btn.dataset.action;
    if (digit !== undefined) enterDigit(digit);
    else if (action === "clear") clearPin();
    else if (action === "backspace") deleteLastDigit();
  });
}

// Physical keyboard support even when focus is on the overlay or a keypad button
addEventListener("keydown", (e) => {
  if (overlay.hidden || !overlay.classList.contains("is-visible")) return;
  if (e.target instanceof HTMLInputElement && inputs.includes(e.target)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (/^\d$/.test(e.key)) {
    e.preventDefault();
    e.stopPropagation();
    enterDigit(e.key);
  } else if (e.key === "Backspace") {
    e.preventDefault();
    e.stopPropagation();
    deleteLastDigit();
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    clearPin();
  }
});

// Keep events inside the PIN overlay from triggering diary shortcuts
overlay.addEventListener("keydown", (e) => {
  if (!overlay.hidden) e.stopPropagation();
});

if (lockBtn) {
  lockBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    lockNow();
  });
}

// Start concealed with the PIN screen completely hidden until the book opens.
hideOverlayImmediate();
applyConcealed(true);
