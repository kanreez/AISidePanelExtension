// Content Script - AI Browser Extension
// Injects the AI sidebar into the page as a fixed-position iframe loaded from
// the extension (sidebar.html), giving full CSS/JS isolation from the page.
// Routes messages between the sidebar iframe and the background script.
//
// Architecture:
//   background  <--chrome.runtime-->  content.js  <--postMessage-->  sidebar iframe
//
// The iframe is an extension-origin document (chrome-extension://sidebar.html),
// so its styles never leak into the page and the page's styles never reach it.
// All chrome.* messaging is handled here in the content script and proxied to
// the iframe via postMessage.

(() => {
    'use strict';

    // Prevent double-initialization (e.g. extension reload re-injecting)
    if (window.__AIBrowserSidebar) return;

    // ============ STATE ============
    const state = {
        iframe: null,
        host: null,            // light-DOM element carrying the shadow root
        shadowRoot: null,      // closed root holding the iframe + its styles
        watcher: null,         // MutationObserver re-asserting the host
        ready: false,          // iframe loaded and announced itself
        visible: false,        // sidebar shown
        overlayHidden: false,  // white sheet covering sidebar content (Alt+K)
        lastScreenshot: null,  // most recent captured screenshot (data URL)
        readyPromise: null,
        resolveReady: null
    };
    window.__AIBrowserSidebar = state;

    state.readyPromise = new Promise((resolve) => { state.resolveReady = resolve; });

    // ============ SETTINGS CACHE ============
    // Cached so the background request always carries fresh API keys, even if
    // the iframe's copy is momentarily stale.
    let settings = {};

    function applySettings(result) {
        settings = {
            groqApiKey: result.groqApiKey || '',
            groqModel: result.groqModel || 'qwen/qwen3.8-27b',
            geminiApiKey: result.geminiApiKey || '',
            geminiModel: result.geminiModel || 'gemini-3.5-flash-lite',
            provider: result.provider || 'gemini',
            customPrompt: result.customPrompt || 'Analyze this screenshot and provide insights:'
        };
    }

    const SETTINGS_KEYS = ['groqApiKey', 'groqModel', 'geminiApiKey', 'geminiModel', 'provider', 'customPrompt'];

    chrome.storage.local.get(SETTINGS_KEYS, applySettings);

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (SETTINGS_KEYS.some(key => key in changes)) {
            chrome.storage.local.get(SETTINGS_KEYS, applySettings);
        }
    });

    // ============ PERSISTED VISIBILITY ============
    // Remember whether the sidebar should be visible across page navigations.
    function loadVisibility() {
        chrome.storage.local.get(['sidebarVisible'], (result) => {
            if (result.sidebarVisible === true) setVisible(true);
        });
    }

    function persistVisibility(visible) {
        chrome.storage.local.set({ sidebarVisible: visible });
    }

    // ============ SIDEBAR INJECTION ============
    // The iframe lives inside a CLOSED shadow root on a zero-size host element.
    // Page scripts cannot reach into a closed shadow root, so site-side iframe
    // purges (exam platforms delete injected iframes on sight) and page
    // stylesheets can neither see nor touch the panel. The host element is the
    // only light-DOM foothold; installWatcher() re-asserts it if the page
    // removes or restyles it.
    const SHADOW_CSS = `
        #ai-sidebar-frame {
            position: fixed;
            top: 0;
            right: 0;
            width: 380px;
            max-width: 90vw;
            height: 100vh;
            border: none;
            background: #ffffff;
            z-index: 2147483647;
            color-scheme: light;
            visibility: visible;
            box-shadow: none;
        }
    `;

    // Critical host inline styles, re-asserted with !important whenever the
    // watcher fires, so a page stylesheet or script cannot hide or displace
    // the host (inline !important outranks author !important).
    const HOST_CRITICAL = [
        ['position', 'fixed'],
        ['top', '0'],
        ['left', '0'],
        ['width', '0'],
        ['height', '0'],
        ['z-index', '2147483647'],
        ['display', 'block'],
        ['visibility', 'visible']
    ];

    function assertHostStyles() {
        for (const [prop, value] of HOST_CRITICAL) {
            state.host.style.setProperty(prop, value, 'important');
        }
    }

    function ensureIframe() {
        if (state.iframe && state.iframe.isConnected && state.host && state.host.isConnected) {
            return state.iframe;
        }
        if (!state.host) {
            const host = document.createElement('div');
            host.id = 'ai-sidebar-host';
            host.setAttribute('aria-hidden', 'true');
            state.host = host;
            state.shadowRoot = host.attachShadow({ mode: 'closed' });
            const style = document.createElement('style');
            style.textContent = SHADOW_CSS;
            state.shadowRoot.appendChild(style);
        }
        assertHostStyles();
        if (state.watcher) {
            // Watch the host itself: style/class clobbering on a descendant is
            // invisible to a non-subtree observer on documentElement.
            state.watcher.observe(state.host, { attributes: true, attributeFilter: ['style', 'class'] });
        }
        if (!state.iframe) {
            const iframe = document.createElement('iframe');
            iframe.id = 'ai-sidebar-frame';
            iframe.src = chrome.runtime.getURL('sidebar.html');
            iframe.setAttribute('aria-label', 'AI Assistant sidebar');
            iframe.title = 'AI Assistant';
            iframe.style.display = 'none';
            state.shadowRoot.appendChild(iframe);
            state.iframe = iframe;
        } else if (!state.iframe.isConnected) {
            state.shadowRoot.appendChild(state.iframe);
        }
        if (!state.host.isConnected) {
            document.documentElement.appendChild(state.host);
        }
        return state.iframe;
    }

    // Safety net: re-attach the host (or re-assert its styles) if the page
    // removes or restyles it. MutationObserver cannot see inside shadow roots,
    // which is fine - the light-DOM host is the only thing a purge can reach.
    function installWatcher() {
        if (state.watcher || !document.documentElement) return;
        state.watcher = new MutationObserver(() => {
            if (!state.host) return;
            if (!state.host.isConnected) {
                document.documentElement.appendChild(state.host);
            } else {
                assertHostStyles();
            }
        });
        // childList on documentElement catches host removal/re-attachment;
        // host attribute changes are observed on the host node itself.
        state.watcher.observe(document.documentElement, { childList: true });
    }

    // ============ VISIBILITY ============
    function setVisible(visible) {
        state.visible = visible;
        persistVisibility(visible);
        if (visible) ensureIframe();
        if (state.iframe) {
            // !important: some sites ship `iframe { display: none !important }`
            // resets that would otherwise beat a plain inline style.
            state.iframe.style.setProperty('display', visible ? 'block' : 'none', 'important');
        }
        postToSidebar({ type: 'visibility', visible });
    }

    function toggleSidebar() {
        setVisible(!state.visible);
    }

    // ============ IFRAME COMMUNICATION ============
    function postToSidebar(msg) {
        if (state.iframe && state.iframe.contentWindow) {
            state.iframe.contentWindow.postMessage({ source: 'ai-sidebar-host', ...msg }, '*');
        }
    }

    window.addEventListener('message', (event) => {
        if (!state.iframe || event.source !== state.iframe.contentWindow) return;
        const data = event.data;
        if (!data || data.source !== 'ai-sidebar-guest') return;

        switch (data.type) {
            case 'ready':
                state.ready = true;
                // Sync current state into the freshly loaded sidebar
                postToSidebar({ type: 'visibility', visible: state.visible });
                postToSidebar({ type: 'overlay', hidden: state.overlayHidden });
                if (state.lastScreenshot) {
                    postToSidebar({ type: 'screenshot-captured', image: state.lastScreenshot });
                }
                postToSidebar({ type: 'settings', settings });
                if (state.resolveReady) {
                    state.resolveReady();
                    state.resolveReady = null;
                }
                break;

            case 'hide':
                setVisible(false);
                break;

            case 'ask-ai':
            case 'ask-ai-with-image': {
                // Proxy to background; responses return as 'ai-response'.
                // Always attach fresh settings from this script's cache.
                const payload = {
                    action: data.type,
                    requestId: data.requestId,
                    settings: settings
                };
                if (data.type === 'ask-ai') {
                    payload.message = data.message;
                } else {
                    payload.prompt = data.prompt;
                    payload.imageUrl = data.imageUrl;
                }
                chrome.runtime.sendMessage(payload, (response) => {
                    if (chrome.runtime.lastError) {
                        console.error('[AI Browser] Failed to reach background:', chrome.runtime.lastError.message);
                    }
                });
                break;
            }
        }
    });

    // ============ MESSAGES FROM BACKGROUND ============
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        switch (message.action) {
            case 'toggle-sidebar':
            case 'toggle':
                toggleSidebar();
                sendResponse({ success: true, visible: state.visible });
                break;

            case 'show':
                setVisible(true);
                sendResponse({ success: true, visible: state.visible });
                break;

            case 'hide':
                setVisible(false);
                sendResponse({ success: true, visible: state.visible });
                break;

            case 'toggle-overlay':
                state.overlayHidden = !state.overlayHidden;
                postToSidebar({ type: 'overlay', hidden: state.overlayHidden });
                sendResponse({ success: true, hidden: state.overlayHidden });
                break;

            case 'screenshot-captured':
                state.lastScreenshot = message.image;
                // Deliver now if the sidebar is loaded; otherwise the 'ready'
                // handler re-delivers lastScreenshot when it finishes loading.
                if (state.ready) {
                    postToSidebar({ type: 'screenshot-captured', image: message.image });
                }
                sendResponse({ success: true });
                break;

            case 'screenshot-prompt':
                ensureIframe();
                // Wait for the iframe to be ready before prompting
                state.readyPromise.then(() => {
                    postToSidebar({ type: 'screenshot-prompt' });
                });
                sendResponse({ success: true });
                break;

            case 'settings-updated':
                applySettings(message);
                postToSidebar({ type: 'settings', settings });
                sendResponse({ success: true });
                break;

            case 'ai-response':
                // Background AI result for a request the sidebar initiated
                postToSidebar({
                    type: 'ai-response',
                    requestId: message.requestId,
                    response: message.response,
                    error: message.error,
                    providerUsed: message.providerUsed
                });
                sendResponse({ success: true });
                break;

            default:
                return false; // Unknown action - not handled
        }
        return true;
    });

    // ============ INIT ============
    installWatcher();
    loadVisibility();
})();