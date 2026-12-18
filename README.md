# AI Browser Extension

[![Chrome Extension](https://img.shields.io/badge/Chrome-Extension-4285F4?logo=google-chrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-green)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An AI-powered Chrome side panel with screenshot capture, Markdown rendering, and dual-provider fallback (Gemini → Groq).

---

## 🎯 Features

| Shortcut | Action |
|----------|--------|
| **Alt+Q** | Open/toggle AI side panel |
| **Alt+P** | Capture screenshot → appears in status bar |
| **Alt+L** | Send screenshot + custom prompt to AI |
| **Alt+K** | White-sheet overlay: hide/reveal panel content (history kept) |

### 💬 AI Chat (Side Panel)
- Native Chrome **Side Panel API** — persistent, doesn't cover content
- **Safe Markdown rendering** for AI responses: code blocks, tables, lists, bold, italics, links, blockquotes
- User messages stay plain text (security)
- Light theme (white/black)

### 📸 Screenshot Capture
- Captures visible tab via `chrome.tabs.captureVisibleTab()`
- **Status bar**: "Screenshot 1" with spinner → green ✓ (auto after ~300ms)
- **Single slot**: Each capture replaces previous (no stacking)
- Auto-compressed: max 1024px, JPEG 70% (~60-80% token reduction)

### 🔄 Dual-Provider Fallback
| Provider | Role | Default Model |
|----------|------|---------------|
| **Gemini** | Primary | `gemini-3.5-flash-lite` |
| **Groq** | Fallback | `qwen/qwen3.8-27b` |

Logic: Try Gemini → on error, retry with Groq (with compression + 429 retry)

---

## 📥 Installation

### Option 1: Load Unpacked (Recommended for Development)

> **No Web Store publish needed** — works immediately in Developer Mode.

1. **Clone or download** this repository:
   ```bash
   git clone https://github.com/YOUR_USERNAME/ai-browser-extension.git
   ```
   Or: [Download ZIP](https://github.com/YOUR_USERNAME/ai-browser-extension/archive/refs/heads/main.zip) → Extract

2. Open Chrome and go to: `chrome://extensions`

3. Enable **Developer mode** (toggle top-right)

4. Click **Load unpacked** → Select the `extension/` folder

5. Extension appears in toolbar → Click to configure API keys

---

### Option 2: Chrome Web Store (If Published)

> *Not yet published. Will add link here when available.*

[![Add to Chrome](https://img.shields.io/badge/Add%20to%20Chrome-4285F4?style=for-the-badge&logo=google-chrome&logoColor=white)](https://chromewebstore.google.com/detail/YOUR_EXTENSION_ID)

---

## ⚙️ Configuration

1. Click the extension icon in toolbar → **Settings popup opens**
2. Enter your API keys:

| Key | Where to Get |
|-----|--------------|
| **Gemini API Key** (primary) | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| **Groq API Key** (fallback) | [console.groq.com/keys](https://console.groq.com/keys) |

3. (Optional) Adjust models, custom prompt
4. Click **Save Settings**

Keys stored locally in `chrome.storage.local` — never leave your browser.

---

## 🛠 Usage

1. Navigate to any **HTTPS page** (not `chrome://`, `edge://`, new tab)
2. **Alt+P** — Capture screenshot → status bar shows "Screenshot 1 ✓"
3. **Alt+L** — Send screenshot + prompt to AI → response in side panel
4. **Alt+Q** — Open side panel anytime to chat
5. **Alt+K** — White-sheet overlay over the panel; press again to reveal (history kept)

---

## 📝 Markdown Rendering (AI Responses Only)

| Syntax | Example | Rendered |
|--------|---------|----------|
| **Bold** | `**text**` | **text** |
| *Italics* | `*text*` | *text* |
| ~~Strike~~ | `~~text~~` | ~~text~~ |
| Inline code | `` `code` `` | `code` |
| Code block | `` ```js\ncode\n``` `` | Syntax block with language badge |
| Headings | `# H1`, `## H2` | Styled headings |
| Lists | `- item` / `1. item` | Bulleted / numbered |
| Links | `[text](url)` | Opens in new tab |
| Blockquotes | `> quote` | Left-bordered quote |
| Tables | `\| a \| b \|` | Styled table |
| Horizontal rule | `---` | Divider |

**Security**: CSP-compliant, DOM-based sanitizer (whitelist tags/attrs), links get `noopener noreferrer`, code contexts protected from parsing.

---

## 🛡 Groq Free Tier Safeguards

- **Image compression**: 1024px max, JPEG 70% quality
- **429 handling**: Reads `Retry-After` header, exponential backoff (2s, 4s)
- **Single image only**: No history/context images
- **Reduced tokens**: `max_tokens: 800` (stays under 1,000 OTPM limit)

---

## 📁 Project Structure

```
ai-browser-extension/
├── extension/                 # Chrome MV3 Extension
│   ├── manifest.json          # Manifest V3
│   ├── background.js          # Service worker: commands, API calls, compression
│   ├── content.js             # Content script: forwards screenshots
│   ├── sidebar.html           # Side panel markup
│   ├── sidebar.js             # Side panel: UI, MarkdownRenderer, keyboard
│   ├── sidebar.css            # Light theme + markdown styles
│   ├── popup.html             # Settings popup
│   ├── popup.js               # Popup logic
│   └── icons/                 # icon16.png, icon48.png, icon128.png
├── assets/                    # Web prototype (not the extension)
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   └── settings.json          # Template (placeholders only)
├── LICENSE
├── README.md                  # This file
└── PROBLEMS_AND_FIXES.md      # Full change log
```

---

## 🔐 Permissions (manifest.json)

| Permission | Purpose |
|------------|---------|
| `activeTab`, `tabs`, `scripting` | Content script injection |
| `storage` | API keys, settings |
| `desktopCapture` | Screenshot capture |
| `sidePanel` | Native side panel |
| `host_permissions` | `https://api.groq.com/*`, `https://generativelanguage.googleapis.com/*` |

---

## ⌨️ Commands (manifest.json)

```json
"commands": {
  "toggle-sidebar": { "suggested_key": "Alt+Q" },
  "hide-sidebar": { "suggested_key": "Alt+K" },
  "capture-screen": { "suggested_key": "Alt+P" },
  "screenshot-prompt": { "suggested_key": "Alt+L" }
}
```

---

## ⚠️ Known Limitations

- **Restricted pages**: `chrome://`, `edge://`, `about:`, extension pages — cannot capture or inject
- **Gemini model access**: `gemini-3.5-flash-lite` may not be available on all API keys
- **No chat persistence**: History clears when side panel closes
- **No syntax highlighting**: Code blocks show language badge only
- **MV3 CSP**: No inline scripts, no `eval` — MarkdownRenderer uses DOM sanitization

---

## 🐛 Troubleshooting

| Issue | Fix |
|-------|-----|
| Alt+P does nothing | Must be on HTTPS page (not `chrome://`, new tab) |
| Alt+L sends nothing | Press Alt+P first; check sidebar status bar |
| AI returns error | Verify API keys in popup; check console for provider errors |
| Markdown not rendering | Only AI messages render; user messages are plain text |
| Screenshot status stuck | Reload extension (`chrome://extensions` → refresh); check console |

---

## 🔧 Development

### Reload Extension After Changes
1. Make changes to `extension/` files
2. Go to `chrome://extensions`
3. Click **refresh icon** on the extension card
4. Reopen side panel (Alt+Q)

### Debug Console
| Component | How to Open |
|-----------|-------------|
| **Background** | `chrome://extensions` → "Inspect views: Service worker" |
| **Side Panel** | Right-click side panel → Inspect |
| **Content Script** | DevTools on page → Console |

---

## 📄 License

MIT — Use freely. API keys not included.

---

## 🙋 Support

- **Issues**: [GitHub Issues](https://github.com/YOUR_USERNAME/ai-browser-extension/issues)
- **Discussions**: [GitHub Discussions](https://github.com/YOUR_USERNAME/ai-browser-extension/discussions)

---

**Made with ❤️ for AI-assisted browsing**