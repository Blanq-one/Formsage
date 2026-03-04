/**
 * FormFillTask - Orchestrates the existing form-fill pipeline as a task
 * Thin wrapper — all actual logic stays in agents/ and content/
 */

import { BaseTask } from './base-task.js';
import { loadParsedProfile } from '../profile/storage.js';

export class FormFillTask extends BaseTask {
    constructor() {
        super({
            id: 'form-fill',
            name: 'Form Fill',
            description: 'Analyze page fields and auto-fill from your profile',
            version: '1.0.0'
        });
    }

    /**
     * Verify a profile exists before the task can run
     */
    async initialize() {
        const profile = await loadParsedProfile();
        if (!profile) {
            console.warn('[FormFillTask] No profile found — create one in Settings');
        }
    }

    /**
     * Analyze the active tab and match fields against the user profile
     * @param {Object} context - { tab, profile, settings }
     * @returns {Promise<Object>} Analysis results from the content script
     */
    async run(context) {
        this._status = 'running';

        try {
            const profile = context.profile || await loadParsedProfile();

            if (!profile) {
                throw new Error('No profile configured — open Settings to create one');
            }

            const response = await chrome.tabs.sendMessage(context.tab.id, {
                action: 'analyzeAndMatch',
                profile
            });

            if (response.error) {
                throw new Error(response.error);
            }

            this._lastResult = response;
            this._status = 'done';
            return response;
        } catch (error) {
            await this.onError(error);
            throw error;
        }
    }
}
