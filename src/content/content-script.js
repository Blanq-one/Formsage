/**
 * FormSage Content Script
 * Runs on all pages - handles DOM analysis and autofill execution
 * 
 * This file is the source entry point. It imports from agent modules
 * and is bundled by esbuild into content-script.bundle.js for use
 * in the Chrome extension (content scripts can't use ES module imports).
 * 
 * Run `npm run build` to generate the bundle.
 */

// Agent modules - properly separated by capability tier
import {
    CapabilityTiers,
    setExecutionContext,
    resetToAutonomous,
    executeWithGuard
} from '../agents/capabilities.js';

import {
    analyzePageFields,
    detectFormSections
} from '../agents/analyzer.js';

import {
    matchFieldsToProfile,
    rankSuggestions,
    flagAmbiguities,
    getMatchSummary
} from '../agents/matcher.js';

/**
 * Execute autofill on fields (Tier 2 - requires user confirmation)
 * Uses executeWithGuard to enforce capability tier constraints.
 * @param {Array} fieldsToFill - Array of field data with values to fill
 * @returns {Promise<{success: boolean, filledCount: number, errors: string[]}>}
 */
async function executeFill(fieldsToFill) {
    return executeWithGuard('fill_field', async () => {
        let filledCount = 0;
        const errors = [];

        // Values that are never real answers (e.g. accessibility placeholder echoed by AI)
        const SKIP_FILL_VALUES = new Set(['not disabled', 'disabled', 'optional', 'required']);
        for (const fieldData of fieldsToFill) {
            try {
                const val = (fieldData.value || '').trim().toLowerCase();
                if (SKIP_FILL_VALUES.has(val) || val === '') {
                    continue; // Don't fill with status text or empty
                }

                let element = null;

                // Locate the field element safely
                if (fieldData.id) {
                    element = document.getElementById(fieldData.id);
                }
                if (!element && fieldData.name) {
                    element = document.querySelector(`[name="${CSS.escape(fieldData.name)}"]`);
                }
                // For custom widgets, also try data-automation-id
                if (!element && fieldData.name) {
                    element = document.querySelector(`[data-automation-id="${CSS.escape(fieldData.name)}"]`);
                }
                // Last resort: try aria-label matching for custom dropdowns
                if (!element && fieldData.label && fieldData.htmlType === 'combobox') {
                    element = document.querySelector(`[aria-label="${CSS.escape(fieldData.label)}"]`);
                }

                if (!element) {
                    errors.push(`Field not found: ${fieldData.id || fieldData.name || fieldData.label}`);
                    continue;
                }

                const htmlType = fieldData.htmlType || element.type || 'text';

                // --- RADIO BUTTON ---
                if (htmlType === 'radio') {
                    const radios = document.querySelectorAll(
                        `input[type="radio"][name="${CSS.escape(fieldData.name)}"]`
                    );
                    let found = false;
                    for (const radio of radios) {
                        if (radio.value === fieldData.value) {
                            radio.checked = true;
                            radio.dispatchEvent(new Event('change', { bubbles: true }));
                            radio.dispatchEvent(new Event('input', { bubbles: true }));
                            highlightElement(radio);
                            found = true;
                            break;
                        }
                    }
                    if (!found) {
                        // Try partial match on radio values
                        const normalized = fieldData.value.toLowerCase().trim();
                        for (const radio of radios) {
                            if (radio.value.toLowerCase().trim().includes(normalized) ||
                                normalized.includes(radio.value.toLowerCase().trim())) {
                                radio.checked = true;
                                radio.dispatchEvent(new Event('change', { bubbles: true }));
                                radio.dispatchEvent(new Event('input', { bubbles: true }));
                                highlightElement(radio);
                                found = true;
                                break;
                            }
                        }
                    }
                    if (found) filledCount++;
                    else errors.push(`No matching radio option for: ${fieldData.name}`);
                    continue;
                }

                // --- CHECKBOX GROUP (Yes/No/Not applicable acting as radio) ---
                if (htmlType === 'checkbox-group') {
                    let checkboxes = [];
                    if (fieldData.name) {
                        checkboxes = Array.from(document.querySelectorAll(
                            `input[type="checkbox"][name="${CSS.escape(fieldData.name)}"]`
                        ));
                    }
                    // Fallback: find group by question label (when checkboxes have different names or no name)
                    if (checkboxes.length <= 1 && fieldData.label && fieldData.label.length > 5) {
                        const questionSnippet = fieldData.label.substring(0, 80).trim();
                        const allTextNodes = document.querySelectorAll('p, legend, div, span, label, h3, h4, h5');
                        for (const el of allTextNodes) {
                            const text = el.textContent.trim();
                            if (text.length < 15) continue;
                            const hasMatch = text.includes(questionSnippet) || questionSnippet.includes(text.substring(0, 80));
                            if (hasMatch) {
                                const container = el.closest('.question, .field, .form-group, .field-wrapper, fieldset, [class*="question"], [class*="field"]') || el.parentElement;
                                if (container) {
                                    const inContainer = container.querySelectorAll('input[type="checkbox"]');
                                    if (inContainer.length >= 2) {
                                        checkboxes = Array.from(inContainer);
                                        break;
                                    }
                                }
                            }
                        }
                    }

                    let found = false;
                    const targetVal = (fieldData.value || '').toLowerCase().trim();

                    for (const cb of checkboxes) {
                        let cbLabel = '';
                        if (cb.id) {
                            try {
                                const lbl = document.querySelector(`label[for="${CSS.escape(cb.id)}"]`);
                                if (lbl) cbLabel = lbl.textContent.trim().toLowerCase();
                            } catch (e) { /* ignore */ }
                        }
                        if (!cbLabel) {
                            const parentLbl = cb.closest('label');
                            if (parentLbl) {
                                const clone = parentLbl.cloneNode(true);
                                clone.querySelectorAll('input').forEach(el => el.remove());
                                cbLabel = clone.textContent.trim().toLowerCase();
                            }
                        }
                        const cbValue = (cb.value || '').toLowerCase().trim();

                        if (cbLabel === targetVal || cbValue === targetVal ||
                            cbLabel.includes(targetVal) || targetVal.includes(cbLabel)) {
                            cb.checked = true;
                            cb.dispatchEvent(new Event('change', { bubbles: true }));
                            cb.dispatchEvent(new Event('click', { bubbles: true }));
                            highlightElement(cb);
                            found = true;
                            break;
                        }
                    }

                    if (found) filledCount++;
                    else errors.push(`No matching checkbox option for: ${fieldData.label || fieldData.name}`);
                    continue;
                }

                // --- CHECKBOX ---
                if (htmlType === 'checkbox') {
                    const shouldCheck = fieldData.value === 'true' || fieldData.value === 'yes' || fieldData.value === '1';
                    if (element.checked !== shouldCheck) {
                        element.checked = shouldCheck;
                        element.dispatchEvent(new Event('change', { bubbles: true }));
                        element.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                    highlightElement(element);
                    filledCount++;
                    continue;
                }

                // --- SELECT DROPDOWN ---
                if (htmlType === 'select' || element.tagName === 'SELECT') {
                    const options = Array.from(element.options);
                    let matched = false;

                    // Try exact value match
                    for (const opt of options) {
                        if (opt.value === fieldData.value) {
                            element.value = opt.value;
                            matched = true;
                            break;
                        }
                    }

                    // Try text match if value didn't work
                    if (!matched) {
                        const normalized = fieldData.value.toLowerCase().trim();
                        for (const opt of options) {
                            const optText = opt.text.toLowerCase().trim();
                            if (optText === normalized || optText.includes(normalized) || normalized.includes(optText)) {
                                element.value = opt.value;
                                matched = true;
                                break;
                            }
                        }
                    }

                    if (matched) {
                        element.dispatchEvent(new Event('change', { bubbles: true }));
                        element.dispatchEvent(new Event('input', { bubbles: true }));
                        highlightElement(element);
                        filledCount++;
                    } else {
                        errors.push(`No matching option for ${fieldData.name}: "${fieldData.value}"`);
                    }
                    continue;
                }

                // --- CUSTOM DROPDOWN / COMBOBOX (non-native) ---
                if (htmlType === 'combobox') {
                    const filled = await fillCustomDropdown(element, fieldData);
                    if (filled) {
                        highlightElement(element);
                        filledCount++;
                    } else {
                        errors.push(`Could not select option for custom dropdown: ${fieldData.name || fieldData.label}`);
                    }
                    continue;
                }

                // --- TEXT, EMAIL, TEL, TEXTAREA, URL, NUMBER, DATE, etc. ---
                const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
                    window.HTMLInputElement.prototype, 'value'
                )?.set;
                const nativeTextareaValueSetter = Object.getOwnPropertyDescriptor(
                    window.HTMLTextAreaElement.prototype, 'value'
                )?.set;

                const setter = element.tagName === 'TEXTAREA'
                    ? nativeTextareaValueSetter
                    : nativeInputValueSetter;

                if (setter) {
                    setter.call(element, fieldData.value);
                } else {
                    element.value = fieldData.value;
                }

                element.dispatchEvent(new Event('input', { bubbles: true }));
                element.dispatchEvent(new Event('change', { bubbles: true }));
                element.dispatchEvent(new Event('blur', { bubbles: true }));
                highlightElement(element);
                filledCount++;

            } catch (error) {
                errors.push(`Error filling ${fieldData.id || fieldData.name}: ${error.message}`);
            }
        }

        console.log(`[FormSage] Filled ${filledCount}/${fieldsToFill.length} fields`);

        return {
            success: errors.length === 0,
            filledCount,
            errors
        };
    });
}

/**
 * Fill a custom dropdown widget (non-native <select>)
 * Strategy: click to open -> find matching option -> click option
 * Works with ARIA-based dropdowns used by Workday, Greenhouse, Lever, etc.
 * 
 * @param {HTMLElement} trigger - The dropdown trigger element
 * @param {Object} fieldData - Field data with value to fill
 * @returns {Promise<boolean>} Whether the fill succeeded
 */
async function fillCustomDropdown(trigger, fieldData) {
    const targetValue = (fieldData.value || '').toLowerCase().trim();
    if (!targetValue) return false;

    try {
        // Step 1: Click the trigger to open the dropdown
        trigger.click();
        trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        trigger.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

        // Wait for dropdown to open (ATS platforms often have animation delays)
        await new Promise(resolve => setTimeout(resolve, 300));

        // Step 2: Find the listbox/options container
        let listbox = null;

        // Method A: aria-owns or aria-controls
        const ownsId = trigger.getAttribute('aria-owns') || trigger.getAttribute('aria-controls');
        if (ownsId) {
            listbox = document.getElementById(ownsId);
        }

        // Method B: Look for a newly-visible listbox in the DOM
        if (!listbox) {
            const allListboxes = document.querySelectorAll('[role="listbox"], [role="menu"], ul[aria-expanded="true"]');
            for (const lb of allListboxes) {
                const rect = lb.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) {
                    listbox = lb;
                    break;
                }
            }
        }

        // Method C: Look within the trigger's parent
        if (!listbox) {
            const container = trigger.closest('[data-automation-id], .form-group, .field-wrapper') || trigger.parentElement;
            if (container) {
                listbox = container.querySelector('[role="listbox"], ul, .dropdown-menu, [class*="option"], [class*="menu"]');
            }
        }

        if (!listbox) {
            // Close attempt and give up
            document.body.click();
            return false;
        }

        // Step 3: Find the matching option (exact, partial, then fuzzy by keywords)
        const optionItems = Array.from(listbox.querySelectorAll('[role="option"], li, [data-value]'));
        let matched = false;
        let bestItem = null;

        for (const item of optionItems) {
            const text = (item.textContent || '').trim().toLowerCase();
            const dataValue = (item.getAttribute('data-value') || '').toLowerCase();

            if (text === targetValue || dataValue === targetValue ||
                text.includes(targetValue) || targetValue.includes(text)) {
                bestItem = item;
                matched = true;
                break;
            }
        }

        // Fuzzy: when value is free text (e.g. "I found the publication of my research"), pick best option by keywords
        if (!matched && targetValue.length > 15) {
            const keywords = targetValue.split(/\s+/).filter(w => w.length > 3).map(w => w.toLowerCase());
            const optionKeywordHints = {
                'university': ['university', 'college', 'school', 'campus', 'student', 'research', 'publication', 'academic'],
                'referral': ['referral', 'referred', 'friend', 'colleague', 'someone'],
                'job board': ['job', 'board', 'linkedin', 'indeed', 'glassdoor', 'career'],
                'social media': ['social', 'twitter', 'facebook', 'linkedin', 'instagram'],
                'recruiter': ['recruiter', 'recruiting', 'recruitment', 'headhunter'],
                'internal': ['internal', 'employee', 'current'],
                'contractor': ['contractor', 'conversion'],
                'event': ['event', 'fair', 'conference', 'career fair']
            };
            let bestScore = 0;
            for (const item of optionItems) {
                const optText = (item.textContent || '').trim().toLowerCase();
                let score = 0;
                for (const kw of keywords) {
                    if (optText.includes(kw)) score += 2;
                    for (const [hintKey, hintWords] of Object.entries(optionKeywordHints)) {
                        if (optText.includes(hintKey) && hintWords.some(h => kw.includes(h) || h.includes(kw))) score += 3;
                    }
                }
                if (score > bestScore) {
                    bestScore = score;
                    bestItem = item;
                }
            }
            if (bestItem) matched = true;
        }

        if (matched && bestItem) {
            bestItem.scrollIntoView({ block: 'nearest' });
            bestItem.click();
            bestItem.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            bestItem.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        } else if (!matched) {
            document.body.click();
            trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }

        // Small delay for the framework to process
        await new Promise(resolve => setTimeout(resolve, 150));

        return matched;
    } catch (error) {
        console.warn(`[FormSage] Custom dropdown fill failed:`, error);
        return false;
    }
}

/**
 * Add a temporary visual highlight to a filled element
 * @param {HTMLElement} element
 */
function highlightElement(element) {
    element.style.outline = '2px solid #4f46e5';
    element.style.outlineOffset = '2px';
    setTimeout(() => {
        element.style.outline = '';
        element.style.outlineOffset = '';
    }, 3000);
}

/**
 * Clear previously filled fields (Tier 2 - user-gated)
 * @param {Array} fieldsToClear - Array of field identifiers to clear
 * @returns {Promise<{success: boolean, clearedCount: number}>}
 */
async function clearFields(fieldsToClear) {
    return executeWithGuard('clear_field', async () => {
        let clearedCount = 0;

        for (const fieldData of fieldsToClear) {
            try {
                let element = null;
                if (fieldData.id) {
                    element = document.getElementById(fieldData.id);
                }
                if (!element && fieldData.name) {
                    element = document.querySelector(`[name="${CSS.escape(fieldData.name)}"]`);
                }

                if (element) {
                    element.value = '';
                    element.dispatchEvent(new Event('input', { bubbles: true }));
                    element.dispatchEvent(new Event('change', { bubbles: true }));
                    element.style.outline = '';
                    element.style.outlineOffset = '';
                    clearedCount++;
                }
            } catch (error) {
                console.warn(`[FormSage] Failed to clear field: ${error.message}`);
            }
        }

        return { success: true, clearedCount };
    });
}

/**
 * Serialize field data for messaging (strip DOM element references)
 * Chrome messaging can't transfer DOM elements.
 * @param {Array} fields - Fields with possible element references
 * @returns {Array} Serializable field objects
 */
function serializeFields(fields) {
    return fields.map(field => {
        const { element, ...serializable } = field;
        return serializable;
    });
}

/**
 * Message handler - routes commands from popup/service worker
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('[FormSage] Received message:', message.action);

    if (message.action === 'analyzeAndMatch') {
        (async () => {
            try {
                // Tier 0: Analyze page fields (autonomous)
                const fields = await analyzePageFields();

                // Tier 1: Match to profile (autonomous)
                const matched = await matchFieldsToProfile(fields, message.profile);

                // Tier 1: Rank suggestions by confidence
                const ranked = await rankSuggestions(matched);

                // Tier 1: Flag ambiguous matches
                const flagged = await flagAmbiguities(ranked);

                // Generate summary statistics
                const summary = getMatchSummary(flagged);

                // Detect form sections
                const sections = await detectFormSections();

                // Serialize and respond (strip DOM element references)
                sendResponse({
                    fields: serializeFields(flagged),
                    summary,
                    sections: sections.map(s => ({ type: s.type, title: s.title }))
                });
            } catch (error) {
                console.error('[FormSage] Analysis error:', error);
                sendResponse({ error: error.message });
            }
        })();
        return true; // Keep message channel open for async response
    }

    if (message.action === 'executeFill') {
        // Tier 2: Set user-triggered context before execution
        setExecutionContext({ userTriggered: true });

        (async () => {
            try {
                const result = await executeFill(message.fields);
                sendResponse(result);
            } catch (error) {
                sendResponse({ success: false, error: error.message });
            } finally {
                // Always reset to autonomous context after execution
                resetToAutonomous();
            }
        })();
        return true;
    }

    if (message.action === 'clearFields') {
        setExecutionContext({ userTriggered: true });

        (async () => {
            try {
                const result = await clearFields(message.fields);
                sendResponse(result);
            } catch (error) {
                sendResponse({ success: false, error: error.message });
            } finally {
                resetToAutonomous();
            }
        })();
        return true;
    }

    return false;
});

console.log('[FormSage] Content script loaded');
