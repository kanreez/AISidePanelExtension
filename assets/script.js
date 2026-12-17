// AI Browser - Main Script
// Features: Alt+Q sidebar, Alt+P screenshot, Alt+L custom prompt screenshot

// Configuration - AI API settings (to be filled by user)
const AI_CONFIG = {
    apiKey: '',           // Primary API key (Gemini)
    groqApiKey: '',       // Fallback API key (Groq)
    provider: 'gemini',   // Primary provider
    model: '',            // Primary model (Gemini)
    fallbackModel: '',    // Fallback model (Groq)
    customPrompt: ''      // Custom prompt from settings
};

// State
let isSidebarOpen = false;
let lastScreenshot = null;

// Initialize the application
document.addEventListener('DOMContentLoaded', () => {
    // Register global keyboard shortcuts
    registerGlobalShortcuts();

    // Initialize UI elements
    initUI();
});

// Register Alt+Q, Alt+P, Alt+L global shortcuts
function registerGlobalShortcuts() {
    // We'll use keyboard event listener for simplicity
    // In a real Electron app, this would use native API
    document.addEventListener('keydown', (e) => {
        // Check for Alt key combinations
        if (e.altKey) {
            if (e.key === 'q') {
                e.preventDefault();
                toggleSidebar();
            } else if (e.key === 'p') {
                e.preventDefault();
                captureScreen();
            } else if (e.key === 'l') {
                e.preventDefault();
                sendScreenshotWithPrompt();
            }
        }
    });
}

// Toggle AI sidebar
function toggleSidebar() {
    const sidebar = document.getElementById('ai-sidebar');
    const mainContent = document.querySelector('.main-content');

    isSidebarOpen = !isSidebarOpen;
    sidebar.classList.toggle('open', isSidebarOpen);
    mainContent.classList.toggle('open', isSidebarOpen);

    if (isSidebarOpen) {
        // Focus the input field
        const input = document.getElementById('user-input');
        input.focus();
    }
}

// Capture screen and send to AI
async function captureScreen() {
    try {
        // Use chrome tabs API or native capture
        // In Electron, this would use captureVisibleTab
        // For now, use the built-in method
        const screenshot = await chrome.tabs.captureVisibleTab();
        lastScreenshot = screenshot;

        // Show screenshot preview
        const placeholder = document.getElementById('screenshot-placeholder');
        placeholder.innerHTML = `
            <img src="${screenshot}" alt="Captured screenshot" style="max-width: 100%; max-height: 400px; border-radius: 8px;">
        `;
        placeholder.style.border = 'none';

        // Auto-open sidebar with screenshot context
        toggleSidebar();
        document.getElementById('user-input').focus();
    } catch (error) {
        console.error('Screenshot capture failed:', error);
        alert('Failed to capture screen. Please ensure this is run in a browser context.');
    }
}

// Send screenshot with custom prompt
async function sendScreenshotWithPrompt() {
    const customPrompt = document.getElementById('custom-prompt').value || AI_CONFIG.customPrompt;

    if (!lastScreenshot) {
        alert('Please capture a screen first using Alt+P');
        return;
    }

    if (!customPrompt) {
        alert('Please set a custom prompt in settings');
        return;
    }

    // Show loading state
    const sendBtn = document.querySelector('.send-btn');
    const originalText = sendBtn.textContent;
    sendBtn.textContent = 'Sending...';
    sendBtn.disabled = true;

    try {
        // Send to AI provider
        await sendToAI(lastScreenshot, customPrompt);
        alert('Screenshot sent to AI successfully!');
    } catch (error) {
        console.error('Failed to send to AI:', error);
        alert('Failed to send screenshot to AI. Check your API keys.');
    } finally {
        sendBtn.textContent = originalText;
        sendBtn.disabled = false;
    }
}

// Send message to AI
async function sendMessage() {
    const input = document.getElementById('user-input');
    const message = input.value.trim();

    if (!message) return;

    // Display user message
    addChatMessage(message, 'user');
    input.value = '';

    // Show typing indicator
    showTypingIndicator();

    // Send to AI provider
    try {
        const response = await sendToAI(message);
        removeTypingIndicator();
        addChatMessage(response, 'ai');
    } catch (error) {
        removeTypingIndicator();
        addChatMessage('Sorry, I encountered an error. Please check your API keys.', 'ai');
        console.error('AI error:', error);
    }
}

// Add message to chat
function addChatMessage(message, type) {
    const chatArea = document.getElementById('chat-area');
    const msgDiv = document.createElement('div');
    msgDiv.className = `chat-message ${type}`;
    msgDiv.textContent = message;
    chatArea.appendChild(msgDiv);
    chatArea.scrollTop = chatArea.scrollHeight;
}

// Show typing indicator
function showTypingIndicator() {
    const chatArea = document.getElementById('chat-area');
    const indicator = document.createElement('div');
    indicator.className = 'chat-message ai';
    indicator.id = 'typing-indicator';
    indicator.innerHTML = 'AI is typing...';
    chatArea.appendChild(indicator);
    chatArea.scrollTop = chatArea.scrollHeight;
}

// Remove typing indicator
function removeTypingIndicator() {
    const indicator = document.getElementById('typing-indicator');
    if (indicator) {
        indicator.remove();
    }
}

// Send to AI provider with fallback (Gemini primary, Groq fallback)
async function sendToAI(content, prompt = AI_CONFIG.customPrompt) {
    const apiKey = AI_CONFIG.apiKey;
    const groqApiKey = AI_CONFIG.groqApiKey;
    const model = AI_CONFIG.model;
    const fallbackModel = AI_CONFIG.fallbackModel;

    if (!apiKey && !groqApiKey) {
        throw new Error('No API keys configured. Please set your Gemini and/or Groq API keys.');
    }

    if (!model && !fallbackModel) {
        throw new Error('No models selected. Please configure models in settings.');
    }

    const fullPrompt = `${prompt || ''}${content || ''}`;

    // Try primary provider (Gemini) first
    if (apiKey && model) {
        try {
            return await callGemini(apiKey, model, fullPrompt);
        } catch (error) {
            console.warn('Gemini request failed, falling back to Groq:', error.message);
            // Fall through to Groq fallback
        }
    }

    // Fallback to Groq
    if (groqApiKey && fallbackModel) {
        try {
            return await callGroq(groqApiKey, fallbackModel, fullPrompt);
        } catch (error) {
            console.error('Groq fallback also failed:', error.message);
            throw new Error(`Both providers failed. Primary: ${error.message}`);
        }
    }

    // If we get here, primary failed and no fallback configured
    throw new Error('Primary provider failed and no fallback configured. Please check your API keys.');
}

// Call Gemini API
async function callGemini(apiKey, model, prompt) {
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const payload = {
        contents: [{
            parts: [{ text: prompt }]
        }]
    };

    const response = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error?.message || 'Gemini API request failed');
    }

    const data = await response.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || 'No response';
}

// Call Groq API
async function callGroq(apiKey, model, prompt) {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: model,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.7
        })
    });

    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error?.message || 'Groq API request failed');
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || 'No response';
}

// Initialize UI elements
function initUI() {
    // Load settings from localStorage if available
    const savedSettings = localStorage.getItem('ai-browser-settings');
    if (savedSettings) {
        const settings = JSON.parse(savedSettings);
        AI_CONFIG.apiKey = settings.apiKey || '';
        AI_CONFIG.groqApiKey = settings.groqApiKey || '';
        AI_CONFIG.provider = settings.provider || 'gemini';
        AI_CONFIG.model = settings.model || '';
        AI_CONFIG.fallbackModel = settings.fallbackModel || '';
        AI_CONFIG.customPrompt = settings.customPrompt || '';

        // Update UI to reflect settings
        updateSettingsUI();
    }

    // Set up custom prompt input
    const customPromptInput = document.getElementById('custom-prompt');
    if (customPromptInput) {
        customPromptInput.value = AI_CONFIG.customPrompt;
    }
}

// Update settings UI
function updateSettingsUI() {
    // This would update the UI based on loaded settings
    // In a real app, this would connect to a settings panel
    console.log('Settings loaded:', AI_CONFIG);
}