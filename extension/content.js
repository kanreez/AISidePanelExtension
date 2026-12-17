// Content Script - AI Browser Extension
// Handles: screenshot capture forwarding to side panel, AI communication
// Namespace to avoid conflicts with page globals and double-injection
window.__AIBrowserExt = window.__AIBrowserExt || {};
const Ext = window.__AIBrowserExt;

// Prevent double-initialization
if (Ext.initialized) {
    console.log('[AI Browser] Already initialized, skipping');
}
Ext.initialized = true;

console.log('[AI Browser] Content script LOADED on:', location.href);

// ============ STATE ============
Ext.settings = {};
Ext.lastScreenshot = null;

// Load settings from storage (new format: both API keys)
chrome.storage.local.get(['groqApiKey', 'groqModel', 'geminiApiKey', 'geminiModel', 'provider', 'customPrompt'], (result) => {
    Ext.settings = {
        groqApiKey: result.groqApiKey || '',
        groqModel: result.groqModel || 'qwen/qwen3.8-27b',
        geminiApiKey: result.geminiApiKey || '',
        geminiModel: result.geminiModel || 'gemini-3.5-flash-lite',
        provider: result.provider || 'gemini',
        customPrompt: result.customPrompt || 'Analyze this screenshot and provide insights:'
    };
});

// Listen for messages from background
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'settings-updated') {
        Ext.settings = {
            groqApiKey: message.groqApiKey || '',
            groqModel: message.groqModel || 'qwen/qwen3.8-27b',
            geminiApiKey: message.geminiApiKey || '',
            geminiModel: message.geminiModel || 'gemini-3.5-flash-lite',
            provider: message.provider || 'gemini',
            customPrompt: message.customPrompt || 'Analyze this screenshot and provide insights:'
        };
    }
    if (message.action === 'screenshot-captured') {
        console.log('[AI Browser] Content script received screenshot-captured');
        // Store screenshot and forward to side panel
        Ext.lastScreenshot = message.image;
        chrome.runtime.sendMessage({
            action: 'screenshot-captured',
            image: message.image
        }, (response) => {
            console.log('[AI Browser] Content script forwarded screenshot to sidebar, response:', response);
        });
    }
    if (message.action === 'screenshot-prompt') {
        handleScreenshotPrompt();
    }
    // ai-response now sent directly from background to sidebar (runtime)
    // No forwarding needed
});

// ============ SCREENSHOT HANDLING ============
function handleScreenshotPrompt() {
    if (!Ext.lastScreenshot) {
        console.log('[AI Browser] No screenshot available for Alt+L');
        return;
    }

    const customPrompt = Ext.settings.customPrompt || 'Analyze this screenshot and provide insights:';
    const requestId = Date.now().toString();

    chrome.runtime.sendMessage({
        action: 'ask-ai-with-image',
        requestId: requestId,
        prompt: customPrompt,
        imageUrl: Ext.lastScreenshot,
        settings: Ext.settings
    });
}