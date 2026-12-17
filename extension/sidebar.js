// Sidebar Script - AI Browser Extension (runs in native Side Panel)
// Handles: AI chat, screenshot status, communication with background

// ============ MARKDOWN RENDERER (Safe, CSP-compliant) ============
const MarkdownRenderer = (() => {
    // HTML escape function for sanitization
    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // Sanitize HTML - only allow safe tags and attributes
    function sanitizeHtml(html) {
        const allowedTags = new Set([
            'p', 'br', 'strong', 'em', 'del', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
            'ul', 'ol', 'li', 'blockquote', 'a', 'code', 'pre', 'table', 'thead',
            'tbody', 'tr', 'th', 'td', 'hr'
        ]);
        const allowedAttrs = new Set(['href', 'target', 'rel']);

        const template = document.createElement('template');
        template.innerHTML = html;

        function sanitizeNode(node) {
            if (node.nodeType === Node.TEXT_NODE) return node;

            if (node.nodeType === Node.ELEMENT_NODE) {
                const tagName = node.tagName.toLowerCase();
                if (!allowedTags.has(tagName)) {
                    // Replace with text content
                    const text = document.createTextNode(node.textContent);
                    return text;
                }

                // Sanitize attributes
                const attrsToRemove = [];
                for (const attr of node.attributes) {
                    if (!allowedAttrs.has(attr.name.toLowerCase())) {
                        attrsToRemove.push(attr.name);
                    }
                }
                attrsToRemove.forEach(name => node.removeAttribute(name));

                // Add security attributes for links
                if (tagName === 'a' && node.hasAttribute('href')) {
                    node.setAttribute('target', '_blank');
                    node.setAttribute('rel', 'noopener noreferrer');
                }

                // Recursively sanitize children
                for (const child of Array.from(node.childNodes)) {
                    const sanitized = sanitizeNode(child);
                    if (sanitized !== child) {
                        node.replaceChild(sanitized, child);
                    }
                }
                return node;
            }
            return node;
        }

        sanitizeNode(template.content);
        return template.innerHTML;
    }

    // Main render function
    function render(markdown) {
        if (!markdown || typeof markdown !== 'string') return '';

        // Step 1: Protect fenced code blocks
        const codeBlocks = [];
        let protectedText = markdown.replace(/```(\w*)\n([\s\S]*?)```/g, (match, lang, code) => {
            const placeholder = `\u0000CODE_BLOCK_${codeBlocks.length}\u0000`;
            codeBlocks.push({ lang: lang || '', code: code.trim() });
            return placeholder;
        });

        // Step 2: Protect inline code
        const inlineCodes = [];
        protectedText = protectedText.replace(/`([^`\n]+)`/g, (match, code) => {
            const placeholder = `\u0000INLINE_CODE_${inlineCodes.length}\u0000`;
            inlineCodes.push(code);
            return placeholder;
        });

        // Step 3: Process markdown (outside code blocks)
        let html = protectedText;

        // Headings (###, ##, #)
        html = html.replace(/^### (.*$)/gm, '<h3>$1</h3>');
        html = html.replace(/^## (.*$)/gm, '<h2>$1</h2>');
        html = html.replace(/^# (.*$)/gm, '<h1>$1</h1>');

        // Bold (**text** or __text__)
        html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');

        // Italics (*text* or _text_) - not inside words
        html = html.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, '<em>$1</em>');
        html = html.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, '<em>$1</em>');

        // Strikethrough (~~text~~)
        html = html.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

        // Blockquotes (> text)
        html = html.replace(/^> (.*$)/gm, '<blockquote>$1</blockquote>');

        // Links [text](url)
        html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, text, url) => {
            const safeUrl = escapeHtml(url);
            const safeText = escapeHtml(text);
            return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeText}</a>`;
        });

        // Horizontal rule
        html = html.replace(/^---$/gm, '<hr>');

        // Line breaks (double newline = paragraph, single = br)
        // First, split into paragraphs
        const paragraphs = html.split(/\n\n+/);
        html = paragraphs.map(p => {
            // Single newlines become <br>
            p = p.replace(/\n/g, '<br>');
            // Wrap in <p> if not already a block element
            if (!/^<\/?(h[1-6]|ul|ol|li|blockquote|pre|table|hr)/.test(p.trim())) {
                p = '<p>' + p + '</p>';
            }
            return p;
        }).join('\n');

        // Lists - process after paragraphs to handle multi-line items
        // Unordered lists
        html = html.replace(/^(\s*)[-*+] (.*$)/gm, (match, indent, content) => {
            return `${indent}<li>${content}</li>`;
        });
        html = html.replace(/(<li>.*<\/li>)/g, '<ul>$1</ul>');
        // Fix nested ul/ul
        html = html.replace(/<\/ul>\s*<ul>/g, '');

        // Ordered lists
        html = html.replace(/^(\s*)\d+\. (.*$)/gm, (match, indent, content) => {
            return `${indent}<li>${content}</li>`;
        });
        html = html.replace(/(<li>.*<\/li>)/g, '<ol>$1</ol>');
        html = html.replace(/<\/ol>\s*<ol>/g, '');

        // Tables - simple implementation
        // This is a basic table parser for markdown tables
        function parseTables(text) {
            const lines = text.split('\n');
            let inTable = false;
            let result = [];
            let tableRows = [];

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const isTableRow = /^\s*\|.*\|\s*$/.test(line);
                const isSeparator = /^\s*\|[\s\-\|:]+\|\s*$/.test(line);

                if (isTableRow && !isSeparator) {
                    if (!inTable) {
                        inTable = true;
                        tableRows = [];
                    }
                    const cells = line.split('|').slice(1, -1).map(c => c.trim());
                    tableRows.push(cells);
                } else if (inTable) {
                    // End of table
                    inTable = false;
                    // Render table
                    let tableHtml = '<table>';
                    tableRows.forEach((row, rowIdx) => {
                        tableHtml += '<tr>';
                        row.forEach((cell, cellIdx) => {
                            const tag = rowIdx === 0 ? 'th' : 'td';
                            tableHtml += `<${tag}>${cell}</${tag}>`;
                        });
                        tableHtml += '</tr>';
                    });
                    tableHtml += '</table>';
                    result.push(tableHtml);
                    result.push(line);
                } else {
                    result.push(line);
                }
            }

            // Handle table at end of text
            if (inTable && tableRows.length > 0) {
                let tableHtml = '<table>';
                tableRows.forEach((row, rowIdx) => {
                    tableHtml += '<tr>';
                    row.forEach((cell, cellIdx) => {
                        const tag = rowIdx === 0 ? 'th' : 'td';
                        tableHtml += `<${tag}>${cell}</${tag}>`;
                    });
                    tableHtml += '</tr>';
                });
                tableHtml += '</table>';
                result.push(tableHtml);
            }

            return result.join('\n');
        }

        html = parseTables(html);

        // Step 4: Restore inline code
        inlineCodes.forEach((code, idx) => {
            const placeholder = `\u0000INLINE_CODE_${idx}\u0000`;
            const escapedCode = escapeHtml(code);
            html = html.replace(placeholder, `<code>${escapedCode}</code>`);
        });

        // Step 5: Restore fenced code blocks
        codeBlocks.forEach((block, idx) => {
            const placeholder = `\u0000CODE_BLOCK_${idx}\u0000`;
            const escapedCode = escapeHtml(block.code);
            const langClass = block.lang ? ` class="language-${escapeHtml(block.lang)}"` : '';
            html = html.replace(placeholder, `<pre${langClass}><code>${escapedCode}</code></pre>`);
        });

        // Step 6: Sanitize final HTML
        return sanitizeHtml(html);
    }

    return { render };
})();

// ============ STATE ============
let lastScreenshot = null;
let pendingRequests = new Map();
let altLLastFired = 0;
let screenshotCount = 0;
let currentScreenshotItem = null; // Track single screenshot slot

// ============ INITIALIZATION ============
document.addEventListener('DOMContentLoaded', () => {
    console.log('[AI Browser] Side panel loaded');

    // Focus input on load
    const input = document.getElementById('user-input');
    if (input) input.focus();

    // Load settings
    loadSettings();
});

// ============ SETTINGS ============
let currentSettings = {};

function loadSettings() {
    chrome.storage.local.get(['groqApiKey', 'groqModel', 'geminiApiKey', 'geminiModel', 'provider', 'customPrompt'], (result) => {
        currentSettings = {
            groqApiKey: result.groqApiKey || '',
            groqModel: result.groqModel || 'qwen/qwen3.8-27b',
            geminiApiKey: result.geminiApiKey || '',
            geminiModel: result.geminiModel || 'gemini-3.5-flash-lite',
            provider: result.provider || 'gemini',
            customPrompt: result.customPrompt || 'Analyze this screenshot and provide insights:'
        };
        console.log('[AI Browser] Settings loaded (fallback mode):', currentSettings.provider);
    });
}

// Listen for settings updates
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.groqApiKey || changes.geminiApiKey || changes.provider || changes.groqModel || changes.geminiModel || changes.customPrompt)) {
        loadSettings();
    }
});

// ============ MESSAGE HANDLING ============
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('[AI Browser] Side panel received:', message.action);

    if (message.action === 'screenshot-captured') {
        lastScreenshot = message.image;
        onScreenshotCaptured();
        sendResponse({ success: true });
        return true;
    }

    if (message.action === 'screenshot-prompt') {
        handleScreenshotPrompt();
        sendResponse({ success: true });
        return true;
    }

    if (message.action === 'ai-response') {
        handleAIResponse(message);
        sendResponse({ success: true });
        return true;
    }

    if (message.action === 'settings-updated') {
        loadSettings();
        sendResponse({ success: true });
        return true;
    }

    return false;
});

// ============ SCREENSHOT STATUS BAR ============
function onScreenshotCaptured() {
    screenshotCount++;
    const statusBar = document.getElementById('screenshot-status-bar');
    const itemsContainer = document.getElementById('screenshot-items');
    const bottomStatus = document.getElementById('bottom-status');
    const bottomStatusText = document.getElementById('bottom-status-text');

    if (!statusBar || !itemsContainer) return;

    // Show status bar (top)
    statusBar.style.display = 'flex';

    // Remove existing screenshot item (single slot behavior)
    if (currentScreenshotItem) {
        currentScreenshotItem.remove();
    }

    // Create new item
    const item = document.createElement('div');
    item.className = 'screenshot-item loading';
    item.dataset.index = screenshotCount;
    item.innerHTML = `
        <div class="screenshot-checkbox">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
        </div>
        <span class="screenshot-label">Screenshot ${screenshotCount} <span class="loading-dots">●●●</span></span>
    `;

    itemsContainer.appendChild(item);
    currentScreenshotItem = item;

    // Add loading animation style if not exists
    if (!document.getElementById('loading-dots-style')) {
        const style = document.createElement('style');
        style.id = 'loading-dots-style';
        style.textContent = `
            .loading-dots {
                display: inline-block;
                animation: loadingDots 1.4s infinite ease-in-out;
            }
            @keyframes loadingDots {
                0%, 60%, 100% { opacity: 0.3; }
                30% { opacity: 1; }
            }
        `;
        document.head.appendChild(style);
    }

    // Screenshot is already captured - mark as ready immediately
    // Use setTimeout to allow the loading animation to show briefly
    setTimeout(() => {
        markScreenshotReady(item, screenshotCount);
        // Update bottom status
        if (bottomStatusText) {
            bottomStatusText.textContent = `Screenshot ${screenshotCount} captured`;
            bottomStatus.style.display = 'block';
        }
    }, 300);
}

function markScreenshotReady(item, index) {
    if (!item) return;
    item.classList.remove('loading');
    item.classList.add('ready');
    const label = item.querySelector('.screenshot-label');
    if (label) {
        label.textContent = `Screenshot ${index}`;
    }
}

// ============ AI CHAT ============
function sendMessage() {
    const input = document.getElementById('user-input');
    const message = input.value.trim();

    if (!message) return;

    // Display user message
    addChatMessage(message, 'user');
    input.value = '';

    // Show typing indicator
    showTypingIndicator();

    // Send to background for actual API call
    const requestId = Date.now().toString();
    pendingRequests.set(requestId, { type: 'chat' });

    chrome.runtime.sendMessage({
        action: 'ask-ai',
        requestId: requestId,
        message: message,
        settings: currentSettings
    }, (response) => {
        if (chrome.runtime.lastError) {
            console.error('[AI Browser] Failed to send to background:', chrome.runtime.lastError.message);
            removeTypingIndicator();
            addChatMessage('Error: Could not reach background script', 'ai');
        }
    });
}

function handleAIResponse(message) {
    const { requestId, response, error, providerUsed } = message;
    pendingRequests.delete(requestId);

    removeTypingIndicator();
    // Hide bottom status
    const bottomStatus = document.getElementById('bottom-status');
    const bottomStatusText = document.getElementById('bottom-status-text');
    if (bottomStatusText) {
        bottomStatusText.textContent = 'Ready';
        bottomStatus.style.display = 'none';
    }

    if (error) {
        addChatMessage(`Error: ${error}`, 'ai');
    } else if (response) {
        // Screenshot is already marked ready on capture; no need to mark again
        addChatMessage(response, 'ai');
    } else {
        addChatMessage('No response from AI', 'ai');
    }
}

function addChatMessage(text, type) {
    const chatArea = document.getElementById('chat-area');
    if (!chatArea) return;

    // Hide welcome message
    const welcome = document.getElementById('welcome-message');
    if (welcome) welcome.style.display = 'none';

    const div = document.createElement('div');
    div.className = `chat-message ${type}`;

    // Render markdown for AI messages only (not user messages)
    if (type === 'ai' && text) {
        div.innerHTML = MarkdownRenderer.render(text);
    } else {
        div.textContent = text;
    }

    chatArea.appendChild(div);

    // Auto-scroll to bottom
    scrollToBottom();
}

function showTypingIndicator() {
    const chatArea = document.getElementById('chat-area');
    if (!chatArea) return;
    const div = document.createElement('div');
    div.className = 'typing-indicator';
    div.id = 'typing-indicator';
    div.innerHTML = 'AI is typing...';
    chatArea.appendChild(div);
    scrollToBottom();
}

function removeTypingIndicator() {
    const ind = document.getElementById('typing-indicator');
    if (ind) ind.remove();
}

function showBottomStatus(message) {
    const bottomStatus = document.getElementById('bottom-status');
    const bottomStatusText = document.getElementById('bottom-status-text');
    if (bottomStatus && bottomStatusText) {
        bottomStatusText.textContent = message;
        bottomStatus.style.display = 'block';
    }
}

function scrollToBottom() {
    const chatArea = document.getElementById('chat-area');
    if (chatArea) {
        chatArea.scrollTop = chatArea.scrollHeight;
    }
}

// ============ SCREENSHOT PROMPT (Alt+L) ============
function handleScreenshotPrompt() {
    console.log('[AI Browser] handleScreenshotPrompt called, lastScreenshot:', lastScreenshot ? 'exists' : 'null');

    if (!lastScreenshot) {
        addChatMessage('No screenshot found. Press Alt+P first.', 'ai');
        return;
    }

    const customPrompt = currentSettings.customPrompt || 'Analyze this screenshot and provide insights:';
    const requestId = Date.now().toString();
    pendingRequests.set(requestId, { type: 'screenshot', imageUrl: lastScreenshot });

    // Show loading state in the bottom status area
    showBottomStatus('AI is thinking...');
    // Clear any previous screenshot-specific pending request
    pendingRequests.forEach((value, key) => {
        if (value.type === 'screenshot' && key !== requestId) {
            pendingRequests.delete(key);
        }
    });

    console.log('[AI Browser] Sending ask-ai-with-image, settings:', {
        hasGeminiKey: !!currentSettings.geminiApiKey,
        hasGroqKey: !!currentSettings.groqApiKey,
        geminiModel: currentSettings.geminiModel,
        groqModel: currentSettings.groqModel
    });

    chrome.runtime.sendMessage({
        action: 'ask-ai-with-image',
        requestId: requestId,
        prompt: customPrompt,
        imageUrl: lastScreenshot,
        settings: currentSettings
    });
}

// ============ KEYBOARD HANDLING ============
document.addEventListener('keydown', (event) => {
    // Enter to send message
    if (event.key === 'Enter' && !event.shiftKey && event.target.id === 'user-input') {
        event.preventDefault();
        sendMessage();
    }

    // Alt+L handled globally by commands API (background.js) → sends message to sidebar
    // Alt+Q handled globally by commands API (background.js)
    // Note: Side Panel API only has open(), no close() - user closes by clicking outside
});

// Close button handler
document.addEventListener('click', (event) => {
    if (event.target.id === 'close-sidebar') {
        // Send message to background to close side panel
        chrome.runtime.sendMessage({ action: 'toggle-sidebar' });
    }
});

// Send button handler
document.addEventListener('click', (event) => {
    if (event.target.id === 'send-btn' || event.target.classList.contains('send-btn')) {
        sendMessage();
    }
});