/**
 * FormSage Options Script
 * Handles profile editing, settings, and privacy controls
 */

import {
    saveProfile,
    loadRawProfile,
    loadTemplate,
    loadSettings,
    saveSettings,
    saveApiKey,
    loadApiKey,
    exportProfile,
    importProfile,
    deleteAllData
} from '../profile/storage.js';

// DOM Elements
let yamlEditor, lineNumbers, validationStatus, validationIcon, validationText;
let saveBtn, resetTemplateBtn, importBtn, exportBtn, importFileInput;
let aiEnabledToggle, aiConfigSection, aiProviderSelect, apiKeyInput, toggleKeyVisibilityBtn, saveApiKeyBtn;
let eeoEnabledToggle, deleteAllBtn;
let navItems, tabContents;

/**
 * Initialize options page
 */
async function init() {
    // Get DOM elements
    yamlEditor = document.getElementById('yaml-editor');
    lineNumbers = document.getElementById('line-numbers');
    validationStatus = document.getElementById('validation-status');
    validationIcon = validationStatus.querySelector('.validation-icon');
    validationText = validationStatus.querySelector('.validation-text');

    saveBtn = document.getElementById('save-btn');
    resetTemplateBtn = document.getElementById('reset-template-btn');
    importBtn = document.getElementById('import-btn');
    exportBtn = document.getElementById('export-btn');
    importFileInput = document.getElementById('import-file-input');

    aiEnabledToggle = document.getElementById('ai-enabled-toggle');
    aiConfigSection = document.getElementById('ai-config-section');
    aiProviderSelect = document.getElementById('ai-provider');
    apiKeyInput = document.getElementById('api-key-input');
    toggleKeyVisibilityBtn = document.getElementById('toggle-key-visibility');
    saveApiKeyBtn = document.getElementById('save-api-key-btn');

    eeoEnabledToggle = document.getElementById('eeo-enabled-toggle');
    deleteAllBtn = document.getElementById('delete-all-btn');

    navItems = document.querySelectorAll('.nav-item');
    tabContents = document.querySelectorAll('.tab-content');

    // Load saved data
    await loadData();

    // Attach event listeners
    attachEventListeners();

    // Initialize line numbers
    updateLineNumbers();
}

/**
 * Load saved profile and settings
 */
async function loadData() {
    // Load profile
    let rawProfile = await loadRawProfile();
    if (!rawProfile) {
        rawProfile = await loadTemplate();
    }
    yamlEditor.value = rawProfile;

    // Load settings
    const settings = await loadSettings();
    aiEnabledToggle.checked = settings.aiEnabled || false;
    eeoEnabledToggle.checked = settings.eeoEnabled || false;

    // Load AI provider selection
    if (settings.aiProvider && aiProviderSelect) {
        aiProviderSelect.value = settings.aiProvider;
    }

    if (settings.aiEnabled) {
        aiConfigSection.style.display = 'block';
    }

    // Load API key
    const apiKey = await loadApiKey();
    if (apiKey) {
        apiKeyInput.value = apiKey;
    }
}

/**
 * Attach event listeners
 */
function attachEventListeners() {
    // Tab navigation
    navItems.forEach(item => {
        item.addEventListener('click', () => switchTab(item.dataset.tab));
    });

    // Editor events
    yamlEditor.addEventListener('input', handleEditorInput);
    yamlEditor.addEventListener('scroll', syncScroll);
    yamlEditor.addEventListener('keydown', handleTabKey);

    // Profile actions
    saveBtn.addEventListener('click', handleSave);
    resetTemplateBtn.addEventListener('click', handleResetTemplate);
    importBtn.addEventListener('click', () => importFileInput.click());
    importFileInput.addEventListener('change', handleImport);
    exportBtn.addEventListener('click', handleExport);

    // AI settings
    aiEnabledToggle.addEventListener('change', handleAiToggle);
    aiProviderSelect.addEventListener('change', handleProviderChange);
    toggleKeyVisibilityBtn.addEventListener('click', toggleKeyVisibility);
    saveApiKeyBtn.addEventListener('click', handleSaveApiKey);

    // Privacy settings
    eeoEnabledToggle.addEventListener('change', handleEeoToggle);
    deleteAllBtn.addEventListener('click', handleDeleteAll);
}

/**
 * Switch active tab
 */
function switchTab(tabId) {
    navItems.forEach(item => {
        item.classList.toggle('active', item.dataset.tab === tabId);
    });

    tabContents.forEach(content => {
        content.classList.toggle('active', content.id === `tab-${tabId}`);
    });
}

/**
 * Handle editor input
 */
function handleEditorInput() {
    updateLineNumbers();
    validateYaml();
}

/**
 * Update line numbers
 */
function updateLineNumbers() {
    const lines = yamlEditor.value.split('\n').length;
    lineNumbers.textContent = '';
    const fragment = document.createDocumentFragment();
    for (let i = 1; i <= lines; i++) {
        const span = document.createElement('div');
        span.textContent = i;
        fragment.appendChild(span);
    }
    lineNumbers.appendChild(fragment);
}

/**
 * Sync scroll between editor and line numbers
 */
function syncScroll() {
    lineNumbers.scrollTop = yamlEditor.scrollTop;
}

/**
 * Handle tab key for indentation
 */
function handleTabKey(e) {
    if (e.key === 'Tab') {
        e.preventDefault();
        const start = yamlEditor.selectionStart;
        const end = yamlEditor.selectionEnd;
        yamlEditor.value = yamlEditor.value.substring(0, start) + '  ' + yamlEditor.value.substring(end);
        yamlEditor.selectionStart = yamlEditor.selectionEnd = start + 2;
        handleEditorInput();
    }
}

/**
 * Simple YAML validation
 */
function validateYaml() {
    const content = yamlEditor.value;

    try {
        // Basic structure checks
        const lines = content.split('\n');
        let isValid = true;
        let errorLine = -1;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!line.trim() || line.trim().startsWith('#')) continue;

            // Check for tabs (YAML uses spaces)
            if (line.includes('\t')) {
                isValid = false;
                errorLine = i + 1;
                break;
            }

            // Check for unclosed quotes
            const quotes = (line.match(/"/g) || []).length;
            if (quotes % 2 !== 0) {
                isValid = false;
                errorLine = i + 1;
                break;
            }
        }

        if (isValid) {
            showValidation(true, 'Valid YAML');
        } else {
            showValidation(false, `Error at line ${errorLine}`);
        }
    } catch (error) {
        showValidation(false, 'Invalid YAML');
    }
}

/**
 * Show validation status
 */
function showValidation(valid, message) {
    validationStatus.classList.toggle('error', !valid);
    validationIcon.textContent = valid ? '\u2713' : '\u2717';
    validationText.textContent = message;
}

/**
 * Handle save button
 */
async function handleSave() {
    const result = await saveProfile(yamlEditor.value);

    if (result.success) {
        showValidation(true, 'Saved successfully');
        saveBtn.textContent = 'Saved!';
        setTimeout(() => {
            saveBtn.textContent = 'Save Profile';
        }, 2000);
    } else {
        showValidation(false, result.errors?.[0]?.error || 'Save failed');
    }
}

/**
 * Handle reset to template
 */
async function handleResetTemplate() {
    if (confirm('Reset profile to default template? This will overwrite your current data.')) {
        const template = await loadTemplate();
        yamlEditor.value = template;
        handleEditorInput();
        showValidation(true, 'Reset to template');
    }
}

/**
 * Handle import
 */
async function handleImport(e) {
    const file = e.target.files[0];
    if (!file) return;

    try {
        const content = await file.text();
        await importProfile(content);
        await loadData();
        showValidation(true, 'Imported successfully');
    } catch (error) {
        showValidation(false, 'Import failed: ' + error.message);
    }

    importFileInput.value = '';
}

/**
 * Handle export
 */
async function handleExport() {
    try {
        const data = await exportProfile();
        const blob = new Blob([data], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `formsage-profile-${new Date().toISOString().split('T')[0]}.json`;
        a.click();

        URL.revokeObjectURL(url);
    } catch (error) {
        console.error('Export failed:', error);
    }
}

/**
 * Handle AI toggle
 */
async function handleAiToggle() {
    const enabled = aiEnabledToggle.checked;
    aiConfigSection.style.display = enabled ? 'block' : 'none';

    const settings = await loadSettings();
    settings.aiEnabled = enabled;
    await saveSettings(settings);
}

/**
 * Handle AI provider selection change
 */
async function handleProviderChange() {
    const settings = await loadSettings();
    settings.aiProvider = aiProviderSelect.value;
    await saveSettings(settings);
}

/**
 * Toggle API key visibility
 */
function toggleKeyVisibility() {
    const isPassword = apiKeyInput.type === 'password';
    apiKeyInput.type = isPassword ? 'text' : 'password';
    toggleKeyVisibilityBtn.textContent = isPassword ? 'Hide' : 'Show';
}

/**
 * Handle save API key with basic validation
 */
async function handleSaveApiKey() {
    const key = apiKeyInput.value.trim();
    if (!key) return;

    // Basic validation: API keys should be alphanumeric with dashes/underscores
    if (key.length < 10 || key.length > 256) {
        showValidation(false, 'API key seems invalid (check length)');
        return;
    }

    // Block obviously invalid values
    if (/[<>"';&|]/.test(key)) {
        showValidation(false, 'API key contains invalid characters');
        return;
    }

    await saveApiKey(key);
    saveApiKeyBtn.textContent = 'Saved!';
    setTimeout(() => {
        saveApiKeyBtn.textContent = 'Save API Key';
    }, 2000);
}

/**
 * Handle EEO toggle
 */
async function handleEeoToggle() {
    const settings = await loadSettings();
    settings.eeoEnabled = eeoEnabledToggle.checked;
    await saveSettings(settings);
}

/**
 * Handle delete all data
 */
async function handleDeleteAll() {
    if (confirm('Are you sure you want to delete ALL your FormSage data? This cannot be undone.')) {
        if (confirm('This is your last chance to cancel. Delete everything?')) {
            await deleteAllData();
            yamlEditor.value = '';
            aiEnabledToggle.checked = false;
            eeoEnabledToggle.checked = false;
            apiKeyInput.value = '';
            aiConfigSection.style.display = 'none';
            showValidation(true, 'All data deleted');
        }
    }
}

// Initialize on load
document.addEventListener('DOMContentLoaded', init);
