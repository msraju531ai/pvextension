console.log("✅ Background service worker started");

const DEFAULT_BASE_URL = "https://api-promptvault.g360technologies.com";

async function getManagedConfig() {

  // Priority 1: Chrome/Edge — managed policy (Windows Registry or Mac PLIST via Intune)
  try {
    const managed = await browser.storage.managed.get(["apiUrl", "email"]);
    if (managed?.apiUrl || managed?.email) {
      if (managed.apiUrl) console.log("Using managed Base URL:", managed.apiUrl);
      if (managed.email)  console.log("Using managed email:",    managed.email);
      if (!managed.email) console.warn("No email in managed policy");
      return { baseUrl: managed.apiUrl || DEFAULT_BASE_URL, email: managed.email || null };
    }
  } catch (_) {
    // chrome.storage.managed throws on Safari — expected, fall through.
  }

  // Priority 2: Safari — ask native macOS app (reads Intune-pushed `defaults write`)
  try {
    const response = await browser.runtime.sendNativeMessage(
      "com.g360technologies.airedirector",
      { type: "GET_CONFIG" }
    );
    if (response?.apiUrl) {
      console.log("Using native app Base URL:", response.apiUrl);
      console.log("Using native app email:",    response.email);
      // Cache locally so fallback always has latest value
      await browser.storage.local.set({
        apiUrl: response.apiUrl,
        email:  response.email || ""
      });
      return { baseUrl: response.apiUrl, email: response.email || null };
    }
  } catch (e) {
    // Not Safari, or native messaging unavailable — fall through.
    console.warn("Native messaging unavailable, trying local storage:", e.message);
  }

  // Priority 3: Fallback — chrome.storage.local (manually set or cached from priority 2)
  try {
    const local = await browser.storage.local.get(["apiUrl", "email"]);
    if (!local?.email) console.warn("No email configured; requests will fail until set");
    return { baseUrl: local?.apiUrl || DEFAULT_BASE_URL, email: local?.email || null };
  } catch (error) {
    console.warn("Storage unavailable, using defaults:", error);
    return { baseUrl: DEFAULT_BASE_URL, email: null };
  }
}

async function getConversationHistory(email) {
  try {
    const key = `chat_history_${email}`;
    const result = await chrome.storage.local.get([key, `chat_id_${email}`]);
    return {
      history: result[key] || [],
      chatId: result[`chat_id_${email}`] || null
    };
  } catch (error) {
    console.warn("⚠️ Failed to get conversation history:", error);
    return { history: [], chatId: null };
  }
}

async function saveConversationHistory(email, history, chatId) {
  try {
    const key = `chat_history_${email}`;
    const data = { [key]: history };
    if (chatId) {
      data[`chat_id_${email}`] = chatId;
    }
    await chrome.storage.local.set(data);
    console.log("✅ Conversation history saved locally");
  } catch (error) {
    console.warn("⚠️ Failed to save conversation history:", error);
  }
}

async function saveConversationToAPI(baseUrl, email, history, chatId) {
  try {
    const saveUrl = `${baseUrl}/conversation/save`;
    const payload = {
      email: email,
      history: history
    };
    if (chatId) {
      payload.chat_id = chatId;
    }

    console.log("Saving conversation to API:", saveUrl);
    console.log("Payload:", JSON.stringify(payload));

    const response = await fetch(saveUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    console.log("✅ Conversation saved to API:", data);
    return data.chat_id || chatId;
  } catch (error) {
    console.warn("⚠️ Failed to save conversation to API:", error);
    return chatId;
  }
}

async function clearConversationHistory(email) {
  try {
    const key = `chat_history_${email}`;
    const chatIdKey = `chat_id_${email}`;
    await chrome.storage.local.remove([key, chatIdKey]);
    console.log("✅ Conversation history cleared for new chat");
  } catch (error) {
    console.warn("⚠️ Failed to clear conversation history:", error);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "CHATGPT_PROMPT") {
    handlePrompt(msg, sendResponse);
    return true;
  }
  if (msg.type === "RESET_CHAT") {
    handleResetChat(sendResponse);
    return true;
  }
});

async function handleResetChat(sendResponse) {
  try {
    const config = await getManagedConfig();
    if (config.email) {
      await clearConversationHistory(config.email);
      sendResponse({ success: true });
    } else {
      sendResponse({ success: false });
    }
  } catch (error) {
    console.warn("⚠️ Error resetting chat:", error);
    sendResponse({ success: false });
  }
}

async function handlePrompt(msg, sendResponse) {
  try {
    const config = await getManagedConfig();
    
    if (!config.email) {
      console.log("❌ Email not configured in managed policy");
      sendResponse({ reply: "Email hasn't been set up yet. Please reach out to your administrator to get it configured." });
      return;
    } 
    console.log("Using Base URL:", config.baseUrl);
    console.log("Using email:", config.email); 
    
    const { history, chatId } = await getConversationHistory(config.email);
    console.log("Current history length:", history.length);
    console.log("Current chat_id:", chatId);
    
    const processUrl = `${config.baseUrl}/detection/process-prompt/process-complete`;
    const response = await fetch(processUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: config.email,
        prompt: msg.prompt,
        history: history
      })
    });

    if (!response.ok) {
      if (response.status === 404) {
        try {
          const errorData = await response.json();
          if (errorData.status === "error" && errorData.message) {
            sendResponse({ reply: errorData.message });
            return;
          }
        } catch (parseError) {
          console.log("❌ Failed to parse 404 error response:", parseError);
        }
      }
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    console.log("*****************************************");
    console.log(data);
    
    const assistantResponse = (data.summary?.trim()
      ? "<div><b>SUMMARY : </b></div>" + data.summary + "<br/>"
      : "") + (data.detokenized_response || "");
    
    const userMessage = {
      role: "user",
      content: msg.prompt,
      content_normal: msg.prompt
    };
    
    const assistantMessage = {
      role: "assistant",
      content: data.detokenized_response || "No relevant information found. Please rephrase the prompt for better results."
    };
    
    const updatedHistory = [...history, userMessage, assistantMessage];
    
    const newChatId = await saveConversationToAPI(config.baseUrl, config.email, updatedHistory, chatId);
    
    await saveConversationHistory(config.email, updatedHistory, newChatId);
    
    sendResponse({ reply: assistantResponse });
  } catch (error) {
    console.log("❌ API error:", error);
    sendResponse({ reply: "Search is temporarily down and we couldn't process your request. Please try again in a moment." });
  }
}

// Re-fetch config every 5 minutes to pick up Intune URL changes automatically
// No Safari restart or extension reload needed when IT pushes a new API URL
setInterval(async () => {
  const config = await getManagedConfig();
  console.log("Config refreshed — baseUrl:", config.baseUrl, "| email:", config.email);
}, 300_000);
