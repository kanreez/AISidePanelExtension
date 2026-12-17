// Background script for AI Browser Extension
// Handles global keyboard shortcuts via commands API + AI API calls

// ============ HELPER: Check if URL is restricted ============
function isRestrictedUrl(url) {
    if (!url) return true;
    return url.startsWith('chrome://') ||
           url.startsWith('brave://') ||
           url.startsWith('edge://') ||
           url.startsWith('about:') ||
           url.startsWith('chrome-extension://') ||
           url.startsWith('moz-extension://');
}

// Debounce timers to prevent double-trigger
const commandTimers = {};

// ============ COMMANDS API - Keyboard Shortcuts ============
chrome.commands.onCommand.addListener((command) => {
    console.log('[AI Browser] Command received:', command);

    if (commandTimers[command]) {
        console.log('[AI Browser] Debounced:', command);
        return;
    }
    commandTimers[command] = setTimeout(() => {
        delete commandTimers[command];
    }, 300);

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (!tabs[0] || !tabs[0].id) return;

        const tab = tabs[0];
        const tabId = tab.id;

        if (isRestrictedUrl(tab.url)) {
            console.log('[AI Browser] Cannot run on restricted page:', tab.url);
            return;
        }

        const sendWithRetry = (message, retries = 2) => {
            chrome.tabs.sendMessage(tabId, message, (response) => {
                if (chrome.runtime.lastError) {
                    console.log('[AI Browser] Message failed, retries left:', retries, chrome.runtime.lastError.message);
                    if (retries > 0) {
                        setTimeout(() => sendWithRetry(message, retries - 1), 150);
                    }
                }
            });
        };

        switch (command) {
            case 'toggle-sidebar':
                // Use native Side Panel API
                chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT });
                break;
            case 'capture-screen':
                captureAndSendToTab(tabId, tab.url);
                break;
            case 'screenshot-prompt':
                // Send directly to sidebar (runtime) - works globally, has correct settings
                chrome.runtime.sendMessage({ action: 'screenshot-prompt' });
                break;
        }
    });
});

// Also open side panel when extension action (toolbar icon) is clicked
chrome.action.onClicked.addListener((tab) => {
    if (!isRestrictedUrl(tab.url)) {
        chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT });
    }
});

// ============ SCREENSHOT CAPTURE ============
async function captureAndSendToTab(tabId, tabUrl) {
    console.log('[AI Browser] captureAndSendToTab called for:', tabUrl);

    if (isRestrictedUrl(tabUrl)) {
        console.log('[AI Browser] Cannot capture restricted page:', tabUrl);
        // Notify sidebar of error
        chrome.runtime.sendMessage({
            action: 'ai-response',
            requestId: 'screenshot-error',
            error: 'Cannot capture restricted page (chrome://, edge://, new tab, etc.)'
        });
        return;
    }

    try {
        const dataUrl = await chrome.tabs.captureVisibleTab(null, { format: 'png', quality: 90 });
        console.log('[AI Browser] Screenshot captured, sending to tab:', tabId);

        chrome.tabs.sendMessage(tabId, {
            action: 'screenshot-captured',
            image: dataUrl
        }, (response) => {
            if (chrome.runtime.lastError) {
                console.log('[AI Browser] Screenshot send failed:', chrome.runtime.lastError.message);
                // Content script might not be loaded - try sending directly to sidebar
                chrome.runtime.sendMessage({
                    action: 'screenshot-captured',
                    image: dataUrl
                });
            }
        });
    } catch (error) {
        console.error('[AI Browser] Screenshot capture failed:', error);
        chrome.runtime.sendMessage({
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
    // Toggle side panel (open/close)
    if (message.action === 'toggle-sidebar') {
        chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT });
        sendResponse({ success: true });
        return true;
    }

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

    // Settings updated - broadcast to all tabs
    if (message.action === 'settings-updated') {
        chrome.tabs.query({}, (tabs) => {
            tabs.forEach(tab => {
                if (tab.id && !isRestrictedUrl(tab.url)) {
                    chrome.tabs.sendMessage(tab.id, message).catch(() => {});
                }
            });
        });
        return false;
    }

    // AI Chat - Text only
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

        // Send response directly to sidebar (runtime) - bypass content script
        chrome.runtime.sendMessage({
            action: 'ai-response',
            requestId: requestId,
            response: response,
            providerUsed: providerUsed
        });

    } catch (error) {
        console.error('[AI Browser] AI error:', error);
        chrome.runtime.sendMessage({
            action: 'ai-response',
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

        // Send response directly to sidebar (runtime) - bypass content script
        chrome.runtime.sendMessage({
            action: 'ai-response',
            requestId: requestId,
            response: response,
            providerUsed: providerUsed
        });

    } catch (error) {
        console.error('[AI Browser] AI+Image error:', error);
        chrome.runtime.sendMessage({
            action: 'ai-response',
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