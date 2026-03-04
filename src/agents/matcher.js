/**
 * Profile Matcher Agent - Tier 1 (Autonomous Suggestions)
 * Matches profile data to form fields and ranks suggestions
 */

import { executeWithGuard } from './capabilities.js';

/**
 * Field type to profile path mappings
 */
const FieldMappings = {
    'email': ['contact.email'],
    'phone': ['contact.phone'],
    'firstName': ['personal.first_name'],
    'lastName': ['personal.last_name'],
    'fullName': ['personal.first_name', 'personal.last_name'], // Combine
    'address': ['address.street'],
    'city': ['address.city'],
    'state': ['address.state'],
    'zip': ['address.zip'],
    'county': ['address.county'],
    'country': ['address.country'],
    'company': ['work_experience.0.company'],
    'jobTitle': ['work_experience.0.title'],
    'linkedin': ['contact.linkedin'],
    'github': ['contact.github'],
    'website': ['contact.portfolio'],
    'gender': ['eeo.gender'],
    'ethnicity': ['eeo.ethnicity'],
    'veteran': ['eeo.veteran_status'],
    'disability': ['eeo.disability_status'],
    'workAuth': ['work_authorization.authorized'],
    'sponsorship': ['work_authorization.sponsorship_needed'],
    'startDate': ['work_authorization.earliest_start_date']
};

/**
 * Get value from nested object using dot notation path
 * @param {Object} obj - Object to traverse
 * @param {string} path - Dot notation path (e.g., 'contact.email')
 * @returns {any} Value at path or undefined
 */
function getNestedValue(obj, path) {
    if (!obj || !path) return undefined;

    const parts = path.split('.');
    let current = obj;

    for (const part of parts) {
        if (current === null || current === undefined) return undefined;

        // Handle array index notation
        if (/^\d+$/.test(part)) {
            current = current[parseInt(part, 10)];
        } else {
            current = current[part];
        }
    }

    return current;
}

/**
 * Match a single field to profile data
 * @param {Object} fieldInfo - Field analysis result
 * @param {Object} profile - Parsed profile data
 * @returns {{value: string, confidence: number, source: string, ambiguous: boolean}}
 */
function matchField(fieldInfo, profile) {
    const mappings = FieldMappings[fieldInfo.fieldType];

    if (!mappings) {
        return {
            value: null,
            confidence: 0,
            source: null,
            ambiguous: false,
            needsAI: true
        };
    }

    // Handle combined fields (like full name)
    if (mappings.length > 1 && fieldInfo.fieldType === 'fullName') {
        const values = mappings.map(path => getNestedValue(profile, path)).filter(Boolean);
        if (values.length > 0) {
            return {
                value: values.join(' '),
                confidence: 0.8,
                source: mappings.join(' + '),
                ambiguous: false,
                needsAI: false
            };
        }
    }

    // Single mapping
    for (const path of mappings) {
        const value = getNestedValue(profile, path);
        if (value && value !== '') {
            return {
                value: String(value),
                confidence: fieldInfo.confidence * 0.9,
                source: path,
                ambiguous: false,
                needsAI: false
            };
        }
    }

    return {
        value: null,
        confidence: 0,
        source: null,
        ambiguous: mappings.length > 1,
        needsAI: true
    };
}

/**
 * Match against options data (works with serialized options, no DOM needed)
 * Used for select dropdowns, radio groups, and similar choice fields
 * @param {Array<{value: string, text: string}>} options - Available options
 * @param {string} suggestedValue - Suggested value to match
 * @returns {{matchedValue: string, matchedIndex: number, exact: boolean}}
 */
function matchSelectOptionFromData(options, suggestedValue) {
    if (!suggestedValue || !options || options.length === 0) {
        return { matchedValue: null, matchedIndex: -1, exact: false };
    }

    const normalizedSuggestion = suggestedValue.toLowerCase().trim();

    // Try exact match first
    for (let i = 0; i < options.length; i++) {
        const optText = (options[i].text || '').toLowerCase().trim();
        const optValue = (options[i].value || '').toLowerCase().trim();

        if (optText === normalizedSuggestion || optValue === normalizedSuggestion) {
            return { matchedValue: options[i].value, matchedIndex: i, exact: true };
        }
    }

    // Try partial/contains match
    for (let i = 0; i < options.length; i++) {
        const optText = (options[i].text || '').toLowerCase().trim();

        if (optText.includes(normalizedSuggestion) || normalizedSuggestion.includes(optText)) {
            return { matchedValue: options[i].value, matchedIndex: i, exact: false };
        }
    }

    return { matchedValue: null, matchedIndex: -1, exact: false };
}

/**
 * Match all fields to profile data
 * @param {Array} fields - Array of field analysis results
 * @param {Object} profile - Parsed profile data
 * @returns {Promise<Array>} Array of matching results
 */
export async function matchFieldsToProfile(fields, profile) {
    return executeWithGuard('match_profile', async () => {
        if (!profile) {
            console.warn('[FormSage] No profile data available for matching');
            return fields.map(f => ({ ...f, match: null }));
        }

        const results = [];

        for (const field of fields) {
            const match = matchField(field, profile);

            // For any field with options (select, radio, custom dropdown), match against available options
            // This covers: htmlType='select' with fieldType='gender', htmlType='radio' with fieldType='veteran', etc.
            if (match.value && field.options && field.options.length > 0) {
                const optionMatch = matchSelectOptionFromData(field.options, match.value);
                if (optionMatch.matchedValue) {
                    match.value = optionMatch.matchedValue;
                    match.optionIndex = optionMatch.matchedIndex;
                    match.exactOptionMatch = optionMatch.exact;
                } else if (field.htmlType === 'select' || field.htmlType === 'radio' || field.htmlType === 'combobox') {
                    // If we have a value but no matching option, flag for AI to pick the right option
                    match.needsAI = true;
                    match.unmatchedValue = match.value;
                    match.value = null;
                    match.confidence = 0;
                }
            }

            // For checkbox fields, convert to boolean-like value
            if (field.htmlType === 'checkbox' && match.value) {
                const val = match.value.toLowerCase();
                match.value = (val === 'true' || val === 'yes' || val === '1') ? 'true' : 'false';
            }

            results.push({
                ...field,
                match: match
            });
        }

        console.log(`[FormSage] Matched ${results.filter(r => r.match?.value).length}/${results.length} fields`);
        return results;
    });
}

/**
 * Rank suggestions by confidence
 * @param {Array} matches - Array of field matches
 * @returns {Promise<Array>} Sorted array with rankings
 */
export async function rankSuggestions(matches) {
    return executeWithGuard('rank_suggestions', async () => {
        return [...matches].sort((a, b) => {
            // Sort by confidence descending
            const confA = a.match?.confidence || 0;
            const confB = b.match?.confidence || 0;
            return confB - confA;
        }).map((match, index) => ({
            ...match,
            rank: index + 1
        }));
    });
}

/**
 * Flag ambiguous matches that need user attention
 * @param {Array} matches - Array of field matches
 * @returns {Promise<Array>} Matches with ambiguity flags
 */
export async function flagAmbiguities(matches) {
    return executeWithGuard('flag_ambiguity', async () => {
        return matches.map(match => {
            const warnings = [];

            if (match.match?.ambiguous) {
                warnings.push('Multiple possible matches');
            }

            if (match.match?.confidence > 0 && match.match?.confidence < 0.6) {
                warnings.push('Low confidence match');
            }

            if (match.sensitive) {
                warnings.push(`Sensitive field: ${match.sensitiveCategory}`);
            }

            if (match.match?.needsAI) {
                warnings.push('Consider AI assistance');
            }

            return {
                ...match,
                warnings
            };
        });
    });
}

/**
 * Get summary statistics for matches
 * @param {Array} matches - Array of field matches
 * @returns {Object} Summary stats
 */
export function getMatchSummary(matches) {
    const total = matches.length;
    const matched = matches.filter(m => m.match?.value).length;
    const highConfidence = matches.filter(m => (m.match?.confidence || 0) >= 0.8).length;
    const sensitive = matches.filter(m => m.sensitive).length;
    const needsAI = matches.filter(m => m.match?.needsAI).length;

    return {
        total,
        matched,
        unmatched: total - matched,
        highConfidence,
        sensitive,
        needsAI,
        matchRate: total > 0 ? Math.round((matched / total) * 100) : 0
    };
}
