/**
 * FormSage Service Worker (Background Script)
 * Handles extension lifecycle, message routing, and AI API proxying
 * 
 * AI calls are routed through the service worker to:
 * 1. Keep API keys away from content scripts
 * 2. Avoid CORS issues on arbitrary web pages
 * 3. Centralize rate limiting
 * 
 * Batch mode: ALL fields are sent in ONE API call to avoid rate limits
 */

import { generateBatchSuggestions, generateSuggestion, fallbackSuggestion, isAiEnabled } from '../ai/provider.js';
import { loadParsedProfile } from '../profile/storage.js';
import { taskRegistry } from '../tasks/task-registry.js';
import { FormFillTask } from '../tasks/form-fill.js';
import { JobTrackerTask } from '../tasks/job-tracker.js';

// Register task plugins on every service worker startup
// (onInstalled only fires on install/update, not on wake from idle)
(async () => {
    await taskRegistry.register(new FormFillTask());
    await taskRegistry.register(new JobTrackerTask());
    console.log('[FormSage] Tasks registered:', taskRegistry.getAll().map(t => t.id));
})();

// Install handler
chrome.runtime.onInstalled.addListener(async (details) => {
    console.log('[FormSage] Extension installed:', details.reason);

    if (details.reason === 'install') {
        // Set default settings
        await chrome.storage.local.set({
            formsage_settings: {
                aiEnabled: false,
                aiProvider: 'groq',
                eeoEnabled: false,
                theme: 'dark'
            }
        });

        // Open options page on first install
        chrome.runtime.openOptionsPage();
    }
});

// Message handler for cross-context communication
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('[FormSage] Background received:', message.action);

    if (message.action === 'getApiKey') {
        chrome.storage.local.get('ai_api_key', (result) => {
            sendResponse({ apiKey: result.ai_api_key || null });
        });
        return true;
    }

    if (message.action === 'openOptions') {
        chrome.runtime.openOptionsPage();
        sendResponse({ success: true });
        return true;
    }

    // AI Suggestion for a single field
    if (message.action === 'generateAiSuggestion') {
        (async () => {
            try {
                const { field, profile } = message;
                const result = await generateSuggestion(field, profile);

                if (result.success) {
                    sendResponse(result);
                } else {
                    // Fallback to rule-based if AI fails
                    const fallback = fallbackSuggestion(field, profile);
                    if (fallback) {
                        sendResponse({
                            success: true,
                            suggestion: fallback,
                            source: 'fallback',
                            aiError: result.error
                        });
                    } else {
                        sendResponse(result);
                    }
                }
            } catch (error) {
                console.error('[FormSage] AI suggestion error:', error);
                sendResponse({ success: false, error: error.message });
            }
        })();
        return true;
    }

    // Batch AI suggestions - ALL fields in ONE API call
    if (message.action === 'generateAiSuggestionsBatch') {
        (async () => {
            try {
                const { fields, profile } = message;

                // Single API call for all fields
                const batchResult = await generateBatchSuggestions(fields, profile);

                if (batchResult.success) {
                    // For any fields the AI didn't cover, try rule-based fallback
                    const results = batchResult.results.map(field => {
                        if (!field.aiSuggestion) {
                            const fallback = fallbackSuggestion(field, profile);
                            if (fallback) {
                                return { ...field, aiSuggestion: fallback, aiSource: 'fallback' };
                            }
                        }
                        return field;
                    });

                    sendResponse({ success: true, results });
                } else {
                    // AI completely failed - try rule-based for all fields
                    console.warn('[FormSage] AI batch failed:', batchResult.error);
                    const results = fields.map(field => {
                        const fallback = fallbackSuggestion(field, profile);
                        if (fallback) {
                            return { ...field, aiSuggestion: fallback, aiSource: 'fallback' };
                        }
                        return { ...field, aiSuggestion: null, aiError: batchResult.error };
                    });

                    const anySuccess = results.some(r => r.aiSuggestion);
                    sendResponse({
                        success: anySuccess,
                        results,
                        error: batchResult.error // MUST use 'error' key so popup can display it
                    });
                }
            } catch (error) {
                console.error('[FormSage] Batch AI error:', error);
                sendResponse({ success: false, error: error.message });
            }
        })();
        return true;
    }

    // Check AI status
    if (message.action === 'checkAiStatus') {
        (async () => {
            try {
                const enabled = await isAiEnabled();
                sendResponse({ enabled });
            } catch (error) {
                sendResponse({ enabled: false, error: error.message });
            }
        })();
        return true;
    }

    // Track a job application via the job-tracker task
    if (message.action === 'trackJob') {
        (async () => {
            try {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                const result = await taskRegistry.runTask('job-tracker', { tab });
                sendResponse({ success: true, entry: result });
            } catch (error) {
                console.error('[FormSage] Track job error:', error);
                sendResponse({ success: false, error: error.message });
            }
        })();
        return true;
    }

    // Get all tracked job entries
    if (message.action === 'getTrackedJobs') {
        (async () => {
            try {
                const tracker = taskRegistry.get('job-tracker');
                const entries = tracker ? await tracker.getEntries() : [];
                sendResponse({ success: true, entries });
            } catch (error) {
                sendResponse({ success: false, error: error.message });
            }
        })();
        return true;
    }

    return false;
});

// Context menu for quick actions
chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({
        id: 'formsage-analyze',
        title: 'Analyze this form',
        contexts: ['page', 'selection']
    });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId === 'formsage-analyze' && tab?.id) {
        try {
            await chrome.tabs.sendMessage(tab.id, { action: 'analyzeAndMatch' });
        } catch (error) {
            console.log('[FormSage] Content script not ready, injecting...');
            try {
                await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    files: ['src/content/content-script.bundle.js']
                });
            } catch (injectError) {
                console.error('[FormSage] Failed to inject:', injectError);
            }
        }
    }
});

console.log('[FormSage] Service worker started');
