/**
 * Profile Storage - chrome.storage.local wrapper
 * Handles YAML raw text and parsed structure separately
 * 
 * Security: All data stored locally via chrome.storage.local
 * No external writes, no filesystem access
 */

import { validateProfile } from './schema.js';

const STORAGE_KEYS = {
    PROFILE_RAW: 'profile_raw_yaml',
    PROFILE_PARSED: 'profile_parsed',
    SETTINGS: 'formsage_settings',
    AI_API_KEY: 'ai_api_key'
};

/**
 * Default settings - AI disabled by default per PRD
 */
const DEFAULT_SETTINGS = {
    aiEnabled: false,
    aiProvider: 'groq',
    eeoEnabled: false,
    theme: 'dark'
};

/**
 * Simple YAML parser for profile data
 * Handles basic YAML structures without external dependencies
 * (Keeping custom parser to avoid bundling the full yaml package)
 */
function parseYaml(yamlString) {
    const result = {};
    const lines = yamlString.split('\n');
    let currentSection = null;
    let currentArrayItem = null;
    let inArray = false;

    for (let line of lines) {
        // Skip empty lines and comments
        if (!line.trim() || line.trim().startsWith('#')) continue;

        const indent = line.search(/\S/);
        const trimmed = line.trim();

        // Top-level section (no indent, ends with :)
        if (indent === 0 && trimmed.endsWith(':') && !trimmed.includes(' ')) {
            currentSection = trimmed.slice(0, -1);
            result[currentSection] = {};
            inArray = false;
            continue;
        }

        // Array item start
        if (trimmed.startsWith('- ')) {
            inArray = true;
            if (!Array.isArray(result[currentSection])) {
                result[currentSection] = [];
            }
            const content = trimmed.slice(2);
            if (content.includes(':')) {
                const [key, ...valueParts] = content.split(':');
                const value = valueParts.join(':').trim().replace(/^["']|["']$/g, '');
                currentArrayItem = { [key.trim()]: value };
                result[currentSection].push(currentArrayItem);
            } else if (content) {
                // Simple array value
                result[currentSection].push(content.replace(/^["']|["']$/g, ''));
                currentArrayItem = null;
            } else {
                currentArrayItem = {};
                result[currentSection].push(currentArrayItem);
            }
            continue;
        }

        // Key-value pair
        if (trimmed.includes(':')) {
            const colonIndex = trimmed.indexOf(':');
            const key = trimmed.slice(0, colonIndex).trim();
            let value = trimmed.slice(colonIndex + 1).trim();

            // Remove quotes
            value = value.replace(/^["']|["']$/g, '');

            // Handle arrays notation []
            if (value === '[]') {
                value = [];
            } else if (value === '{}') {
                value = {};
            }

            if (inArray && currentArrayItem && indent > 2) {
                // Nested property in array item
                currentArrayItem[key] = value;
            } else if (currentSection && result[currentSection]) {
                if (typeof result[currentSection] === 'object' && !Array.isArray(result[currentSection])) {
                    result[currentSection][key] = value;
                }
                inArray = false;
            }
        }
    }

    return result;
}

/**
 * Convert object to YAML string
 */
function stringifyYaml(obj, indent = 0) {
    let result = '';
    const prefix = '  '.repeat(indent);

    for (const [key, value] of Object.entries(obj)) {
        if (value === null || value === undefined || value === '') {
            result += `${prefix}${key}: ""\n`;
        } else if (Array.isArray(value)) {
            if (value.length === 0) {
                result += `${prefix}${key}: []\n`;
            } else if (typeof value[0] === 'object') {
                result += `${prefix}${key}:\n`;
                for (const item of value) {
                    const entries = Object.entries(item);
                    if (entries.length > 0) {
                        const [firstKey, firstValue] = entries[0];
                        result += `${prefix}  - ${firstKey}: "${firstValue || ''}"\n`;
                        for (let i = 1; i < entries.length; i++) {
                            result += `${prefix}    ${entries[i][0]}: "${entries[i][1] || ''}"\n`;
                        }
                    }
                }
            } else {
                result += `${prefix}${key}:\n`;
                for (const item of value) {
                    result += `${prefix}  - "${item}"\n`;
                }
            }
        } else if (typeof value === 'object') {
            result += `${prefix}${key}:\n`;
            result += stringifyYaml(value, indent + 1);
        } else {
            result += `${prefix}${key}: "${value}"\n`;
        }
    }

    return result;
}

/**
 * Save raw YAML and parsed profile
 * @param {string} yamlString - Raw YAML text
 * @returns {Promise<{success: boolean, errors?: Array}>}
 */
export async function saveProfile(yamlString) {
    try {
        const parsed = parseYaml(yamlString);
        const validation = validateProfile(parsed);

        // Store both raw and parsed
        await chrome.storage.local.set({
            [STORAGE_KEYS.PROFILE_RAW]: yamlString,
            [STORAGE_KEYS.PROFILE_PARSED]: parsed
        });

        return { success: true, parsed, validation };
    } catch (error) {
        return { success: false, errors: [{ path: 'yaml', error: error.message }] };
    }
}

/**
 * Load raw YAML string
 * @returns {Promise<string>}
 */
export async function loadRawProfile() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.PROFILE_RAW);
    return result[STORAGE_KEYS.PROFILE_RAW] || '';
}

/**
 * Load parsed profile object
 * @returns {Promise<Object|null>}
 */
export async function loadParsedProfile() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.PROFILE_PARSED);
    return result[STORAGE_KEYS.PROFILE_PARSED] || null;
}

/**
 * Load starter template
 * @returns {Promise<string>}
 */
export async function loadTemplate() {
    try {
        const response = await fetch(chrome.runtime.getURL('src/profile/template.yaml'));
        return await response.text();
    } catch (error) {
        console.error('Failed to load template:', error);
        return '# FormSage Profile\n\npersonal:\n  first_name: ""\n  last_name: ""\n';
    }
}

/**
 * Save settings
 * @param {Object} settings - Settings object
 */
export async function saveSettings(settings) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: settings });
}

/**
 * Load settings with defaults
 * @returns {Promise<Object>}
 */
export async function loadSettings() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    return { ...DEFAULT_SETTINGS, ...(result[STORAGE_KEYS.SETTINGS] || {}) };
}

/**
 * Save AI API key (stored separately for security)
 * @param {string} apiKey
 */
export async function saveApiKey(apiKey) {
    await chrome.storage.local.set({ [STORAGE_KEYS.AI_API_KEY]: apiKey });
}

/**
 * Load AI API key
 * @returns {Promise<string|null>}
 */
export async function loadApiKey() {
    const result = await chrome.storage.local.get(STORAGE_KEYS.AI_API_KEY);
    return result[STORAGE_KEYS.AI_API_KEY] || null;
}

/**
 * Delete all stored data
 */
export async function deleteAllData() {
    await chrome.storage.local.clear();
}

/**
 * Export profile as JSON
 * @returns {Promise<string>}
 */
export async function exportProfile() {
    const raw = await loadRawProfile();
    const settings = await loadSettings();
    return JSON.stringify({ profile: raw, settings, exportedAt: new Date().toISOString() }, null, 2);
}

/**
 * Import profile from JSON with validation
 * @param {string} jsonString
 * @throws {Error} if import data is invalid or malicious
 */
export async function importProfile(jsonString) {
    if (typeof jsonString !== 'string') {
        throw new Error('Import data must be a string');
    }

    // Limit import size to 500KB to prevent abuse
    if (jsonString.length > 512000) {
        throw new Error('Import file too large (max 500KB)');
    }

    let data;
    try {
        data = JSON.parse(jsonString);
    } catch (e) {
        throw new Error('Invalid JSON format');
    }

    if (!data || typeof data !== 'object') {
        throw new Error('Import data must be a JSON object');
    }

    // Validate profile: must be a string (YAML text)
    if (data.profile !== undefined) {
        if (typeof data.profile !== 'string') {
            throw new Error('Profile data must be a YAML string');
        }
        if (data.profile.length > 100000) {
            throw new Error('Profile data too large');
        }
        await saveProfile(data.profile);
    }

    // Validate settings: only allow known keys with safe types
    if (data.settings !== undefined) {
        if (typeof data.settings !== 'object' || data.settings === null) {
            throw new Error('Settings must be an object');
        }
        const safeSettings = {};
        const allowedKeys = { aiEnabled: 'boolean', aiProvider: 'string', eeoEnabled: 'boolean', theme: 'string' };
        for (const [key, expectedType] of Object.entries(allowedKeys)) {
            if (key in data.settings && typeof data.settings[key] === expectedType) {
                safeSettings[key] = data.settings[key];
            }
        }
        // Whitelist provider values
        if (safeSettings.aiProvider && !['groq', 'openrouter'].includes(safeSettings.aiProvider)) {
            safeSettings.aiProvider = 'groq';
        }
        // Whitelist theme values
        if (safeSettings.theme && !['dark', 'light'].includes(safeSettings.theme)) {
            safeSettings.theme = 'dark';
        }
        const currentSettings = await loadSettings();
        await saveSettings({ ...currentSettings, ...safeSettings });
    }
}
