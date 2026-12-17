// Popup Script - Handles settings UI (Gemini primary, Groq fallback)

// DOM Elements
const saveBtn = document.getElementById('save-btn');
const saveStatus = document.getElementById('save-status');

// Input elements
const groqApiKeyInput = document.getElementById('groq-api-key');
const groqModelInput = document.getElementById('groq-model');
const geminiApiKeyInput = document.getElementById('gemini-api-key');
const geminiModelInput = document.getElementById('gemini-model');
const customPromptInput = document.getElementById('custom-prompt');

// Show status message
function showStatus(message, isError = false) {
    saveStatus.textContent = message;
    saveStatus.className = 'save-status ' + (isError ? 'error' : 'success');
    saveStatus.hidden = false;

    // Auto-hide after 3 seconds
    setTimeout(() => {
        saveStatus.hidden = true;
    }, 3000);
}

// Save settings to storage - both providers for fallback
async function saveSettings() {
    const groqApiKey = groqApiKeyInput.value.trim();
    const groqModel = groqModelInput.value.trim();
    const geminiApiKey = geminiApiKeyInput.value.trim();
    const geminiModel = geminiModelInput.value.trim();
    const customPrompt = customPromptInput.value.trim();

    // Validate - require at least one provider
    if (!geminiApiKey && !groqApiKey) {
        showStatus('Please enter at least one API key (Gemini or Groq)', true);
        return;
    }
    if (!geminiApiKey) {
        showStatus('Warning: No Gemini key - Groq will be used as primary', true);
    }
    if (!groqApiKey) {
        showStatus('Warning: No Groq key - no fallback if Gemini fails', true);
    }

    // Disable button during save
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    try {
        // Store both API keys - provider field kept for compatibility but not used for fallback logic
        await chrome.storage.local.set({
            groqApiKey: groqApiKey,
            groqModel: groqModel || 'qwen/qwen3.8-27b',
            geminiApiKey: geminiApiKey,
            geminiModel: geminiModel || 'gemini-3.5-flash-lite',
            provider: 'gemini',  // Fixed to gemini as primary
            customPrompt: customPrompt || 'Analyze this screenshot and provide insights:'
        });

        // Notify background script and content script
        chrome.runtime.sendMessage({
            action: 'settings-updated',
            provider: 'gemini',
            groqApiKey: groqApiKey,
            groqModel: groqModel || 'qwen/qwen3.8-27b',
            geminiApiKey: geminiApiKey,
            geminiModel: geminiModel || 'gemini-3.5-flash-lite',
            customPrompt: customPrompt || 'Analyze this screenshot and provide insights:'
        });

        showStatus('Settings saved successfully!');
    } catch (error) {
        console.error('Save failed:', error);
        showStatus('Failed to save: ' + error.message, true);
    } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Settings';
    }
}

// Load existing settings on popup open
document.addEventListener('DOMContentLoaded', async () => {
    try {
        const result = await chrome.storage.local.get([
            'groqApiKey', 'groqModel',
            'geminiApiKey', 'geminiModel',
            'provider', 'customPrompt'
        ]);

        // Fill in existing values
        if (result.groqApiKey) groqApiKeyInput.value = result.groqApiKey;
        if (result.groqModel) groqModelInput.value = result.groqModel;
        if (result.geminiApiKey) geminiApiKeyInput.value = result.geminiApiKey;
        if (result.geminiModel) geminiModelInput.value = result.geminiModel;
        if (result.customPrompt) customPromptInput.value = result.customPrompt;
    } catch (error) {
        console.error('Load failed:', error);
        showStatus('Failed to load settings', true);
    }
});

// Save button click
saveBtn.addEventListener('click', saveSettings);

// Enter key in inputs triggers save
[groqApiKeyInput, groqModelInput, geminiApiKeyInput, geminiModelInput, customPromptInput].forEach(input => {
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            saveSettings();
        }
    });
});