console.log("✅ ChatGPT content script loaded");

let lastChatId = null;
let pvNavigationListenersAttached = false;
let pvLastPathSignature = null;

function extractChatId(pathname) {
  const match = pathname.match(/^\/c\/([^\/]+)/);
  return match ? match[1] : null;
}

function resetChatHistory() {
  lastChatId = null;
  console.log("🔄 New chat detected, resetting history");
  chrome.runtime.sendMessage({ type: "RESET_CHAT" }, (response) => {
    if (response?.success) {
      console.log("✅ Chat history reset successfully");
    }
  });
}

function handleConversationSignatureChange() {
  const signature = location.pathname + location.search + location.hash;
  if (signature === pvLastPathSignature) return;
  const previous = pvLastPathSignature;
  pvLastPathSignature = signature;

  // Only reset when navigating away from an existing /c/ conversation
  const wasOnConversation = previous && /^\/c\//.test(previous);
  const isOnConversation = /^\/c\//.test(signature);

  if (wasOnConversation && !isOnConversation) {
    resetChatHistory();
  }
}

function handleNavigationClick(event) {
  const target = event.target?.closest("button, a, div[role='button']");
  if (!target) return;

  const ariaLabel = (target.getAttribute("aria-label") || "").toLowerCase();
  const testId = (target.getAttribute("data-testid") || "").toLowerCase();
  const text = (target.textContent || "").toLowerCase().trim();

  const indicatesNewChat =
    ariaLabel.includes("new chat") ||
    testId.includes("new-chat") ||
    testId.includes("create-new-chat") ||
    text === "new chat";

  if (indicatesNewChat) {
    resetChatHistory();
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

  pvLastPathSignature = location.pathname + location.search + location.hash;
}

/* -------------------------------------------------
   1. HARD BLOCK CHATGPT BACKEND (SAFE)
-------------------------------------------------- */
(() => {
  const originalFetch = window.fetch;
  window.fetch = function (...args) {
    const url = String(args[0] || "");
    if (url.includes("/backend-api/conversation") ||
        url.includes("/backend-api/f/conversation") ||
        url.includes("/backend-api/f/conversation/init") ||
        url.includes("/backend-api/f/conversation/prepare") ||
        url.includes("/backend-api/sentinel/chat-requirements")    
      ) {
      console.warn("⛔ Blocked ChatGPT backend:", url);
      return Promise.resolve(
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      );
    }
    return originalFetch.apply(this, args);
  };
})();

/* -------------------------------------------------
   2. FIND REAL MESSAGE LIST (STABLE)
-------------------------------------------------- */
function getMessageList() {
  // This is the ACTUAL scrolling message list
  return document.querySelector("main > div > div > div");
}

/* -------------------------------------------------
   3. CREATE CHAT BUBBLE (MATCH CHATGPT STYLE)
-------------------------------------------------- */
function createBubble(text, role) {
 document.getElementById('thread-bottom-container')
  .classList.remove('bottom-0');
  const wrapper = document.createElement("div");
  wrapper.style.padding = "0px 0px 25px 0px";
  wrapper.className = "flex w-full max-w-3xl mx-auto my-4";

  if (role === "user") {
    wrapper.style.justifyContent = "flex-end";
  }

  const bubble = document.createElement("div");
  bubble.style.maxWidth = "75%";
  bubble.style.padding = "12px 14px";
  bubble.style.borderRadius = "12px";
  bubble.style.whiteSpace = "pre-wrap";
  bubble.style.fontSize = "15px";
  bubble.style.lineHeight = "1.4";

  // Detect dark mode
  const isDarkMode = document.documentElement.classList.contains('dark') || 
                     window.matchMedia('(prefers-color-scheme: dark)').matches;

  if (role === "user") {
    bubble.style.background = isDarkMode ? "#2f2f2f" : "#f4f4f4";
    bubble.style.color = isDarkMode ? "#ececec" : "#000";
  } else {
    bubble.style.background = isDarkMode ? "#1a3a52" : "#2E6DC7";
    bubble.style.border = isDarkMode ? "1px solid #2a5a7a" : "1px solid #cfe3ff";
    bubble.style.color = isDarkMode ? "#e0e0e0" : "#ffffff";
  }

  bubble.innerHTML = text;
  wrapper.appendChild(bubble);
  return wrapper;
}

let loadingBubble = null;

function showLoading() {
  const list = getMessageList();
  if (!list) return;

  // prevent duplicates
  if (loadingBubble) return;

  const wrapper = document.createElement("div");
  //wrapper.style.padding = "0px 0px 25px 0px";
  wrapper.className = "flex w-full max-w-3xl mx-auto my-4";  
  const bubble = document.createElement("div");
  bubble.style.maxWidth = "75%";
  bubble.style.padding = "12px 14px";
  bubble.style.borderRadius = "12px";
  
  // Detect dark mode
  const isDarkMode = document.documentElement.classList.contains('dark') || 
                     window.matchMedia('(prefers-color-scheme: dark)').matches;
  
  bubble.style.background = isDarkMode ? "#1a3a52" : "#2E6DC7";
  bubble.style.border = isDarkMode ? "1px solid #2a5a7a" : "1px solid #cfe3ff";
  bubble.style.color = isDarkMode ? "#e0e0e0" : "#ffffff";
  bubble.style.display = "flex";
  bubble.style.alignItems = "center";
  bubble.style.gap = "8px";

  bubble.innerHTML = `
    <img
      src="https://i.imgur.com/llF5iyg.gif"
      width="20"
      height="20"
      alt="loading"
    />
    <span>Prompt Vault is processing your prompt…</span>
  `;

  wrapper.appendChild(bubble);
  list.appendChild(wrapper);
  //wrapper.scrollIntoView({ behavior: "smooth", block: "end" });

  loadingBubble = wrapper;
}

function hideLoading() {
  if (loadingBubble) {
    loadingBubble.remove();
    loadingBubble = null;
  }
}


/* -------------------------------------------------
   4. INSERT MESSAGE (BOTTOM + AUTOSCROLL)
-------------------------------------------------- */
function insertMessage(text, role) {
  const list = getMessageList();
  if (!list) return;

  const bubble = createBubble(text, role);
  list.appendChild(bubble);

  // ChatGPT-style autoscroll
 // bubble.scrollIntoView({ behavior: "smooth", block: "end" });
	window.scrollBy({
	  top: 0,
	  left: 0,
	  behavior: "smooth"
	});
}

/* -------------------------------------------------
   5. SEND PROMPT TO NODE ONLY
-------------------------------------------------- */
function sendToNode(prompt) {
  showLoading();
  chrome.runtime.sendMessage(
    { type: "CHATGPT_PROMPT", prompt },
    (response) => {
      hideLoading();
      if (response?.reply) {
        insertMessage(response.reply, "assistant");
      }
    }
  );
}

/* -------------------------------------------------
   6. DETECT NEW CHAT AND RESET HISTORY
   (URL-based fallback for /c/id → /c/id transitions
    that navigation guards may miss)
-------------------------------------------------- */
function detectNewChat() {
  const currentChatId = extractChatId(location.pathname);

  if (currentChatId !== null && currentChatId !== lastChatId) {
    const previousChatId = lastChatId;
    lastChatId = currentChatId;

    if (previousChatId !== null) {
      console.log("🔄 Chat URL changed (old:", previousChatId, "→ new:", currentChatId, "), resetting history");
      chrome.runtime.sendMessage({ type: "RESET_CHAT" }, (response) => {
        if (response?.success) {
          console.log("✅ Chat history reset successfully");
        }
      });
    }
  }
}

/* -------------------------------------------------
   7. INTERCEPT INPUT (ENTER + SEND BUTTON)
-------------------------------------------------- */
function hookInput() {
  initNavigationGuards();
  detectNewChat();
  const textarea = document.getElementById("prompt-textarea");
  if (!textarea || textarea.__hooked) return;
  textarea.__hooked = true;

  const stop = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  // ENTER key
  textarea.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        stop(e);

        const text = textarea.innerText.trim();
        if (!text) return;

        textarea.innerText = "";
        insertMessage(text, "user");
        sendToNode(text);
      }
    },
    true
  );

  // SEND (arrow) button
  const observer = new MutationObserver(() => {
    const btn = document.querySelector("button[data-testid='send-button']");
    if (btn && !btn.__hooked) {
      btn.__hooked = true;
      btn.addEventListener(
        "click",
        (e) => {
          stop(e);

          const text = textarea.innerText.trim();
          if (!text) return;

          textarea.innerText = "";
          insertMessage(text, "user");
          sendToNode(text);
        },
        true
      );
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

/* -------------------------------------------------
   INIT (RELIABLE)
-------------------------------------------------- */
setInterval(hookInput, 500);
setInterval(detectNewChat, 1000);
