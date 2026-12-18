// Background script for AI Browser Extension
// Handles global keyboard shortcuts via commands API + AI API calls.
// The sidebar is injected into pages by the content script; this script
// routes commands/messages to the content script of the active tab.

// ============ HELPERS ============

// Check if URL is a restricted page where content scripts cannot run
function isRestrictedUrl(url) {
    if (!url) return true;
    return url.startsWith('chrome://') ||
           url.startsWith('brave://') ||
           url.startsWith('edge://') ||
           url.startsWith('about:') ||
           url.startsWith('chrome-extension://') ||
           url.startsWith('moz-extension://') ||
           url.startsWith('devtools://') ||
           url.startsWith('view-source:');
}

// Send a message to a tab's content script. Retries twice on failure
// (content script may not be loaded yet, e.g. right after navigation).
// If no receiver exists at all — the tab was open before the extension was
// installed/reloaded, so its content script is missing or orphaned — the
// content script is re-injected and the message is retried once more, so
// shortcuts keep working without the user reloading the page.
function sendToTab(tabId, message, retries = 2, allowRepair = true) {
    chrome.tabs.sendMessage(tabId, message, (response) => {
        if (!chrome.runtime.lastError) return;
        const err = chrome.runtime.lastError.message || "";
        if (retries > 0) {
            setTimeout(() => sendToTab(tabId, message, retries - 1, allowRepair), 150);
            return;
        }
        if (allowRepair && /Receiving end does not exist|Could not establish connection/i.test(err)) {
            repairContentScript(tabId).then((repaired) => {
                if (repaired) {
                    // Let the re-injected script restore its state (visibility
                    // sync from storage) before toggling, so the command flips
                    // a settled state instead of racing it.
                    setTimeout(() => sendToTab(tabId, message, 0, false), 200);
                } else {
                    console.warn('[AI Browser] No content script in tab', tabId, '-', err);
                }
            });
        } else {
            console.log('[AI Browser] Message to tab failed:', err);
        }
    });
}

// Re-inject content.js into a tab whose content script is missing or was
// orphaned by an extension reload. The stale init guard and orphaned iframe
// from the dead instance are removed first so the fresh script initializes.
async function repairContentScript(tabId) {
    try {
        await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
                delete window.__AIBrowserSidebar;
                // The sidebar now lives in a closed shadow root on this host;
                // the light-DOM iframe id from older versions is cleaned too.
                const host = document.getElementById('ai-sidebar-host');
                if (host) host.remove();
                const frame = document.getElementById('ai-sidebar-frame');
                if (frame) frame.remove();
            }
        });
        // A missing content script also means its stylesheet is missing;
        // re-insert it so the hardened #ai-sidebar-frame rules apply.
        await chrome.scripting.insertCSS({ target: { tabId }, files: ["content.css"] });
        await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
        console.log('[AI Browser] Re-injected content script into tab', tabId);
        return true;
    } catch (e) {
        console.warn('[AI Browser] Content script repair failed for tab', tabId, ':', e.message);
        return false;
    }
}

// Resolve the active tab of the current window. Returns null when the
// page is restricted (no content script can run there).
function getActiveTab() {
    return new Promise((resolve) => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            const tab = tabs[0];
            if (!tab || tab.id == null || isRestrictedUrl(tab.url)) {
                resolve(null);
                return;
            }
            resolve(tab);
        });
    });
}

// ============ COMMANDS API - Keyboard Shortcuts ============
chrome.commands.onCommand.addListener(async (command) => {
    console.log('[AI Browser] Command received:', command);

    const tab = await getActiveTab();
    if (!tab) {
        console.log('[AI Browser] Active page is restricted; sidebar commands unavailable.');
        return;
    }

    switch (command) {
        case 'toggle-sidebar':
            // Show/hide the injected sidebar
            sendToTab(tab.id, { action: 'toggle-sidebar' });
            break;
        case 'hide-sidebar':
            // Toggle the white overlay sheet over the sidebar content
            sendToTab(tab.id, { action: 'toggle-overlay' });
            break;
        case 'capture-screen':
            captureAndSendToTab(tab.id, tab.url);
            break;
        case 'screenshot-prompt':
            // Sidebar keeps the captured screenshot; just tell it to send
            sendToTab(tab.id, { action: 'screenshot-prompt' });
            break;
    }
});

// Note: the toolbar icon opens the settings popup (default_popup in the
// manifest), so action.onClicked never fires. The sidebar is toggled via
// the Alt+Q command, routed to the active tab's content script above.

// ============ SCREENSHOT CAPTURE ============
async function captureAndSendToTab(tabId, tabUrl) {
    console.log('[AI Browser] captureAndSendToTab called for:', tabUrl);

    if (isRestrictedUrl(tabUrl)) {
        console.log('[AI Browser] Cannot capture restricted page:', tabUrl);
        sendToTab(tabId, {
            action: 'ai-response',
            requestId: 'screenshot-error',
            error: 'Cannot capture restricted page (chrome://, edge://, new tab, etc.)'
        });
        return;
    }

    try {
        const dataUrl = await chrome.tabs.captureVisibleTab(null, { format: 'png', quality: 90 });
        console.log('[AI Browser] Screenshot captured, sending to tab', tabId);

        // Route through the content script so it reaches the injected sidebar
        sendToTab(tabId, { action: 'screenshot-captured', image: dataUrl });
    } catch (error) {
        console.error('[AI Browser] Screenshot capture failed:', error);
        sendToTab(tabId, {
            action: 'ai-response',
            requestId: 'screenshot-error',
            error: 'Screenshot failed: ' + error.message
        });
    }
}

// ============ AI API CALLS ============
const FETCH_TIMEOUT = 30000; // 30 seconds

function fetchWithTimeout(url, options, timeout = FETCH_TIMEOUT) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(id));
}

async function callGroqAPI(message, apiKey, model) {
    const res = await fetchWithRetry('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: model || 'qwen/qwen3.8-27b',
            messages: [{ role: 'user', content: message }],
            temperature: 0.7,
            max_tokens: 800  // Reduced for free tier (1000 OTPM limit)
        })
    });

    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error?.message || `Groq API error: ${res.status}`);
    }

    const data = await res.json();
    return data.choices?.[0]?.message?.content || 'No response';
}

async function callGeminiAPI(message, apiKey, model) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-3.5-flash-lite'}:generateContent?key=${apiKey}`;
    const payload = {
        contents: [{ parts: [{ text: message }] }],
        generationConfig: { maxOutputTokens: 2048, temperature: 0.7 }
    };

    const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error?.message || `Gemini API error: ${res.status}`);
    }

    const data = await res.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || 'No response';
}

// Compress/resize image to reduce token usage (max 1024px, quality 0.7)
async function compressImage(dataUrl, maxDimension = 1024, quality = 0.7) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            let { width, height } = img;
            if (width > maxDimension || height > maxDimension) {
                if (width > height) {
                    height = Math.round(height * maxDimension / width);
                    width = maxDimension;
                } else {
                    width = Math.round(width * maxDimension / height);
                    height = maxDimension;
                }
            }
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = dataUrl;
    });
}

// Fetch with retry for 429 rate limits
async function fetchWithRetry(url, options, maxRetries = 2) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const res = await fetchWithTimeout(url, options);

        if (res.status === 429) {
            const retryAfter = res.headers.get('retry-after');
            const waitMs = retryAfter ? parseInt(retryAfter) * 1000 : 2000 * (attempt + 1);
            console.warn(`[AI Browser] Rate limited (429), waiting ${waitMs}ms before retry ${attempt + 1}/${maxRetries}`);
            if (attempt < maxRetries) {
                await new Promise(r => setTimeout(r, waitMs));
                continue;
            }
        }
        return res;
    }
    return fetchWithTimeout(url, options); // Final attempt
}

async function callGroqWithImage(prompt, apiKey, model, imageDataUrl) {
    // Compress image to reduce tokens
    const compressedDataUrl = await compressImage(imageDataUrl, 1024, 0.7);
    const base64 = compressedDataUrl.split(',')[1];

    const res = await fetchWithRetry('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: model || 'qwen/qwen3.8-27b',
            messages: [{
                role: 'user',
                content: [
                    { type: 'text', text: prompt },
                    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }
                ]
            }],
            temperature: 0.7,
            max_tokens: 800  // Reduced for free tier (1000 OTPM limit)
        })
    });

    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error?.message || `Groq Vision API error: ${res.status}`);
    }

    const data = await res.json();
    return data.choices?.[0]?.message?.content || 'No response';
}

async function callGeminiWithImage(prompt, apiKey, model, imageDataUrl) {
    const base64 = imageDataUrl.split(',')[1];

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-3.5-flash-lite'}:generateContent?key=${apiKey}`;
    const payload = {
        contents: [{
            parts: [
                { text: prompt },
                { inline_data: { mime_type: 'image/png', data: base64 } }
            ]
        }],
        generationConfig: { maxOutputTokens: 2048, temperature: 0.7 }
    };

    const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error?.message || `Gemini Vision API error: ${res.status}`);
    }

    const data = await res.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || 'No response';
}

// ============ MESSAGE HANDLER ============
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Get settings - return both providers' keys for fallback logic
    if (message.action === 'get-settings') {
        chrome.storage.local.get(['groqApiKey', 'groqModel', 'geminiApiKey', 'geminiModel', 'provider', 'customPrompt'], (result) => {
            sendResponse({
                groqApiKey: result.groqApiKey || '',
                groqModel: result.groqModel || 'qwen/qwen3.8-27b',
                geminiApiKey: result.geminiApiKey || '',
                geminiModel: result.geminiModel || 'gemini-3.5-flash-lite',
                provider: result.provider || 'gemini',  // Default to gemini as primary
                customPrompt: result.customPrompt || 'Analyze this screenshot and provide insights:'
            });
        });
        return true;
    }

    // Settings updated - broadcast to all tabs' content scripts
    if (message.action === 'settings-updated') {
        chrome.tabs.query({}, (tabs) => {
            tabs.forEach(tab => {
                if (tab.id && !isRestrictedUrl(tab.url)) {
                    sendToTab(tab.id, message);
                }
            });
        });
        return false;
    }

    // AI Chat - Text only (sent by the injected sidebar via content script)
    if (message.action === 'ask-ai') {
        handleAskAI(message, sender);
        return true; // Async response
    }

    // AI Chat - With Image
    if (message.action === 'ask-ai-with-image') {
        handleAskAIWithImage(message, sender);
        return true; // Async response
    }

    return false;
});

// Deliver an AI result back to the tab that asked (via its content script)
function respondToTab(sender, payload) {
    if (sender.tab && sender.tab.id != null) {
        sendToTab(sender.tab.id, { action: 'ai-response', ...payload });
    } else {
        // No tab context (e.g. popup) - fall back to runtime broadcast
        chrome.runtime.sendMessage({ action: 'ai-response', ...payload }, () => { void chrome.runtime.lastError; });
    }
}

async function handleAskAI(message, sender) {
    const { requestId, message: userMessage, settings } = message;

    try {
        console.log('[AI Browser] Processing AI request:', requestId);

        // Get both API keys and models from settings
        const geminiApiKey = settings.geminiApiKey;
        const groqApiKey = settings.groqApiKey;
        const geminiModel = settings.geminiModel || 'gemini-3.5-flash-lite';
        const groqModel = settings.groqModel || 'qwen/qwen3.8-27b';

        console.log('[AI Browser] Using models:', { geminiModel, groqModel });

        if (!geminiApiKey && !groqApiKey) {
            throw new Error('No API keys configured. Open extension popup to add them.');
        }

        let response;
        let providerUsed = '';
        let lastError = null;

        // Try primary provider: Gemini first
        if (geminiApiKey) {
            try {
                console.log('[AI Browser] Trying primary provider: Gemini with model:', geminiModel);
                response = await callGeminiAPI(userMessage, geminiApiKey, geminiModel);
                providerUsed = 'gemini';
                console.log('[AI Browser] Gemini succeeded');
            } catch (error) {
                console.warn('[AI Browser] Gemini failed, falling back to Groq:', error.message);
                lastError = error;
                // Fall through to Groq fallback
            }
        }

        // Fallback to Groq if Gemini failed or not configured
        if (!response && groqApiKey) {
            try {
                console.log('[AI Browser] Trying fallback provider: Groq');
                response = await callGroqAPI(userMessage, groqApiKey, groqModel);
                providerUsed = 'groq';
                console.log('[AI Browser] Groq fallback succeeded');
            } catch (error) {
                console.error('[AI Browser] Groq fallback also failed:', error.message);
                throw new Error(`Both providers failed. Primary (Gemini): ${lastError?.message || 'not configured'}, Fallback (Groq): ${error.message}`);
            }
        }

        if (!response) {
            throw new Error('No provider available. Configure at least one API key.');
        }

        console.log('[AI Browser] AI response received via:', providerUsed, 'for:', requestId);

        respondToTab(sender, {
            requestId: requestId,
            response: response,
            providerUsed: providerUsed
        });

    } catch (error) {
        console.error('[AI Browser] AI error:', error);
        respondToTab(sender, {
            requestId: requestId,
            error: error.message
        });
    }
}

async function handleAskAIWithImage(message, sender) {
    const { requestId, prompt, imageUrl, settings } = message;

    try {
        console.log('[AI Browser] Processing AI+Image request:', requestId);

        // Get both API keys and models from settings
        const geminiApiKey = settings.geminiApiKey;
        const groqApiKey = settings.groqApiKey;
        const geminiModel = settings.geminiModel || 'gemini-3.5-flash-lite';
        const groqModel = settings.groqModel || 'qwen/qwen3.8-27b';

        console.log('[AI Browser] Using vision models:', { geminiModel, groqModel });

        if (!geminiApiKey && !groqApiKey) {
            throw new Error('No API keys configured. Open extension popup to add them.');
        }

        let response;
        let providerUsed = '';
        let lastError = null;

        // Try primary provider: Gemini first
        if (geminiApiKey) {
            try {
                console.log('[AI Browser] Trying primary provider: Gemini (vision) with model:', geminiModel);
                response = await callGeminiWithImage(prompt, geminiApiKey, geminiModel, imageUrl);
                providerUsed = 'gemini';
                console.log('[AI Browser] Gemini vision succeeded');
            } catch (error) {
                console.warn('[AI Browser] Gemini vision failed, falling back to Groq:', error.message);
                lastError = error;
                // Fall through to Groq fallback
            }
        }

        // Fallback to Groq if Gemini failed or not configured
        if (!response && groqApiKey) {
            try {
                console.log('[AI Browser] Trying fallback provider: Groq (vision)');
                response = await callGroqWithImage(prompt, groqApiKey, groqModel, imageUrl);
                providerUsed = 'groq';
                console.log('[AI Browser] Groq vision fallback succeeded');
            } catch (error) {
                console.error('[AI Browser] Groq vision fallback also failed:', error.message);
                throw new Error(`Both vision providers failed. Primary (Gemini): ${lastError?.message || 'not configured'}, Fallback (Groq): ${error.message}`);
            }
        }

        if (!response) {
            throw new Error('No vision provider available. Configure at least one API key.');
        }

        console.log('[AI Browser] AI+Image response received via:', providerUsed, 'for:', requestId);

        respondToTab(sender, {
            requestId: requestId,
            response: response,
            providerUsed: providerUsed
        });

    } catch (error) {
        console.error('[AI Browser] AI+Image error:', error);
        respondToTab(sender, {
            requestId: requestId,
            error: error.message
        });
    }
}

// ============ EXTENSION INSTALL/UPDATE ============
chrome.runtime.onInstalled.addListener((details) => {
    console.log('[AI Browser] Extension installed/updated:', details.reason);

    if (details.reason === 'install') {
        chrome.storage.local.set({
            groqApiKey: '',
            groqModel: 'qwen/qwen3.8-27b',
            geminiApiKey: '',
            geminiModel: 'gemini-3.5-flash-lite',
            provider: 'gemini',  // Default to Gemini as primary
            customPrompt: 'Analyze this screenshot and provide insights:'
        });
    }
});