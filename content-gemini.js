/* -------------------------------------------------
1. BLOCK NATIVE GENERATION
-------------------------------------------------- */
(() => {
  const originalFetch = window.fetch;
  window.fetch = function (...args) {
    const url = String(args[0]?.url || args[0] || "");
    if (url.includes("BardFrontendService") || url.includes("StreamGenerate")) {
      return Promise.resolve(new Response(JSON.stringify({ candidates: [] }), { status: 200 }));
    }
    return originalFetch.apply(this, args);
  };
})();

/* -------------------------------------------------
2. PIXEL-PERFECT CSS
-------------------------------------------------- */
function injectFinalStyles() {
  if (document.getElementById("pv-fixed-styles")) return;
  const style = document.createElement("style");
  style.id = "pv-fixed-styles";
  style.textContent = `
    /* HIDE GEMINI COMPONENTS THAT CLUTTER THE CENTER */
    modular-zero-state, .zero-state-container, greeting, 
    chat-window .conversation-container, .content-container-inner > .placeholder {
      display: none !important;
    }

    /* THE LAYOUT FIX: Ensure the center area is a flexible column */
    .content-container, main, .chat-view-container {
      display: flex !important;
      flex-direction: column !important;
      height: 100% !important;
      overflow: hidden !important;
    }

    #pv-custom-ui {
      display: flex !important;
      flex-direction: column !important;
      flex: 1 1 auto !important; /* Takes all available space between header and input */
      width: 100% !important;
      max-width: 760px !important;
      margin: 0 auto !important;
      overflow-y: auto !important;
      padding: 20px !important;
      scroll-behavior: smooth !important;
    }
		
	.input-area-container {
		position: relative !important;
		bottom: 0 !important;
		width: 760px !important;
		left: 0 !important;
		right: 0 !important;		
		-webkit-transform: translateY(0%) !important;
		transform: translateY(0%) !important;
	}
    /* MESSAGE BUBBLES */
    .pv-row-user { display: flex; justify-content: flex-end; width: 100%; margin-bottom: 15px; }
    .pv-row-assistant { display: flex; justify-content: flex-start; width: 100%; margin-bottom: 15px; }
    .pv-bubble { max-width: 85%; padding: 12px 18px; border-radius: 20px; font-family: 'Google Sans', sans-serif; line-height: 1.5; font-size: 15px; }
    .pv-user-bubble { padding: 12px 14px;
    border-radius: 12px;
    white-space: pre-wrap;
    font-size: 15px;
    line-height: 1.4;
    background: rgba(0,0,0,0.12);
    color: rgb(0, 0, 0);}
    .pv-assistant-bubble { padding: 12px 14px;
    border-radius: 12px;
    white-space: pre-wrap;
    font-size: 15px;
    line-height: 1.4;
    background: rgb(46, 109, 199);
    border: 1px solid rgb(207, 227, 255);
    color: rgb(255, 255, 255);}

    /* PULSE LOADWHEEL */
    .pv-loadwheel { display: flex; gap: 4px; padding: 10px; }
    .pv-dot { width: 8px; height: 8px; background: #1a73e8; border-radius: 50%; animation: pvPulse 1.2s infinite; }
    .pv-dot:nth-child(2) { animation-delay: 0.2s; }
    .pv-dot:nth-child(3) { animation-delay: 0.4s; }
    @keyframes pvPulse { 0%, 100% { transform: scale(0.6); opacity: 0.4; } 40% { transform: scale(1); opacity: 1; } }
  `;
  document.head.appendChild(style);
}

let pvLastConversationSignature = null;
let pvNavigationListenersAttached = false;

function applyBubbleTheme(bubble, role) {
  const prefersDark =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)")?.matches;
  const isDarkMode = document.documentElement.classList.contains("dark") || prefersDark;

  if (role === "user") {
    bubble.style.background = isDarkMode ? "#2f2f2f" : "#dbdbdb";
    bubble.style.color = isDarkMode ? "#ececec" : "#000000";
    bubble.style.border = "1px solid transparent";
  } else {
    bubble.style.background = isDarkMode ? "#1a3a52" : "#2E6DC7";
    bubble.style.border = isDarkMode ? "1px solid #2a5a7a" : "1px solid #cfe3ff";
    bubble.style.color = isDarkMode ? "#e0e0e0" : "#ffffff";
  }
}

function clearCustomUI() {
  document.getElementById("pv-active-loader")?.remove();
  const container = document.getElementById("pv-custom-ui");
  if (container) {
    container.innerHTML = "";
  }
  console.log("🔄 New chat detected, resetting history");
  chrome.runtime.sendMessage({ type: "RESET_CHAT" }, (response) => {
    if (response?.success) {
      console.log("✅ Chat history reset successfully");
    }
  });
}

function handleConversationSignatureChange() {
  const signature = `${location.pathname}${location.search}${location.hash}`;
  if (signature === pvLastConversationSignature) return;
  pvLastConversationSignature = signature;
  clearCustomUI();
}

function handleNavigationClick(event) {
  const target = event.target?.closest("button, a, div[role='button']");
  if (!target) return;
  const ariaLabel = (target.getAttribute("aria-label") || "").toLowerCase();
  const text = (target.textContent || "").toLowerCase();
  const indicatesNewChat =
    ariaLabel.includes("new chat") ||
    ariaLabel.includes("start new chat") ||
    text.includes("new chat");

  if (indicatesNewChat) {
    clearCustomUI();
  }
}

function initNavigationGuards() {
  if (pvNavigationListenersAttached) return;
  pvNavigationListenersAttached = true;

  const wrapHistoryMethod = (originalFn) => {
    return function (...args) {
      const result = originalFn.apply(this, args);
      handleConversationSignatureChange();
      return result;
    };
  };

  history.pushState = wrapHistoryMethod(history.pushState);
  history.replaceState = wrapHistoryMethod(history.replaceState);
  window.addEventListener("popstate", handleConversationSignatureChange);
  document.addEventListener("click", handleNavigationClick, true);

  handleConversationSignatureChange();
}

/* -------------------------------------------------
3. CORE LOGIC
-------------------------------------------------- */
function insertMessage(text, role) {
  const container = document.getElementById("pv-custom-ui");
  if (!container) return;

  const row = document.createElement("div");
  row.className = role === "user" ? "pv-row-user" : "pv-row-assistant";
  const bubble = document.createElement("div");
  bubble.className = `pv-bubble pv-${role}-bubble`;
  bubble.innerHTML = text;

  applyBubbleTheme(bubble, role);

  row.appendChild(bubble);
  
  container.appendChild(row);
  container.scrollTop = container.scrollHeight; // Always scroll to bottom
}

function showLoading() {
  const container = document.getElementById("pv-custom-ui");
  if (!container) return;

  const loader = document.createElement("div");
  loader.id = "pv-active-loader";
  loader.className = "pv-row-assistant";
  const bubble = document.createElement("div");
  bubble.style.maxWidth = "75%";
  bubble.style.padding = "12px 14px";
  bubble.style.borderRadius = "12px";
  bubble.style.display = "flex";
  bubble.style.alignItems = "center";
  bubble.style.gap = "8px";

  applyBubbleTheme(bubble, "assistant");

  const spinner = document.createElement("img");
  spinner.src = "https://i.imgur.com/llF5iyg.gif";
  spinner.width = 20;
  spinner.height = 20;
  spinner.alt = "loading";

  const label = document.createElement("span");
  label.textContent = "Prompt Vault is processing your prompt…";

  bubble.appendChild(spinner);
  bubble.appendChild(label);
  loader.appendChild(bubble);
  container.appendChild(loader);
  container.scrollTop = container.scrollHeight;
}

/* -------------------------------------------------
4. SAFE DOM INJECTION
-------------------------------------------------- */
function initUI() {
  // 1. Identify the input area and its parent
  const inputContainer = document.querySelector('.input-area-container') || document.querySelector('input-area');
  if (!inputContainer || document.getElementById("pv-custom-ui")) {
    hookInput();
    return;
  }

  // 2. Identify the correct parent to avoid "insertBefore" errors
  const parent = inputContainer.parentNode;
  
  injectFinalStyles();
  initNavigationGuards();
  const ui = document.createElement("div");
  ui.id = "pv-custom-ui";
  
  // Insert BEFORE the input area so the input stays at the bottom
  parent.insertBefore(ui, inputContainer);
}

function hookInput() {
  const nativeInput = document.querySelector(".ql-editor[contenteditable='true']");
  if (!nativeInput || nativeInput.__pvHooked) return;
  nativeInput.__pvHooked = true;

  nativeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const text = nativeInput.innerText.trim();
      if (!text) return;

      nativeInput.innerHTML = ""; // Clear input
      insertMessage(text, "user");
      
      showLoading(); // Pulse animation
      chrome.runtime.sendMessage({ type: "CHATGPT_PROMPT", prompt: text }, (res) => {
        document.getElementById("pv-active-loader")?.remove();
        if (res?.reply) insertMessage(res.reply, "assistant");
      });
    }
  });
}

// Check every second to handle navigation/new chats
setInterval(initUI, 1000);