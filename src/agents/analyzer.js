/**
 * DOM Analyzer Agent - Tier 0 (Autonomous, Read-Only)
 * Scans DOM to identify form fields and extract metadata
 * 
 * Supports: text, email, tel, date, select, radio, checkbox, textarea, number, url
 */

import { executeWithGuard } from './capabilities.js';

/**
 * Field type classifications
 */
export const FieldTypes = {
    TEXT: 'text',
    EMAIL: 'email',
    PHONE: 'phone',
    NAME: 'name',
    ADDRESS: 'address',
    DATE: 'date',
    NUMBER: 'number',
    URL: 'url',
    SELECT: 'select',
    TEXTAREA: 'textarea',
    CHECKBOX: 'checkbox',
    RADIO: 'radio',
    PASSWORD: 'password',
    FILE: 'file',
    UNKNOWN: 'unknown'
};

/**
 * Sensitive field categories
 */
export const SensitiveCategories = {
    SSN: 'ssn',
    EEO: 'eeo',
    FINANCIAL: 'financial',
    HEALTH: 'health',
    PASSWORD: 'password'
};

/**
 * Patterns for field type detection
 */
const FieldPatterns = {
    email: /email|e-mail/i,
    phone: /phone|tel|mobile|cell/i,
    firstName: /first.?name|fname|given.?name/i,
    lastName: /last.?name|lname|surname|family.?name/i,
    fullName: /full.?name|^name$/i,
    address: /address|street|address\s*line\s*1|address\s*line\s*2/i,
    city: /city|town/i,
    state: /state|province|region/i,
    zip: /zip|postal\s*code|postcode/i,
    county: /county/i,
    country: /country|nation/i,
    company: /company|employer|organization/i,
    title: /title|position|role|job/i,
    linkedin: /linkedin/i,
    github: /github/i,
    website: /website|portfolio|url/i,
    date: /date|dob|birthday|start.?date/i,
    ssn: /ssn|social.?security/i,
    gender: /gender|sex/i,
    ethnicity: /ethnic|race|origin/i,
    veteran: /veteran|military/i,
    disability: /disab/i,
    workAuth: /authorized?\s*(to)?\s*work|work\s*auth|legally\s*work|employment\s*eligib/i,
    sponsorship: /sponsor|visa|h.?1b|work\s*permit/i,
    startDate: /start\s*date|earliest.*date|available.*date|when.*start/i
};

// Placeholder/aria-label values that are NOT real questions (e.g. accessibility status).
// If we use these as the label, AI gets "QUESTION: not disabled" and echoes it back.
const NON_QUESTION_LABELS = new Set([
    'not disabled', 'disabled', 'enabled', 'optional', 'required',
    'leave blank', 'n/a', 'none', 'select', 'choose', 'type here',
    'enter', 'click', 'search', 'loading', 'invalid', 'error'
]);

function isRealQuestionLabel(text) {
    if (!text || typeof text !== 'string') return false;
    const t = text.trim().toLowerCase();
    if (t.length < 3) return false;
    if (NON_QUESTION_LABELS.has(t)) return false;
    if (/^(optional|required|not disabled|enabled|disabled)\s*[*]?$/i.test(t)) return false;
    return true;
}

/**
 * Extract label text for a form field
 * Uses multiple strategies in order of reliability
 * @param {HTMLElement} field - Form field element
 * @returns {string} Label text
 */
function extractLabel(field) {
    // Strategy 1: Associated label via 'for' attribute
    if (field.id) {
        try {
            const label = document.querySelector(`label[for="${CSS.escape(field.id)}"]`);
            if (label) {
                const text = label.textContent.trim();
                if (isRealQuestionLabel(text)) return text;
            }
        } catch (e) {
            // CSS.escape fallback for unusual IDs
        }
    }

    // Strategy 2: Parent label
    const parentLabel = field.closest('label');
    if (parentLabel) {
        const clone = parentLabel.cloneNode(true);
        const inputs = clone.querySelectorAll('input, select, textarea');
        inputs.forEach(el => el.remove());
        const text = clone.textContent.trim();
        if (isRealQuestionLabel(text)) return text;
    }

    // Strategy 3: aria-label (skip if it's status text like "not disabled")
    const ariaLabel = field.getAttribute('aria-label');
    if (ariaLabel && isRealQuestionLabel(ariaLabel)) {
        return ariaLabel;
    }

    // Strategy 4: aria-labelledby
    const labelledBy = field.getAttribute('aria-labelledby');
    if (labelledBy) {
        try {
            const labelEl = document.getElementById(labelledBy);
            if (labelEl) {
                const text = labelEl.textContent.trim();
                if (isRealQuestionLabel(text)) return text;
            }
        } catch (e) {
            // Ignore
        }
    }

    // Strategy 5: Preceding siblings -- walk backwards looking for question text
    let prevEl = field.previousElementSibling;
    let attempts = 0;
    while (prevEl && attempts < 5) {
        if (['LABEL', 'SPAN', 'P', 'DIV', 'H2', 'H3', 'H4', 'H5', 'LEGEND'].includes(prevEl.tagName)) {
            const text = prevEl.textContent.trim().replace(/\s*\*\s*$/, '').trim();
            if (text.length > 3 && text.length < 500 && isRealQuestionLabel(text)) return text;
        }
        prevEl = prevEl.previousElementSibling;
        attempts++;
    }

    // Strategy 6: Walk up parents and check THEIR preceding siblings
    // Handles: <div><p>Question?</p><div><textarea></textarea></div></div>
    let parent = field.parentElement;
    for (let depth = 0; depth < 4 && parent; depth++) {
        let prevSib = parent.previousElementSibling;
        let sibAttempts = 0;
        while (prevSib && sibAttempts < 3) {
            const text = prevSib.textContent.trim().replace(/\s*\*\s*$/, '').trim();
            if (text.length > 5 && text.length < 500 && !prevSib.querySelector('input, select, textarea') && isRealQuestionLabel(text)) {
                return text;
            }
            prevSib = prevSib.previousElementSibling;
            sibAttempts++;
        }

        // Also check for a label/heading inside the same parent wrapper
        const wrapper = parent;
        const labelInWrapper = wrapper.querySelector('label, legend, h3, h4, h5, [class*="label"], [class*="question"]');
        if (labelInWrapper && !labelInWrapper.contains(field)) {
            const text = labelInWrapper.textContent.trim().replace(/\s*\*\s*$/, '').trim();
            if (text.length > 3 && text.length < 500 && isRealQuestionLabel(text)) return text;
        }

        parent = parent.parentElement;
    }

    // Strategy 7: Placeholder (skip status text like "not disabled")
    if (field.placeholder && isRealQuestionLabel(field.placeholder)) {
        return field.placeholder;
    }

    // Strategy 8: Name attribute (fallback) -- skip if it looks like a UUID/hash
    if (field.name && !/^[0-9a-f\-]{8,}$/i.test(field.name)) {
        return field.name.replace(/[_\-\[\]]/g, ' ').replace(/([A-Z])/g, ' $1').trim();
    }

    return '';
}

/**
 * Extract options for an input-based combobox (datalist or aria-controls listbox)
 * @param {HTMLInputElement} field - Input element with list= or aria-haspopup="listbox"
 * @returns {Array<{value: string, text: string}>}
 */
function extractInputComboboxOptions(field) {
    const options = [];
    const listId = field.getAttribute('list');
    if (listId) {
        try {
            const datalist = document.getElementById(listId);
            if (datalist && datalist.tagName === 'DATALIST') {
                datalist.querySelectorAll('option').forEach(opt => {
                    const v = (opt.value || opt.textContent || '').trim();
                    if (v) options.push({ value: v, text: v });
                });
            }
        } catch (e) { /* ignore */ }
    }
    const controlsId = field.getAttribute('aria-controls') || field.getAttribute('aria-owns');
    if (options.length === 0 && controlsId) {
        try {
            const listbox = document.getElementById(controlsId);
            if (listbox) {
                listbox.querySelectorAll('[role="option"], li, [data-value]').forEach(el => {
                    const text = (el.textContent || el.getAttribute('data-value') || '').trim();
                    if (text && text.length < 100) options.push({ value: text, text });
                });
            }
        } catch (e) { /* ignore */ }
    }
    return options;
}

/**
 * Extract options from a SELECT element
 * @param {HTMLSelectElement} field - Select element
 * @returns {Array<{value: string, text: string}>}
 */
function extractSelectOptions(field) {
    if (field.tagName !== 'SELECT') return [];

    return Array.from(field.options)
        .filter(opt => opt.value !== '' && opt.value !== 'null') // Skip placeholder options
        .map(opt => ({
            value: opt.value,
            text: opt.text.trim()
        }));
}

/**
 * Extract radio group options
 * @param {HTMLInputElement} field - Radio input element
 * @returns {Array<{value: string, text: string}>}
 */
function extractRadioOptions(field) {
    if (field.type !== 'radio' || !field.name) return [];

    const radios = document.querySelectorAll(`input[type="radio"][name="${CSS.escape(field.name)}"]`);
    return Array.from(radios).map(radio => {
        // Try to get label for this specific radio
        let text = '';
        if (radio.id) {
            try {
                const label = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
                if (label) text = label.textContent.trim();
            } catch (e) { /* ignore */ }
        }
        if (!text) {
            const parentLabel = radio.closest('label');
            if (parentLabel) {
                const clone = parentLabel.cloneNode(true);
                clone.querySelectorAll('input').forEach(el => el.remove());
                text = clone.textContent.trim();
            }
        }
        return {
            value: radio.value,
            text: text || radio.value
        };
    });
}

/**
 * Determine field type based on attributes and label
 * 
 * IMPORTANT: Semantic pattern matching (gender, country, state, etc.) runs BEFORE
 * generic tag-based types (select, radio, checkbox). This ensures a <select> labeled
 * "Gender" is typed as 'gender' (with profile mapping) rather than generic 'select'.
 * The htmlType property (set during analysis) tracks HOW to fill the field.
 * 
 * @param {HTMLElement} field - Form field element
 * @param {string} label - Extracted label
 * @returns {string} Field type (semantic meaning)
 */
function determineFieldType(field, label) {
    const inputType = field.type?.toLowerCase() || '';
    const combinedText = `${label} ${field.name || ''} ${field.id || ''} ${field.className || ''}`.toLowerCase();

    // Step 1: Unambiguous HTML5 input types (these ARE the semantic type)
    if (inputType === 'email') return FieldTypes.EMAIL;
    if (inputType === 'tel') return FieldTypes.PHONE;
    if (inputType === 'date' || inputType === 'datetime-local' || inputType === 'month') return FieldTypes.DATE;
    if (inputType === 'number') return FieldTypes.NUMBER;
    if (inputType === 'url') return FieldTypes.URL;
    if (inputType === 'password') return FieldTypes.PASSWORD;
    if (inputType === 'file') return FieldTypes.FILE;

    // Step 2: Semantic pattern matching on label/name/id/class
    // This runs BEFORE tag-based checks so a <select> labeled "Gender" gets
    // typed as 'gender' instead of generic 'select'
    if (FieldPatterns.email.test(combinedText)) return FieldTypes.EMAIL;
    if (FieldPatterns.phone.test(combinedText)) return FieldTypes.PHONE;
    if (FieldPatterns.ssn.test(combinedText)) return 'ssn';
    if (FieldPatterns.gender.test(combinedText)) return 'gender';
    if (FieldPatterns.ethnicity.test(combinedText)) return 'ethnicity';
    if (FieldPatterns.veteran.test(combinedText)) return 'veteran';
    if (FieldPatterns.disability.test(combinedText)) return 'disability';
    if (FieldPatterns.firstName.test(combinedText)) return 'firstName';
    if (FieldPatterns.lastName.test(combinedText)) return 'lastName';
    if (FieldPatterns.fullName.test(combinedText)) return 'fullName';
    if (FieldPatterns.address.test(combinedText)) return 'address';
    if (FieldPatterns.city.test(combinedText)) return 'city';
    if (FieldPatterns.state.test(combinedText)) return 'state';
    if (FieldPatterns.zip.test(combinedText)) return 'zip';
    if (FieldPatterns.country.test(combinedText)) return 'country';
    if (FieldPatterns.county.test(combinedText)) return 'county';
    if (FieldPatterns.company.test(combinedText)) return 'company';
    if (FieldPatterns.title.test(combinedText)) return 'jobTitle';
    if (FieldPatterns.linkedin.test(combinedText)) return 'linkedin';
    if (FieldPatterns.github.test(combinedText)) return 'github';
    if (FieldPatterns.website.test(combinedText)) return 'website';
    if (FieldPatterns.workAuth.test(combinedText)) return 'workAuth';
    if (FieldPatterns.sponsorship.test(combinedText)) return 'sponsorship';
    if (FieldPatterns.startDate.test(combinedText)) return 'startDate';
    if (FieldPatterns.date.test(combinedText)) return FieldTypes.DATE;

    // Step 3: Fall back to generic tag-based types (no semantic match found)
    if (inputType === 'checkbox') return FieldTypes.CHECKBOX;
    if (inputType === 'radio') return FieldTypes.RADIO;
    if (field.tagName === 'SELECT') return FieldTypes.SELECT;
    if (field.tagName === 'TEXTAREA') return FieldTypes.TEXTAREA;

    return FieldTypes.TEXT;
}

/**
 * Check if field is sensitive
 * @param {string} label - Field label
 * @param {string} fieldType - Determined field type
 * @returns {{sensitive: boolean, category?: string}}
 */
function checkSensitive(label, fieldType) {
    const text = label.toLowerCase();

    if (FieldPatterns.ssn.test(text)) {
        return { sensitive: true, category: SensitiveCategories.SSN };
    }
    if (FieldPatterns.gender.test(text) || FieldPatterns.ethnicity.test(text) ||
        FieldPatterns.veteran.test(text) || FieldPatterns.disability.test(text)) {
        return { sensitive: true, category: SensitiveCategories.EEO };
    }
    if (fieldType === FieldTypes.PASSWORD) {
        return { sensitive: true, category: SensitiveCategories.PASSWORD };
    }

    return { sensitive: false };
}

/**
 * Check if a label is a short choice option (Yes, No, Not applicable, etc.)
 * These are typically part of a checkbox/radio group, not standalone fields
 * @param {string} label
 * @returns {boolean}
 */
function isShortChoiceLabel(label) {
    if (!label) return false;
    const normalized = label.toLowerCase().trim();
    return /^(yes|no|n\/a|not\s*applicable|true|false|maybe|other|none|prefer\s*not|decline)$/i.test(normalized);
}

/**
 * Extract the question text for a checkbox/radio group
 * Looks for preceding text elements that contain the actual question
 * @param {HTMLElement} field - One of the checkbox/radio elements in the group
 * @returns {string} The question label
 */
function extractQuestionLabel(field) {
    // Allow longer question text (e.g. "Are you able and willing to work full time (30-32 hours/week)...")
    const MAX_LEN = 800;
    const MIN_LEN = 10;

    // Strategy 1: Find a common parent that wraps the question and options
    const wrapper = field.closest('.question, .field, .form-group, .field-wrapper, fieldset, [class*="question"], [class*="field"], [data-automation-id]');
    if (wrapper) {
        // Look for question text in the wrapper (p, label, legend, span, div with question text)
        const candidates = wrapper.querySelectorAll('legend, p, label, span, div, h3, h4, h5');
        let best = '';
        for (const el of candidates) {
            if (el.contains(field)) continue;
            const text = el.textContent.trim().replace(/\s*\*\s*$/, '').trim();
            if (text.length < MIN_LEN || text.length > MAX_LEN || isShortChoiceLabel(text)) continue;
            // Prefer text that looks like a question (has ?) and is reasonably long
            if (text.includes('?') && text.length > best.length) best = text;
        }
        if (best) return best;
        for (const el of candidates) {
            if (el.contains(field)) continue;
            const text = el.textContent.trim().replace(/\s*\*\s*$/, '').trim();
            if (text.length >= MIN_LEN && text.length <= MAX_LEN && !isShortChoiceLabel(text) && text.length > best.length) {
                best = text;
            }
        }
        if (best) return best;
    }

    // Strategy 2: Walk backwards through siblings from the first checkbox
    let current = field.closest('label') || field;
    let prev = current.previousElementSibling;
    let attempts = 0;
    while (prev && attempts < 5) {
        const text = prev.textContent.trim().replace(/\s*\*\s*$/, '').trim();
        if (text.length >= MIN_LEN && text.length <= MAX_LEN && !isShortChoiceLabel(text)) return text;
        prev = prev.previousElementSibling;
        attempts++;
    }

    // Strategy 3: Check parent's preceding sibling
    let parent = field.parentElement;
    for (let i = 0; i < 3 && parent; i++) {
        const prevSib = parent.previousElementSibling;
        if (prevSib) {
            const text = prevSib.textContent.trim().replace(/\s*\*\s*$/, '').trim();
            if (text.length >= MIN_LEN && text.length <= MAX_LEN && !isShortChoiceLabel(text)) return text;
        }
        parent = parent.parentElement;
    }

    return '';
}

/**
 * Extract options from a group of checkboxes
 * @param {NodeList|Array} checkboxes - The checkbox elements
 * @returns {Array<{value: string, text: string}>}
 */
function extractCheckboxGroupOptions(checkboxes) {
    return Array.from(checkboxes).map(cb => {
        let text = '';
        // Try label
        if (cb.id) {
            try {
                const label = document.querySelector(`label[for="${CSS.escape(cb.id)}"]`);
                if (label) text = label.textContent.trim();
            } catch (e) { /* ignore */ }
        }
        if (!text) {
            const parentLabel = cb.closest('label');
            if (parentLabel) {
                const clone = parentLabel.cloneNode(true);
                clone.querySelectorAll('input').forEach(el => el.remove());
                text = clone.textContent.trim();
            }
        }
        return {
            value: cb.value || text || 'true',
            text: text || cb.value || 'Yes'
        };
    });
}

/**
 * Find nearby checkboxes that form an unnamed group (one Yes/No pair per question)
 * Returns the smallest container that has exactly 2 or 3 short-label checkboxes containing this field
 * @param {HTMLInputElement} field - Starting checkbox
 * @returns {Array<HTMLInputElement>} All checkboxes in the group
 */
function findNearbyCheckboxGroup(field) {
    let el = field.parentElement;
    while (el && el !== document.body) {
        const checkboxes = el.querySelectorAll('input[type="checkbox"]');
        if (checkboxes.length >= 2 && checkboxes.length <= 3) {
            const allShort = Array.from(checkboxes).every(cb => {
                const lbl = extractLabel(cb);
                return isShortChoiceLabel(lbl);
            });
            if (allShort) return Array.from(checkboxes);
        }
        el = el.parentElement;
    }
    return [field];
}

/**
 * Check if an element is truly visible to the user
 * Handles: display:none, visibility:hidden, opacity:0, hidden tabs, off-screen,
 * aria-hidden, [hidden] attribute, and parent visibility
 * @param {HTMLElement} el - Element to check
 * @returns {boolean}
 */
function isElementVisible(el) {
    // Quick check: zero dimensions
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;

    // Use modern checkVisibility API if available (Chrome 105+)
    if (typeof el.checkVisibility === 'function') {
        try {
            return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        } catch (e) {
            // Fallback to manual checks
        }
    }

    // Manual checks
    const style = window.getComputedStyle(el);
    if (style.display === 'none') return false;
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    if (parseFloat(style.opacity) === 0) return false;

    // Check for [hidden] or aria-hidden attributes
    if (el.hasAttribute('hidden')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;

    // Check ancestors: walk up the DOM to catch hidden tabs/sections
    let parent = el.parentElement;
    while (parent && parent !== document.body) {
        const pStyle = window.getComputedStyle(parent);
        if (pStyle.display === 'none') return false;
        if (pStyle.visibility === 'hidden') return false;
        if (parseFloat(pStyle.opacity) === 0) return false;
        if (parent.hasAttribute('hidden')) return false;
        if (parent.getAttribute('aria-hidden') === 'true') return false;
        parent = parent.parentElement;
    }

    // Check if element is off-screen (some ATS hide tabs by moving them off-screen)
    if (rect.right < 0 || rect.bottom < 0) return false;
    if (rect.left > window.innerWidth + 100 || rect.top > window.innerHeight + 2000) return false;

    return true;
}

/**
 * Compute confidence score for field classification
 * @param {Object} fieldInfo - Field information
 * @returns {number} Confidence score 0-1
 */
function computeConfidence(fieldInfo) {
    let score = 0.5;

    // Boost for explicit HTML5 type
    if (['email', 'tel', 'date', 'url', 'number'].includes(fieldInfo.inputType)) {
        score += 0.3;
    }

    // Boost for clear label match
    if (fieldInfo.label && fieldInfo.label.length > 2) {
        score += 0.2;
    }

    // Boost for aria attributes
    if (fieldInfo.hasAriaLabel) {
        score += 0.1;
    }

    // Boost for select/radio (limited options = higher confidence)
    if (fieldInfo.options && fieldInfo.options.length > 0 && fieldInfo.options.length <= 20) {
        score += 0.1;
    }

    // Penalty for ambiguous type
    if (fieldInfo.fieldType === FieldTypes.UNKNOWN) {
        score -= 0.3;
    }

    return Math.max(0, Math.min(1, score));
}

/**
 * Analyze all form fields on the current page
 * Handles: text inputs, selects, textareas, radio groups, checkboxes
 * @returns {Promise<Array>} Array of field analysis results
 */
export async function analyzePageFields() {
    return executeWithGuard('scan_dom', async () => {
        const fields = document.querySelectorAll('input, select, textarea');
        const results = [];
        const processedRadioGroups = new Set();
        const processedCheckboxGroups = new Set();
        const processedCheckboxIds = new Set();

        for (const field of fields) {
            // Skip hidden, submit, file, and password fields
            if (field.type === 'hidden' || field.type === 'submit' || field.type === 'button' ||
                field.type === 'password' || field.type === 'file' || field.type === 'reset' ||
                field.type === 'image') {
                continue;
            }

            // Skip fields that are not truly visible (handles hidden tabs, off-screen, etc.)
            if (!isElementVisible(field)) continue;

            // Radio buttons: group by name, only process first in group
            if (field.type === 'radio') {
                if (!field.name || processedRadioGroups.has(field.name)) continue;
                processedRadioGroups.add(field.name);

                const label = extractLabel(field);
                const fieldType = determineFieldType(field, label);
                const sensitivity = checkSensitive(label, fieldType);
                const options = extractRadioOptions(field);

                // Find currently selected radio
                const selected = document.querySelector(
                    `input[type="radio"][name="${CSS.escape(field.name)}"]:checked`
                );

                const fieldInfo = {
                    element: field,
                    id: field.id || null,
                    name: field.name,
                    inputType: 'radio',
                    tagName: 'input',
                    label: label,
                    fieldType: fieldType,
                    htmlType: 'radio',
                    options: options,
                    placeholder: null,
                    required: field.required,
                    hasAriaLabel: !!field.getAttribute('aria-label'),
                    sensitive: sensitivity.sensitive,
                    sensitiveCategory: sensitivity.category || null,
                    currentValue: selected?.value || '',
                    confidence: 0
                };

                fieldInfo.confidence = computeConfidence(fieldInfo);
                results.push(fieldInfo);
                continue;
            }

            // Checkbox: detect groups (Yes/No/Not applicable) vs standalone
            if (field.type === 'checkbox') {
                // Group checkboxes by name (like radio buttons)
                if (field.name && processedCheckboxGroups.has(field.name)) continue;

                const directLabel = extractLabel(field);

                // Check if this checkbox is part of a group (shared name)
                if (field.name) {
                    const siblings = document.querySelectorAll(
                        `input[type="checkbox"][name="${CSS.escape(field.name)}"]`
                    );

                    // If multiple checkboxes share the same name, treat as a choice group
                    if (siblings.length > 1) {
                        processedCheckboxGroups.add(field.name);
                        const options = extractCheckboxGroupOptions(siblings);
                        const questionLabel = extractQuestionLabel(field) || directLabel;
                        if (!questionLabel) continue;

                        const fieldType = determineFieldType(field, questionLabel);
                        const sensitivity = checkSensitive(questionLabel, fieldType);
                        const checked = Array.from(siblings).find(cb => cb.checked);

                        const fieldInfo = {
                            element: field,
                            id: field.id || null,
                            name: field.name,
                            inputType: 'checkbox-group',
                            tagName: 'input',
                            label: questionLabel,
                            fieldType: fieldType,
                            htmlType: 'checkbox-group',
                            options: options,
                            placeholder: null,
                            required: field.required,
                            hasAriaLabel: !!field.getAttribute('aria-label'),
                            sensitive: sensitivity.sensitive,
                            sensitiveCategory: sensitivity.category || null,
                            currentValue: checked?.value || '',
                            confidence: 0
                        };

                        fieldInfo.confidence = computeConfidence(fieldInfo);
                        results.push(fieldInfo);
                        continue;
                    }
                }

                // Check if this looks like part of an unnamed group (Yes/No near each other)
                if (isShortChoiceLabel(directLabel)) {
                    // Try to find sibling checkboxes nearby that form a group
                    const group = findNearbyCheckboxGroup(field);
                    if (group.length > 1) {
                        // Mark all siblings as processed
                        group.forEach(cb => {
                            if (cb.name) processedCheckboxGroups.add(cb.name);
                            processedCheckboxIds.add(cb.id || cb);
                        });

                        const options = extractCheckboxGroupOptions(group);
                        const questionLabel = extractQuestionLabel(field);
                        if (!questionLabel) continue;

                        const fieldType = determineFieldType(field, questionLabel);
                        const sensitivity = checkSensitive(questionLabel, fieldType);
                        const checked = group.find(cb => cb.checked);

                        const fieldInfo = {
                            element: field,
                            id: field.id || null,
                            name: field.name || null,
                            inputType: 'checkbox-group',
                            tagName: 'input',
                            label: questionLabel,
                            fieldType: fieldType,
                            htmlType: 'checkbox-group',
                            options: options,
                            placeholder: null,
                            required: field.required,
                            hasAriaLabel: !!field.getAttribute('aria-label'),
                            sensitive: sensitivity.sensitive,
                            sensitiveCategory: sensitivity.category || null,
                            currentValue: checked?.value || '',
                            confidence: 0
                        };

                        fieldInfo.confidence = computeConfidence(fieldInfo);
                        results.push(fieldInfo);
                        continue;
                    }
                }

                // Standalone checkbox (e.g., "I agree to terms")
                if (!directLabel) continue;
                // Skip pure "Yes"/"No" standalone checkboxes - they're meaningless without context
                if (isShortChoiceLabel(directLabel)) {
                    // Already checked if it was part of a detected group above - skip orphans
                    if (processedCheckboxIds.has(field.id || field)) continue;
                }

                const fieldType = determineFieldType(field, directLabel);
                const sensitivity = checkSensitive(directLabel, fieldType);

                const fieldInfo = {
                    element: field,
                    id: field.id || null,
                    name: field.name || null,
                    inputType: 'checkbox',
                    tagName: 'input',
                    label: directLabel,
                    fieldType: fieldType,
                    htmlType: 'checkbox',
                    options: [
                        { value: 'true', text: 'Yes' },
                        { value: 'false', text: 'No' }
                    ],
                    placeholder: null,
                    required: field.required,
                    hasAriaLabel: !!field.getAttribute('aria-label'),
                    sensitive: sensitivity.sensitive,
                    sensitiveCategory: sensitivity.category || null,
                    currentValue: field.checked ? 'true' : 'false',
                    confidence: 0
                };

                fieldInfo.confidence = computeConfidence(fieldInfo);
                results.push(fieldInfo);
                continue;
            }

            // Select: extract all options
            if (field.tagName === 'SELECT') {
                const label = extractLabel(field);
                const fieldType = determineFieldType(field, label);
                const sensitivity = checkSensitive(label, fieldType);
                const options = extractSelectOptions(field);

                const fieldInfo = {
                    element: field,
                    id: field.id || null,
                    name: field.name || null,
                    inputType: 'select',
                    tagName: 'select',
                    label: label,
                    fieldType: fieldType,
                    htmlType: 'select',
                    options: options,
                    placeholder: null,
                    required: field.required,
                    hasAriaLabel: !!field.getAttribute('aria-label'),
                    sensitive: sensitivity.sensitive,
                    sensitiveCategory: sensitivity.category || null,
                    currentValue: field.value || '',
                    confidence: 0
                };

                fieldInfo.confidence = computeConfidence(fieldInfo);
                results.push(fieldInfo);
                continue;
            }

            // Input-based combobox (e.g. "How did you hear about us?" with dropdown options)
            const isInputCombobox = field.tagName === 'INPUT' && (
                field.getAttribute('list') ||
                field.getAttribute('aria-haspopup') === 'listbox' ||
                (field.getAttribute('aria-autocomplete') || '').toLowerCase() === 'list'
            );
            if (isInputCombobox) {
                const label = extractLabel(field);
                const fieldType = determineFieldType(field, label);
                const sensitivity = checkSensitive(label, fieldType);
                const options = extractInputComboboxOptions(field);

                const fieldInfo = {
                    element: field,
                    id: field.id || null,
                    name: field.name || null,
                    inputType: 'combobox',
                    tagName: 'input',
                    label: label,
                    fieldType: fieldType,
                    htmlType: 'combobox',
                    options: options,
                    placeholder: field.placeholder || null,
                    required: field.required,
                    hasAriaLabel: !!field.getAttribute('aria-label'),
                    sensitive: sensitivity.sensitive,
                    sensitiveCategory: sensitivity.category || null,
                    currentValue: field.value || '',
                    confidence: 0
                };
                fieldInfo.confidence = computeConfidence(fieldInfo);
                results.push(fieldInfo);
                continue;
            }

            // Standard inputs and textareas
            const label = extractLabel(field);
            const fieldType = determineFieldType(field, label);
            const sensitivity = checkSensitive(label, fieldType);

            const fieldInfo = {
                element: field,
                id: field.id || null,
                name: field.name || null,
                inputType: field.type || 'text',
                tagName: field.tagName.toLowerCase(),
                label: label,
                fieldType: fieldType,
                htmlType: field.type || 'text',
                options: null,
                placeholder: field.placeholder || null,
                required: field.required,
                hasAriaLabel: !!field.getAttribute('aria-label'),
                sensitive: sensitivity.sensitive,
                sensitiveCategory: sensitivity.category || null,
                currentValue: field.value || '',
                confidence: 0
            };

            fieldInfo.confidence = computeConfidence(fieldInfo);
            results.push(fieldInfo);
        }

        // --- Phase 2: Scan for custom dropdown widgets (non-native <select>) ---
        // Many ATS platforms (Workday, Greenhouse, Lever, iCIMS) use custom dropdowns
        // built with divs/buttons and ARIA attributes instead of native <select>
        const customDropdowns = scanCustomDropdowns(results);
        results.push(...customDropdowns);

        console.log(`[FormSage] Analyzed ${results.length} form fields (${customDropdowns.length} custom dropdowns)`);
        return results;
    });
}

/**
 * Scan for custom dropdown widgets (non-native <select> elements)
 * Only targets elements that are clearly form selection widgets:
 *   - role="combobox" (standard ARIA pattern for custom selects)
 *   - aria-haspopup="listbox" (specifically listbox, NOT "true"/"menu"/"dialog")
 *   - data-automation-id containing "select"/"dropdown" (Workday pattern)
 * 
 * EXCLUDES: accordions, navigation, toggles, menus, and other non-form widgets
 * 
 * @param {Array} existingResults - Already-detected native fields (to avoid duplicates)
 * @returns {Array} Additional custom dropdown field infos
 */
function scanCustomDropdowns(existingResults) {
    const customFields = [];
    const existingIds = new Set(existingResults.map(f => f.id).filter(Boolean));
    const existingNames = new Set(existingResults.map(f => f.name).filter(Boolean));
    const existingLabels = new Set(existingResults.map(f => (f.label || '').toLowerCase()).filter(Boolean));

    // NARROW selectors - only clearly form-related custom dropdowns
    const customSelectors = [
        '[role="combobox"]:not(input):not(select):not(textarea)',
        '[aria-haspopup="listbox"]:not(input):not(select)',
        '[data-automation-id*="select"]:not(input):not(select)',
        '[data-automation-id*="dropdown"]:not(input):not(select)'
    ];

    const candidates = document.querySelectorAll(customSelectors.join(', '));

    for (const el of candidates) {
        // Skip if not truly visible
        if (!isElementVisible(el)) continue;

        // Skip if we already have a native field with this ID
        if (el.id && existingIds.has(el.id)) continue;
        const name = el.getAttribute('name') || el.getAttribute('data-automation-id') || null;
        if (name && existingNames.has(name)) continue;

        // --- Aggressive false-positive filtering ---

        // Skip elements that are option items, not triggers
        if (el.getAttribute('role') === 'option' || el.getAttribute('role') === 'listbox') continue;

        // Skip accordion/disclosure widgets
        if (el.getAttribute('role') === 'tab' || el.getAttribute('role') === 'tabpanel') continue;
        if (el.closest('[role="tablist"], [role="navigation"], nav, header, footer')) continue;

        // Skip if the element text is too long (real dropdowns show short placeholder text)
        const ownText = el.textContent?.trim() || '';
        if (ownText.length > 80) continue;

        // Skip elements that look like accordion triggers (common pattern: "Why am I being asked...")
        if (ownText.toLowerCase().includes('why am i') || ownText.toLowerCase().includes('learn more') ||
            ownText.toLowerCase().includes('show more') || ownText.toLowerCase().includes('click here')) continue;

        // Must be inside or near a form context (form, fieldset, or common form wrapper)
        const formContext = el.closest('form, fieldset, [role="form"], .form-group, .field-wrapper, [class*="form"], [data-automation-id]');
        if (!formContext) continue;

        // Extract label
        const label = extractCustomDropdownLabel(el);
        if (!label) continue;
        if (label.length > 80) continue; // Labels longer than this aren't form fields

        // Skip if we already have a field with the same label (avoid duplicating native selects)
        if (existingLabels.has(label.toLowerCase())) continue;

        // Extract options if the listbox is already in the DOM
        const options = extractCustomDropdownOptions(el);

        const fieldType = determineFieldType(el, label);
        const sensitivity = checkSensitive(label, fieldType);

        const fieldInfo = {
            element: el,
            id: el.id || null,
            name: name,
            inputType: 'combobox',
            tagName: el.tagName.toLowerCase(),
            label: label,
            fieldType: fieldType,
            htmlType: 'combobox',
            options: options,
            placeholder: el.getAttribute('placeholder') || null,
            required: el.getAttribute('aria-required') === 'true',
            hasAriaLabel: !!el.getAttribute('aria-label'),
            sensitive: sensitivity.sensitive,
            sensitiveCategory: sensitivity.category || null,
            currentValue: el.getAttribute('value') || (ownText.length < 40 ? ownText : ''),
            confidence: 0,
            isCustomWidget: true
        };

        fieldInfo.confidence = computeConfidence(fieldInfo);
        customFields.push(fieldInfo);
    }

    return customFields;
}

/**
 * Extract label for a custom dropdown widget
 * @param {HTMLElement} el - Custom dropdown element
 * @returns {string} Label text
 */
function extractCustomDropdownLabel(el) {
    // Try aria-label
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) return ariaLabel;

    // Try aria-labelledby
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
        const labelEl = document.getElementById(labelledBy);
        if (labelEl) return labelEl.textContent.trim();
    }

    // Try associated <label>
    if (el.id) {
        try {
            const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            if (label) return label.textContent.trim();
        } catch (e) { /* ignore */ }
    }

    // Try preceding sibling label/heading
    const prev = el.previousElementSibling;
    if (prev && ['LABEL', 'SPAN', 'P', 'DIV', 'H3', 'H4', 'H5'].includes(prev.tagName)) {
        const text = prev.textContent.trim();
        if (text && text.length < 100) return text;
    }

    // Try parent wrapper's label
    const wrapper = el.closest('[data-automation-id], .form-group, .field-wrapper, .form-field');
    if (wrapper) {
        const labelEl = wrapper.querySelector('label, .label, [class*="label"]');
        if (labelEl && !labelEl.contains(el)) return labelEl.textContent.trim();
    }

    // Try the placeholder text inside the element
    const placeholder = el.querySelector('[class*="placeholder"], [data-placeholder]');
    if (placeholder) return placeholder.textContent.trim();

    // Fallback: the element's own trimmed text if short enough to be a label
    const own = el.textContent?.trim();
    if (own && own.length < 60 && own.length > 1) return own;

    return '';
}

/**
 * Extract options from a custom dropdown's associated listbox
 * @param {HTMLElement} trigger - Dropdown trigger element
 * @returns {Array<{value: string, text: string}>}
 */
function extractCustomDropdownOptions(trigger) {
    const options = [];

    // Method 1: aria-owns or aria-controls points to a listbox
    const ownsId = trigger.getAttribute('aria-owns') || trigger.getAttribute('aria-controls');
    if (ownsId) {
        const listbox = document.getElementById(ownsId);
        if (listbox) {
            const items = listbox.querySelectorAll('[role="option"], li, [data-value]');
            for (const item of items) {
                const text = item.textContent?.trim();
                const value = item.getAttribute('data-value') || item.getAttribute('value') || text;
                if (text && text !== '') {
                    options.push({ value, text });
                }
            }
        }
    }

    // Method 2: Sibling or child listbox
    if (options.length === 0) {
        const container = trigger.closest('[data-automation-id], .form-group, .field-wrapper') || trigger.parentElement;
        if (container) {
            const listbox = container.querySelector('[role="listbox"]');
            if (listbox) {
                const items = listbox.querySelectorAll('[role="option"], li');
                for (const item of items) {
                    const text = item.textContent?.trim();
                    const value = item.getAttribute('data-value') || item.getAttribute('value') || text;
                    if (text && text !== '') {
                        options.push({ value, text });
                    }
                }
            }
        }
    }

    return options;
}

/**
 * Detect form sections on the page
 * @returns {Promise<Array>} Array of detected sections
 */
export async function detectFormSections() {
    return executeWithGuard('detect_sections', async () => {
        const sections = [];

        const fieldsets = document.querySelectorAll('fieldset');
        for (const fieldset of fieldsets) {
            const legend = fieldset.querySelector('legend');
            sections.push({
                type: 'fieldset',
                title: legend?.textContent?.trim() || 'Unnamed Section',
                element: fieldset
            });
        }

        const forms = document.querySelectorAll('form');
        for (const form of forms) {
            const headers = form.querySelectorAll('h2, h3, h4');
            for (const header of headers) {
                sections.push({
                    type: 'header',
                    title: header.textContent.trim(),
                    element: header
                });
            }
        }

        return sections;
    });
}
