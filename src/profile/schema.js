/**
 * Profile Schema - Zod Validation
 * Validates user profile data structure
 */

// Note: Using inline Zod-like validation to avoid build complexity
// This mimics Zod's API for Chrome extension compatibility

/**
 * Schema definitions for profile validation
 */
export const ProfileSchema = {
    personal: {
        first_name: { type: 'string', optional: true },
        last_name: { type: 'string', optional: true },
        preferred_name: { type: 'string', optional: true },
        pronouns: { type: 'string', optional: true }
    },
    contact: {
        email: { type: 'string', pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, optional: true },
        phone: { type: 'string', optional: true },
        linkedin: { type: 'string', optional: true },
        github: { type: 'string', optional: true },
        portfolio: { type: 'string', optional: true }
    },
    address: {
        street: { type: 'string', optional: true },
        city: { type: 'string', optional: true },
        state: { type: 'string', optional: true },
        zip: { type: 'string', optional: true },
        county: { type: 'string', optional: true },
        country: { type: 'string', optional: true }
    },
    education: {
        type: 'array',
        items: {
            institution: { type: 'string', optional: true },
            degree: { type: 'string', optional: true },
            field_of_study: { type: 'string', optional: true },
            graduation_date: { type: 'string', optional: true },
            gpa: { type: 'string', optional: true }
        }
    },
    work_experience: {
        type: 'array',
        items: {
            company: { type: 'string', optional: true },
            title: { type: 'string', optional: true },
            start_date: { type: 'string', optional: true },
            end_date: { type: 'string', optional: true },
            description: { type: 'string', optional: true }
        }
    },
    skills: {
        technical: { type: 'array', items: { type: 'string' } },
        languages: { type: 'array', items: { type: 'string' } },
        certifications: { type: 'array', items: { type: 'string' } }
    },
    work_authorization: {
        authorized: { type: 'string', optional: true },
        sponsorship_needed: { type: 'string', optional: true },
        earliest_start_date: { type: 'string', optional: true }
    },
    eeo: {
        gender: { type: 'string', optional: true, sensitive: true },
        ethnicity: { type: 'string', optional: true, sensitive: true },
        veteran_status: { type: 'string', optional: true, sensitive: true },
        disability_status: { type: 'string', optional: true, sensitive: true }
    },
    custom: { type: 'object', optional: true }
};

/**
 * Validate a value against a field schema
 * @param {any} value - Value to validate
 * @param {Object} fieldSchema - Field schema definition
 * @returns {{valid: boolean, error?: string}}
 */
function validateField(value, fieldSchema) {
    // Handle optional empty values
    if (value === '' || value === null || value === undefined) {
        if (fieldSchema.optional) {
            return { valid: true };
        }
        return { valid: false, error: 'Required field is empty' };
    }

    // Type checking
    if (fieldSchema.type === 'string' && typeof value !== 'string') {
        return { valid: false, error: `Expected string, got ${typeof value}` };
    }

    if (fieldSchema.type === 'array' && !Array.isArray(value)) {
        return { valid: false, error: `Expected array, got ${typeof value}` };
    }

    // Pattern matching for strings
    if (fieldSchema.pattern && typeof value === 'string' && value !== '') {
        if (!fieldSchema.pattern.test(value)) {
            return { valid: false, error: 'Invalid format' };
        }
    }

    return { valid: true };
}

/**
 * Validate entire profile object
 * @param {Object} profile - Profile data to validate
 * @returns {{valid: boolean, errors: Array<{path: string, error: string}>}}
 */
export function validateProfile(profile) {
    const errors = [];

    if (!profile || typeof profile !== 'object') {
        return { valid: false, errors: [{ path: 'root', error: 'Profile must be an object' }] };
    }

    // Validate each section
    for (const [sectionName, sectionSchema] of Object.entries(ProfileSchema)) {
        const sectionData = profile[sectionName];

        if (sectionSchema.type === 'array') {
            // Handle array sections like education, work_experience
            if (sectionData && Array.isArray(sectionData)) {
                sectionData.forEach((item, index) => {
                    if (sectionSchema.items) {
                        for (const [fieldName, fieldSchema] of Object.entries(sectionSchema.items)) {
                            const result = validateField(item[fieldName], fieldSchema);
                            if (!result.valid) {
                                errors.push({
                                    path: `${sectionName}[${index}].${fieldName}`,
                                    error: result.error
                                });
                            }
                        }
                    }
                });
            }
        } else if (sectionSchema.type === 'object') {
            // Custom fields - just check it's an object
            if (sectionData && typeof sectionData !== 'object') {
                errors.push({ path: sectionName, error: 'Must be an object' });
            }
        } else {
            // Regular section with fields
            if (sectionData && typeof sectionData === 'object') {
                for (const [fieldName, fieldSchema] of Object.entries(sectionSchema)) {
                    const result = validateField(sectionData[fieldName], fieldSchema);
                    if (!result.valid) {
                        errors.push({
                            path: `${sectionName}.${fieldName}`,
                            error: result.error
                        });
                    }
                }
            }
        }
    }

    return { valid: errors.length === 0, errors };
}

/**
 * Get list of sensitive fields for UI warnings
 * @returns {string[]} Array of sensitive field paths
 */
export function getSensitiveFields() {
    const sensitive = [];
    for (const [sectionName, sectionSchema] of Object.entries(ProfileSchema)) {
        if (typeof sectionSchema === 'object' && !sectionSchema.type) {
            for (const [fieldName, fieldSchema] of Object.entries(sectionSchema)) {
                if (fieldSchema.sensitive) {
                    sensitive.push(`${sectionName}.${fieldName}`);
                }
            }
        }
    }
    return sensitive;
}
