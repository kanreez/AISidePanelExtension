# AI Browser Extension - Problems & Fixes Summary

## Project Overview

This is a Chrome extension that provides an AI-powered sidebar with:
- **Alt+Q**: Open AI sidebar
- **Alt+K**: White-overlay hide/reveal of sidebar content
- **Alt+P**: Capture screenshot
- **Alt+L**: Send screenshot with custom prompt to AI

**Providers**: Gemini (primary) → Groq (fallback)

---

## Problems Encountered

### 1. Deprecated/Removed Models (Both Providers)

| Provider | Old Model | Error |
|----------|-----------|-------|
| **Gemini** | `gemini-1.5-flash` / `gemini-2.5-flash` | `"models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite"` |
| **Groq** | `llama3-8b-8192` / `llama-3.2-11b-vision-preview` | `"The model \`llama3-8b-8192\` has been decommissioned"` / `"does not exist or you do not have access to it"` |

**Root Cause**: Both APIs deprecated older models. Code had hardcoded fallbacks in multiple places.

### 2. Groq Free Tier Rate Limits

- **OTPM (Output Tokens Per Minute)**: 1,000 limit
- **ITPM (Input Tokens Per Minute)**: 7,000 limit
- Original `max_tokens: 2048` exceeded OTPM after 2-3 requests
- No 429 handling - requests just failed

### 3. Duplicate Alt+L Handlers

Two handlers for the same shortcut:
1. **Background.js** (commands API) → Content Script → Background (with WRONG settings format)
2. **Sidebar.js** (keyboard listener) → Background (with CORRECT settings format)

Result: Multiple requests sent, wrong API key format passed.

### 4. Wrong Settings Format in Content Script

Content script used old format: `{ apiKey, provider, model }`
Background expected new format: `{ geminiApiKey, groqApiKey, geminiModel, groqModel }`

When fallback triggered via content script, `geminiApiKey` was `undefined`.

### 5. Vision Requests Sending Full-Size Images

- Screenshots captured at full resolution
- PNG format (larger than JPEG)
- No compression → excessive token usage on Groq fallback

### 6. Screenshot Status UI Issues

- Loading spinner stayed spinning after capture (never transitioned to checkmark)
- Multiple screenshots stacked on top of each other instead of single slot
- No immediate visual feedback after Alt+P capture

### 7. Raw Markdown in AI Responses

- AI responses came back as raw Markdown text
- No rendering of bold, italics, code blocks, lists, tables, etc.
- XSS risk if blindly injecting HTML

### 8. Invalid Command Shortcut Blocked Manifest Load

Chrome refused to load the extension: `Invalid value for 'commands[3].default': Alt+k`.
The `commands` API validates shortcuts as `KeyboardEvent.key` values — letter keys must be uppercase, so `Alt+k` is rejected while `Alt+P` / `Alt+L` load fine.

### 9. Alt+Q Dropped; Overlay Toggle Focus-Bound

Swapping the toggle shortcut to Alt+k left no Alt+Q binding, so Alt+Q stopped opening the sidebar. The white-overlay toggle also lived in a sidebar-local keydown (only fires with panel focus) and would double-toggle if a command handler existed (same class of bug as the duplicate Alt+L handler, problem 3).

---

## Fixes Applied

### Model Updates (All Files)

| File | Changes |
|------|---------|
| `extension/background.js` | All handlers + install defaults + get-settings |
| `extension/popup.js` | Save/load defaults |
| `extension/popup.html` | UI defaults |
| `extension/sidebar.js` | Load defaults |
| `assets/settings.json` | Web version defaults |
| `README.md` | Documentation |

**New Models:**
- **Gemini Primary**: `gemini-3.5-flash-lite`
- **Groq Fallback (text & vision)**: `qwen/qwen3.8-27b`

### Groq Safeguards (background.js)

```javascript
// 1. Image Compression - reduces tokens ~60-80%
async function compressImage(dataUrl, maxDimension = 1024, quality = 0.7) {
    // Resizes to max 1024px, converts to JPEG at 70% quality
}

// 2. 429 Rate Limit Handling with Retry-After
async function fetchWithRetry(url, options, maxRetries = 2) {
    // Reads retry-after header, waits specified time
    // Exponential backoff fallback (2s, 4s)
}

// 3. Single Image Only
// Vision requests send ONLY current screenshot (no history)

// 4. Reduced max_tokens
max_tokens: 800  // Was 2048, stays under 1000 OTPM limit
```

### Alt+L Single Handler
- Removed `screenshot-prompt` from background.js commands API
- Added handler in sidebar.js that receives message from background
- Added 500ms debounce

### Settings Format Unified
- Content script now uses new format (both API keys)
- Background get-settings returns new format with correct defaults
- Sidebar loads new format correctly

### Screenshot Status UI Fixes (sidebar.js)

**Single-slot screenshot status bar:**
- Added `currentScreenshotItem` state to track single slot
- `onScreenshotCaptured()` now removes existing item before creating new one
- Screenshot counter increments: "Screenshot 1", "Screenshot 2", etc.

**Immediate ready state after capture:**
- `markScreenshotReady()` called after 300ms delay (allows loading animation to show briefly)
- Transitions from orange loading spinner → green checkmark ✓ immediately after Alt+P
- No longer waits for AI response (Alt+L) to show ready state
- Removed redundant `markScreenshotReady` call from `handleAIResponse()`

### Safe Markdown Rendering (sidebar.js + sidebar.css)

**MarkdownRenderer module (sidebar.js, ~230 lines):**
- **Code-first protection**: Extracts fenced code blocks (```lang ... ```) and inline code (`code`) BEFORE parsing markdown, so markdown inside code is never interpreted
- **Full syntax support**:
  - Headings (#, ##, ###, etc.)
  - Bold (**text** / __text__)
  - Italics (*text* / _text_)
  - Strikethrough (~~text~~)
  - Blockquotes (>)
  - Links [text](url) → auto-adds `target="_blank" rel="noopener noreferrer"`
  - Bullet lists (-, *, +) and numbered lists (1., 2.)
  - Tables (| col1 | col2 |)
  - Horizontal rules (---)
  - Fenced code blocks with language labels
  - Inline code
- **DOM-based sanitization**: Whitelist of allowed tags (`p`, `strong`, `em`, `del`, `h1-h6`, `ul`, `ol`, `li`, `blockquote`, `a`, `code`, `pre`, `table`, `thead`, `tbody`, `tr`, `th`, `td`, `hr`, `br`) and attributes (`href`, `target`, `rel`). All other tags/attributes stripped.
- **No XSS risk**: Uses `textContent` for escaping, `template` element for parsing, never `innerHTML` with untrusted input, no `eval`, no inline scripts

**CSS styles (sidebar.css):**
- Complete styling for all markdown elements matching light theme
- Headings with proper hierarchy sizing
- Lists with proper indentation and markers
- Blockquotes with left border accent
- Links with hover states
- Inline code: monospace, red color, subtle background
- Fenced code blocks: dark theme (#1e1e1e), language label badge
- Tables with alternating row colors
- Horizontal rules

**Integration:**
- Only AI messages (`type === 'ai'`) are rendered through MarkdownRenderer
- User messages remain plain text (safe, no parsing needed)

### Shortcut Mapping Fixed (manifest.json + background.js + sidebar.js)
- Chrome requires uppercase letter keys in commands (`Alt+k` rejected; `Alt+K` valid)
- `toggle-sidebar` → Alt+Q (opens side panel; moved before the restricted-URL tab check so it works on any page)
- `hide-sidebar` (new) → Alt+K: background sends `toggle-overlay` runtime message; sidebar toggles `.sidebar-hidden` white overlay, DOM/history untouched
- Removed sidebar-local Alt+K keydown listener — commands fire even with panel focus, so a local handler would double-toggle
- Overlay is `position: fixed` + fully opaque: the old `absolute` sheet sat inside the scrolling wrapper and scrolled out of view, and `filter: blur(2px)` on the wrapper rendered a blurred ghost instead of a white sheet

---

## Current Configuration

### Extension (chrome.storage.local)
```json
{
  "geminiApiKey": "[REDACTED]",
  "geminiModel": "gemini-3.5-flash-lite",
  "groqApiKey": "[REDACTED]",
  "groqModel": "qwen/qwen3.8-27b",
  "provider": "gemini",
  "customPrompt": "Analyze this screenshot and provide insights:"
}
```

### Web Version (assets/settings.json)
```json
{
  "provider": "gemini",
  "apiKey": "[GEMINI_KEY]",
  "groqApiKey": "[GROQ_KEY]",
  "model": "gemini-3.5-flash-lite",
  "fallbackModel": "qwen/qwen3.8-27b"
}
```

---

## Flow Diagram

```
User presses Alt+L
       │
       ▼
┌──────────────────┐
│ Background.js    │ (commands API)
│ Receives command │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Sends to Sidebar │ (runtime message)
│ action:          │
│ 'screenshot-prompt'
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Sidebar.js       │
│ handleScreenshotPrompt()
│ Gets currentSettings (both API keys)
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Sends to Background│
│ action: 'ask-ai-with-image'
│ settings: {geminiApiKey, groqApiKey, ...}
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ handleAskAIWithImage│
│ 1. Try Gemini    │
│    callGeminiWithImage()
│ 2. If fails → Groq│
│    callGroqWithImage()
│    - Compress image
│    - Retry on 429
└──────────────────┘
```

---

## Known Issues / Questions for Gemini API Owner

### 1. Gemini Model Access
- Error: `"models/gemini-2.5-flash is no longer available to new users"`
- Current code uses `gemini-3.5-flash-lite` as default
- **Question**: Does your API key have access to `gemini-3.5-flash-lite`? Or should we use `gemini-2.5-flash` (if available to your account) or `gemini-2.5-pro`?

### 2. API Version
- Using `v1beta` endpoint: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- Error mentions "Interactions API" - should we migrate?
- **Question**: Is v1beta still supported for your key, or do we need to use a different endpoint?

### 3. Vision Support
- Current payload format:
```json
{
  "contents": [{
    "parts": [
      { "text": "prompt" },
      { "inline_data": { "mime_type": "image/png", "data": "base64" } }
    ]
  }]
}
```
- **Question**: Is this the correct format for `gemini-3.5-flash-lite` vision? Or does it need a different structure?

### 4. Rate Limits on Gemini
- No rate limit handling currently implemented for Gemini
- **Question**: What are the rate limits for your API key tier? Should we add similar retry logic?

### 5. Billing/Quota
- **Question**: Is the API key on a paid tier or free tier? This affects which models are available and rate limits.

---

## How to Test

1. **Reload extension** in `chrome://extensions` (click refresh icon)
2. **Open popup** → Click "Save Settings" (ensures current models saved to storage)
3. **Open side panel** (Alt+Q or click extension icon)
4. **Right-click side panel → Inspect** → Console tab
5. **Navigate to regular HTTPS site** (e.g., https://example.com)
6. **Press Alt+P** → Check console for screenshot capture logs
   - Status bar shows "Screenshot 1" with loading spinner
   - After ~300ms: spinner → green checkmark ✓, label "Screenshot 1"
7. **Press Alt+P again** → "Screenshot 2" replaces "Screenshot 1" (single slot)
8. **Press Alt+L** → Should send single request with current settings
9. **Check console** for:
   ```
   [AI Browser] Using vision models: { geminiModel: "gemini-3.5-flash-lite", groqModel: "qwen/qwen3.8-27b" }
   [AI Browser] Trying primary provider: Gemini (vision) with model: gemini-3.5-flash-lite
   ```
10. **Test Markdown rendering**: Ask AI to respond with markdown (code blocks, lists, tables, bold, etc.)

---

## Files Modified

### Extension Core
- `extension/background.js` - Main logic, API calls, safeguards, image compression, retry logic
- `extension/sidebar.js` - UI, keyboard handlers, message handling, **MarkdownRenderer**, screenshot status bar fixes
- `extension/sidebar.css` - **Full markdown rendering styles**, light theme, screenshot status styles
- `extension/content.js` - Page communication, settings sync
- `extension/popup.js` - Settings UI logic
- `extension/popup.html` - Settings UI markup
- `extension/manifest.json` - Permissions, commands
- `extension/sidebar.html` - Side panel markup

### Web Version (index.html)
- `assets/settings.json` - Configuration
- `assets/script.js` - Main logic (similar fallback)
- `assets/style.css` - Styling
- `README.md` - Documentation

---

## Next Steps

1. **Confirm Gemini model access** with API key owner
2. **Test on paid tier** if available (higher rate limits)
3. **Add Gemini rate limit handling** if needed
4. **Consider migrating to v1/Interactions API** if v1beta deprecated
5. **Add localStorage persistence** for chat history (optional)
6. **Add syntax highlighting** for code blocks (optional - currently shows language badge only)

---

*Generated: 2026-12-17*
*Project: AI Browser Extension*