/**
 * FormSage Popup Script
 * Handles popup UI interactions and communication with content script
 * AI suggestions are routed through the service worker for security
 */

import { loadSettings, saveSettings, loadParsedProfile, loadApiKey } from '../profile/storage.js';
import { escapeHtml } from '../utils/sanitizer.js';

// DOM Elements
let analyzeBtn, fillBtn, aiSuggestBtn, aiSuggestText, settingsBtn, profileBtn, privacyBtn;
let statusIndicator, statusText;
let resultsSection, resultsList, resultsCount, resultsSummary;
let aiToggle, aiStatusText, aiBanner, aiBannerText, aiBannerAction;
let confirmModal, confirmList, confirmFillBtn, cancelFillBtn, modalCloseBtn;
let aiPreviewModal, aiResultsList, aiAcceptBtn, aiCancelBtn, aiModalCloseBtn;

// State
let currentFields = [];

/**
 * Initialize popup
 */
async function init() {
    // Get DOM elements
    analyzeBtn = document.getElementById('analyze-btn');
    fillBtn = document.getElementById('fill-btn');
    aiSuggestBtn = document.getElementById('ai-suggest-btn');
    aiSuggestText = document.getElementById('ai-suggest-text');
    settingsBtn = document.getElementById('settings-btn');
    profileBtn = document.getElementById('profile-btn');
    privacyBtn = document.getElementById('privacy-btn');
    statusIndicator = document.getElementById('status-indicator');
    statusText = document.getElementById('status-text');
    resultsSection = document.getElementById('results-section');
    resultsList = document.getElementById('results-list');
    resultsCount = document.getElementById('results-count');
    resultsSummary = document.getElementById('results-summary');
    aiToggle = document.getElementById('ai-toggle');
    aiStatusText = document.getElementById('ai-status-text');
    aiBanner = document.getElementById('ai-banner');
    aiBannerText = document.getElementById('ai-banner-text');
    aiBannerAction = document.getElementById('ai-banner-action');
    confirmModal = document.getElementById('confirm-modal');
    confirmList = document.getElementById('confirm-list');
    confirmFillBtn = document.getElementById('confirm-fill');
    cancelFillBtn = document.getElementById('cancel-fill');
    modalCloseBtn = document.getElementById('modal-close');
    aiPreviewModal = document.getElementById('ai-preview-modal');
    aiResultsList = document.getElementById('ai-results-list');
    aiAcceptBtn = document.getElementById('ai-accept');
    aiCancelBtn = document.getElementById('ai-cancel');
    aiModalCloseBtn = document.getElementById('ai-modal-close');

    // Load settings and check AI readiness
    const settings = await loadSettings();
    aiToggle.checked = settings.aiEnabled || false;
    await updateAiStatus();

    // Attach event listeners
    analyzeBtn.addEventListener('click', handleAnalyze);
    fillBtn.addEventListener('click', handleFillClick);
    aiSuggestBtn.addEventListener('click', handleAiSuggest);
    settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
    profileBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
    privacyBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
    aiToggle.addEventListener('change', handleAiToggle);
    aiBannerAction.addEventListener('click', () => chrome.runtime.openOptionsPage());
    confirmFillBtn.addEventListener('click', handleConfirmFill);
    cancelFillBtn.addEventListener('click', () => { confirmModal.style.display = 'none'; });
    modalCloseBtn.addEventListener('click', () => { confirmModal.style.display = 'none'; });
    aiAcceptBtn.addEventListener('click', handleAiAccept);
    aiCancelBtn.addEventListener('click', () => { aiPreviewModal.style.display = 'none'; });
    aiModalCloseBtn.addEventListener('click', () => { aiPreviewModal.style.display = 'none'; });

    // Check for existing analysis results
    chrome.storage.session.get('currentAnalysis', (result) => {
        if (result.currentAnalysis) {
            displayResults(result.currentAnalysis);
        }
    });

    updateStatus('Ready', 'ready');
}

/**
 * Update status bar
 */
function updateStatus(text, state = 'ready') {
    statusText.textContent = text;
    statusIndicator.className = 'status-indicator';
    if (state === 'analyzing') {
        statusIndicator.classList.add('analyzing');
    } else if (state === 'error') {
        statusIndicator.classList.add('error');
    } else if (state === 'ai') {
        statusIndicator.classList.add('ai-active');
    }
}

/**
 * Check AI readiness and update the AI section UI
 */
async function updateAiStatus() {
    const settings = await loadSettings();
    const enabled = settings.aiEnabled;
    const apiKey = await loadApiKey();

    if (!enabled) {
        aiStatusText.textContent = 'Disabled \u2014 toggle to enable';
        aiBanner.style.display = 'none';
        aiSuggestBtn.style.display = 'none';
    } else if (!apiKey) {
        aiStatusText.textContent = 'Enabled \u2014 needs API key';
        aiBanner.style.display = 'flex';
        aiBannerText.textContent = 'Add your API key in AI Settings to use suggestions';
        aiBannerAction.style.display = 'inline-block';
        aiBannerAction.textContent = 'Configure';
        showAiButton(false);
    } else {
        const provider = settings.aiProvider || 'groq';
        aiStatusText.textContent = `Enabled \u2014 ${provider === 'groq' ? 'Groq' : 'OpenRouter'}`;
        aiBanner.style.display = 'none';
        showAiButton(true);
    }
}

/**
 * Show or hide the AI suggest button
 */
function showAiButton(ready) {
    const unmatchedCount = currentFields.filter(f => !f.match?.value).length;

    if (ready && unmatchedCount > 0) {
        aiSuggestBtn.style.display = 'inline-flex';
        aiSuggestBtn.disabled = false;
        aiSuggestText.textContent = `AI Suggest (${unmatchedCount})`;
    } else if (ready && currentFields.length > 0) {
        // All fields matched, but AI can still improve / rewrite
        aiSuggestBtn.style.display = 'inline-flex';
        aiSuggestBtn.disabled = false;
        aiSuggestText.textContent = 'AI Enhance';
    } else if (ready) {
        // No analysis yet
        aiSuggestBtn.style.display = 'inline-flex';
        aiSuggestBtn.disabled = true;
        aiSuggestText.textContent = 'AI Suggest';
    } else {
        aiSuggestBtn.style.display = 'none';
    }
}

/**
 * Handle analyze button click
 */
async function handleAnalyze() {
    try {
        updateStatus('Analyzing page...', 'analyzing');
        analyzeBtn.disabled = true;

        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        if (!tab?.id) {
            throw new Error('No active tab found');
        }

        const profile = await loadParsedProfile();

        if (!profile) {
            updateStatus('No profile yet \u2014 click Edit Profile', 'error');
            return;
        }

        const response = await chrome.tabs.sendMessage(tab.id, {
            action: 'analyzeAndMatch',
            profile: profile
        });

        if (response.error) {
            throw new Error(response.error);
        }

        // Store results in session
        await chrome.storage.session.set({ currentAnalysis: response.fields });

        // Display results
        displayResults(response.fields, response.summary);

        const matchCount = response.fields.filter(f => f.match?.value).length;
        const totalCount = response.fields.length;
        updateStatus(`${totalCount} fields found, ${matchCount} matched`, 'ready');

    } catch (error) {
        console.error('Analysis failed:', error);

        let errorMsg = 'Analysis failed';
        if (error.message.includes('Receiving end does not exist')) {
            errorMsg = 'Refresh the page and try again';
        } else if (error.message.includes('cannot be scripted')) {
            errorMsg = 'Cannot analyze this page';
        } else {
            errorMsg = error.message.substring(0, 40);
        }

        updateStatus(errorMsg, 'error');

        // Try to inject content script if not present
        if (error.message.includes('Receiving end does not exist')) {
            try {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab?.id && !tab.url.startsWith('chrome://')) {
                    await chrome.scripting.executeScript({
                        target: { tabId: tab.id },
                        files: ['src/content/content-script.bundle.js']
                    });
                    updateStatus('Ready \u2014 try again', 'ready');
                }
            } catch (injectError) {
                console.error('Failed to inject content script:', injectError);
            }
        }
    } finally {
        analyzeBtn.disabled = false;
    }
}

/**
 * Display analysis results
 */
function displayResults(fields, summary) {
    currentFields = fields;
    resultsList.textContent = '';

    const matchedFields = fields.filter(f => f.match?.value);
    const unmatchedFields = fields.filter(f => !f.match?.value);
    resultsCount.textContent = matchedFields.length;

    if (fields.length === 0) {
        resultsSection.style.display = 'none';
        fillBtn.disabled = true;
        return;
    }

    resultsSection.style.display = 'block';
    fillBtn.disabled = matchedFields.length === 0;

    // Update AI button state
    updateAiStatus();

    // Show summary
    if (resultsSummary && summary) {
        resultsSummary.textContent = `${summary.matchRate}% match rate`;
        resultsSummary.style.display = 'inline';
    }

    // Show all fields (up to 8)
    const displayFields = fields.slice(0, 8);

    for (const field of displayFields) {
        const item = document.createElement('div');
        const hasValue = field.match?.value;
        const isAiGenerated = field.aiSource;
        const isSensitive = field.sensitive;

        let itemClass = 'result-item';
        if (isSensitive) itemClass += ' sensitive';
        if (isAiGenerated) itemClass += ' ai-generated';
        item.className = itemClass;

        // Badge logic
        let badgeClass, badgeText;
        const confidence = field.match?.confidence || 0;

        if (isAiGenerated) {
            badgeClass = 'ai';
            badgeText = field.aiSource === 'ai' ? 'AI' : 'Rule';
        } else if (hasValue && confidence >= 0.7) {
            badgeClass = '';
            badgeText = `${Math.round(confidence * 100)}%`;
        } else if (hasValue && confidence > 0) {
            badgeClass = 'low';
            badgeText = `${Math.round(confidence * 100)}%`;
        } else {
            badgeClass = 'none';
            badgeText = 'No match';
        }

        const labelText = escapeHtml(field.label || field.name || 'Unknown');
        const valueText = hasValue
            ? escapeHtml(field.match.value)
            : (field.aiSuggestion ? escapeHtml(field.aiSuggestion) : '\u2014');

        // Warnings
        const warningHtml = field.warnings?.length
            ? `<span class="result-warning">${escapeHtml(field.warnings[0])}</span>`
            : '';

        item.innerHTML = `
      <div class="result-info">
        <span class="result-label">${labelText}</span>
        <span class="result-value ${hasValue ? '' : 'empty'}">${valueText}</span>
        ${warningHtml}
      </div>
      <span class="result-badge ${badgeClass}">${badgeText}</span>
    `;

        resultsList.appendChild(item);
    }

    if (fields.length > 8) {
        const more = document.createElement('div');
        more.className = 'result-item more-indicator';
        more.innerHTML = `<span class="result-label" style="color: var(--text-muted);">
      + ${fields.length - 8} more fields
    </span>`;
        resultsList.appendChild(more);
    }
}

/**
 * Handle AI suggest button click - opens AI preview modal
 */
async function handleAiSuggest() {
    // Determine which fields to send to AI
    const unmatchedFields = currentFields.filter(f => !f.match?.value);
    const fieldsForAi = unmatchedFields.length > 0
        ? unmatchedFields
        : currentFields; // If all matched, send all for enhancement

    if (fieldsForAi.length === 0) return;

    try {
        aiSuggestBtn.disabled = true;
        aiSuggestText.textContent = 'Generating...';
        updateStatus('AI is thinking...', 'ai');

        const profile = await loadParsedProfile();

        // Send to service worker for AI processing
        const response = await chrome.runtime.sendMessage({
            action: 'generateAiSuggestionsBatch',
            fields: fieldsForAi,
            profile: profile
        });

        // Get error message from any possible key
        const errorMsg = response?.error || response?.aiError || '';

        if (response.success && response.results) {
            const aiCount = response.results.filter(r => r.aiSuggestion).length;
            if (aiCount > 0) {
                showAiPreview(response.results);
                updateStatus(`AI generated ${aiCount} suggestions`, 'ready');
            } else {
                updateStatus('AI returned no suggestions', 'error');
                aiBanner.style.display = 'flex';
                aiBannerText.textContent = errorMsg || 'No suggestions could be generated';
                aiBannerAction.style.display = 'none';
            }
        } else {
            updateStatus(errorMsg || 'AI suggestions failed', 'error');

            // Show helpful error in banner
            aiBanner.style.display = 'flex';
            if (errorMsg.includes('API key') || errorMsg.includes('Invalid API') || errorMsg.includes('401')) {
                aiBannerText.textContent = errorMsg;
                aiBannerAction.style.display = 'inline-block';
                aiBannerAction.textContent = 'Fix Key';
            } else if (errorMsg.includes('disabled')) {
                aiBannerText.textContent = errorMsg;
                aiBannerAction.style.display = 'none';
            } else if (errorMsg.includes('rate limit') || errorMsg.includes('429')) {
                aiBannerText.textContent = errorMsg;
                aiBannerAction.style.display = 'none';
            } else {
                aiBannerText.textContent = errorMsg || 'AI failed - check console for details';
                aiBannerAction.style.display = 'none';
            }
        }
    } catch (error) {
        console.error('AI suggest failed:', error);
        updateStatus('AI request failed', 'error');
    } finally {
        aiSuggestBtn.disabled = false;
        const unmatchedCount = currentFields.filter(f => !f.match?.value).length;
        aiSuggestText.textContent = unmatchedCount > 0 ? `AI Suggest (${unmatchedCount})` : 'AI Enhance';
    }
}

/**
 * Show AI preview modal with results
 */
function showAiPreview(results) {
    aiResultsList.textContent = '';

    for (const result of results) {
        const item = document.createElement('div');
        item.className = 'ai-result-item';

        // Build a clean question label -- skip cryptic IDs/hashes
        let rawLabel = result.label || '';
        const rawName = result.name || '';

        // If label looks like a UUID/hash (e.g., "cards cd2b857f f023"), prefer other sources
        const looksLikeHash = /^[0-9a-f\s\-]{8,}$/i.test(rawLabel) || /^field\d+$/i.test(rawLabel);
        if (!rawLabel || looksLikeHash) {
            // Try name, but skip if it also looks like a hash
            if (rawName && !/^[0-9a-f\s\-]{8,}$/i.test(rawName)) {
                rawLabel = rawName.replace(/[_\-\[\]]/g, ' ').replace(/([A-Z])/g, ' $1').trim();
            } else {
                rawLabel = result.placeholder || 'Form Question';
            }
        }

        // Truncate long questions for display but keep them readable
        let displayLabel = rawLabel;
        if (displayLabel.length > 120) {
            displayLabel = displayLabel.substring(0, 117) + '...';
        }

        const labelText = escapeHtml(displayLabel);
        const hasSuggestion = !!result.aiSuggestion;
        const suggestion = hasSuggestion ? escapeHtml(result.aiSuggestion) : 'No suggestion generated';
        const source = result.aiSource === 'ai' ? 'AI Generated' : (result.aiSource === 'fallback' ? 'Rule-based' : '');
        const errorText = result.aiError ? escapeHtml(result.aiError) : '';

        const checkId = `ai-check-${escapeHtml(result.id || result.name || Math.random().toString(36).slice(2))}`;

        item.innerHTML = `
      <div class="ai-result-header">
        <input type="checkbox" id="${checkId}" ${hasSuggestion ? 'checked' : 'disabled'}
          data-field-id="${escapeHtml(result.id || '')}" data-field-name="${escapeHtml(result.name || '')}"
          data-suggestion="${hasSuggestion ? escapeHtml(result.aiSuggestion) : ''}">
        <label for="${checkId}" class="ai-result-label" title="${escapeHtml(rawLabel)}">${labelText}</label>
        ${source ? `<span class="ai-source-badge ${escapeHtml(result.aiSource || '')}">${source}</span>` : ''}
      </div>
      <div class="ai-result-suggestion ${hasSuggestion ? '' : 'empty'}">
        ${hasSuggestion ? suggestion : errorText || 'Could not generate'}
      </div>
    `;

        aiResultsList.appendChild(item);
    }

    aiPreviewModal.style.display = 'flex';
}

/**
 * Handle accepting AI suggestions from preview modal
 */
function handleAiAccept() {
    const checkboxes = aiResultsList.querySelectorAll('input[type="checkbox"]:checked');

    for (const cb of checkboxes) {
        const fieldId = cb.dataset.fieldId;
        const fieldName = cb.dataset.fieldName;
        const suggestion = cb.dataset.suggestion;

        if (!suggestion) continue;

        // Find the field in currentFields and update it
        const field = currentFields.find(f =>
            (fieldId && f.id === fieldId) || (fieldName && f.name === fieldName)
        );

        if (field) {
            if (!field.match) field.match = {};
            field.match.value = suggestion;
            field.match.confidence = 0.6;
            field.match.source = 'ai';
            field.aiSuggestion = suggestion;
            field.aiSource = 'ai';
        }
    }

    // Update session storage
    chrome.storage.session.set({ currentAnalysis: currentFields });

    // Refresh the display
    displayResults(currentFields);

    // Close modal
    aiPreviewModal.style.display = 'none';

    const acceptedCount = checkboxes.length;
    updateStatus(`Accepted ${acceptedCount} AI suggestion${acceptedCount !== 1 ? 's' : ''}`, 'ready');
}

/**
 * Handle fill button click - show confirmation modal
 */
function handleFillClick() {
    const fillableFields = currentFields.filter(f => f.match?.value && !f.sensitive);
    const sensitiveFields = currentFields.filter(f => f.match?.value && f.sensitive);

    if (fillableFields.length === 0 && sensitiveFields.length === 0) {
        return;
    }

    confirmList.textContent = '';

    // Add regular fields (checked by default)
    for (const field of fillableFields) {
        addConfirmItem(field, true);
    }

    // Add sensitive fields (unchecked by default)
    for (const field of sensitiveFields) {
        addConfirmItem(field, false, true);
    }

    confirmModal.style.display = 'flex';
}

/**
 * Add item to confirmation list
 */
function addConfirmItem(field, checked, sensitive = false) {
    const id = `confirm-${escapeHtml(field.id || field.name || Math.random().toString(36).slice(2))}`;

    const item = document.createElement('div');
    item.className = 'confirm-item' + (sensitive ? ' sensitive' : '');

    const labelText = escapeHtml(field.label || field.name || 'Unknown');
    const valueText = escapeHtml(field.match?.value || '');
    const safeSource = escapeHtml(field.aiSource || '');
    const sourceTag = field.aiSource
        ? `<span class="confirm-source ${safeSource}">${field.aiSource === 'ai' ? 'AI' : 'Rule'}</span>`
        : '';

    item.innerHTML = `
    <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} data-field-id="${escapeHtml(field.id || '')}" data-field-name="${escapeHtml(field.name || '')}">
    <div class="confirm-item-info">
      <label for="${id}" class="confirm-item-label">
        ${labelText}${sensitive ? ' <span class="sensitive-badge">Sensitive</span>' : ''} ${sourceTag}
      </label>
      <div class="confirm-item-value">${valueText}</div>
    </div>
  `;

    confirmList.appendChild(item);
}

/**
 * Handle confirm fill button
 */
async function handleConfirmFill() {
    const checkboxes = confirmList.querySelectorAll('input[type="checkbox"]:checked');
    const selectedIds = Array.from(checkboxes).map(cb => ({
        id: cb.dataset.fieldId || null,
        name: cb.dataset.fieldName || null
    }));

    if (selectedIds.length === 0) {
        confirmModal.style.display = 'none';
        return;
    }

    const fieldsToFill = currentFields.filter(f =>
        selectedIds.some(s =>
            (s.id && s.id === f.id) || (s.name && s.name === f.name)
        )
    );

    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        const response = await chrome.tabs.sendMessage(tab.id, {
            action: 'executeFill',
            fields: fieldsToFill.map(f => ({
                id: f.id,
                name: f.name,
                label: f.label,
                value: f.match.value,
                htmlType: f.htmlType || f.inputType || 'text'
            }))
        });

        if (response.success || response.filledCount > 0) {
            updateStatus(`Filled ${response.filledCount} fields`, 'ready');
        } else {
            updateStatus(`Fill error: ${response.errors?.[0] || 'Unknown'}`, 'error');
        }
    } catch (error) {
        console.error('Fill failed:', error);
        updateStatus('Fill failed', 'error');
    }

    confirmModal.style.display = 'none';
}

/**
 * Handle AI toggle change
 */
async function handleAiToggle() {
    const enabled = aiToggle.checked;
    const settings = await loadSettings();
    settings.aiEnabled = enabled;
    await saveSettings(settings);
    await updateAiStatus();
}

// Initialize on load
document.addEventListener('DOMContentLoaded', init);
