/**
 * JobTrackerTask - Track job applications with metadata
 * Saves entries to chrome.storage.local for persistence
 */

import { BaseTask } from './base-task.js';

const STORAGE_KEY = 'job_tracker_entries';

/**
 * Selectors to try when extracting job metadata from the page
 */
const TITLE_SELECTORS = [
    'h1',
    '.job-title',
    '.jobTitle',
    '[data-automation-id="jobTitle"]',
    '[class*="job-title"]',
    '[class*="jobTitle"]',
    'title'
];

const COMPANY_SELECTORS = [
    '[data-automation-id="company"]',
    '.company-name',
    '.companyName',
    '[class*="company"]',
    '[class*="employer"]',
    'meta[property="og:site_name"]'
];

export class JobTrackerTask extends BaseTask {
    constructor() {
        super({
            id: 'job-tracker',
            name: 'Job Tracker',
            description: 'Track where you applied with job title, company, and date',
            version: '1.0.0'
        });
    }

    async initialize() {
        // Ensure storage key exists
        const result = await chrome.storage.local.get(STORAGE_KEY);
        if (!result[STORAGE_KEY]) {
            await chrome.storage.local.set({ [STORAGE_KEY]: [] });
        }
    }

    /**
     * Extract job metadata from the current tab and save it
     * @param {Object} context - { tab, profile, settings }
     * @returns {Promise<Object>} The saved entry
     */
    async run(context) {
        this._status = 'running';

        try {
            const tab = context.tab;

            // Execute script in the tab to extract metadata
            const [result] = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: extractJobMetadata,
                args: [TITLE_SELECTORS, COMPANY_SELECTORS]
            });

            const metadata = result.result || {};

            const entry = {
                id: crypto.randomUUID(),
                jobTitle: metadata.jobTitle || tab.title || 'Unknown Position',
                company: metadata.company || 'Unknown Company',
                url: tab.url,
                appliedAt: new Date().toISOString(),
                status: 'applied'
            };

            // Append to stored entries
            const stored = await chrome.storage.local.get(STORAGE_KEY);
            const entries = stored[STORAGE_KEY] || [];
            entries.push(entry);
            await chrome.storage.local.set({ [STORAGE_KEY]: entries });

            this._lastResult = entry;
            this._status = 'done';
            return entry;
        } catch (error) {
            await this.onError(error);
            throw error;
        }
    }

    /**
     * @param {Error} error
     */
    async onError(error) {
        console.error('[JobTracker] Failed to track application:', error);
        this._status = 'error';
    }

    /**
     * Return all tracked entries
     * @returns {Promise<Array<Object>>}
     */
    async getEntries() {
        const result = await chrome.storage.local.get(STORAGE_KEY);
        return result[STORAGE_KEY] || [];
    }

    /**
     * Clear all tracked entries
     * @returns {Promise<void>}
     */
    async clearEntries() {
        await chrome.storage.local.set({ [STORAGE_KEY]: [] });
    }
}

/**
 * Runs inside the tab's page context to scrape job metadata
 * @param {string[]} titleSelectors
 * @param {string[]} companySelectors
 * @returns {{ jobTitle: string|null, company: string|null }}
 */
function extractJobMetadata(titleSelectors, companySelectors) {
    /**
     * Try each selector and return the first match's text
     * @param {string[]} selectors
     * @returns {string|null}
     */
    function firstMatch(selectors) {
        for (const sel of selectors) {
            try {
                // Handle meta tags separately
                if (sel.startsWith('meta[')) {
                    const meta = document.querySelector(sel);
                    if (meta?.content) return meta.content.trim();
                    continue;
                }
                const el = document.querySelector(sel);
                if (el?.textContent?.trim()) return el.textContent.trim();
            } catch { /* invalid selector — skip */ }
        }
        return null;
    }

    return {
        jobTitle: firstMatch(titleSelectors),
        company: firstMatch(companySelectors)
    };
}
