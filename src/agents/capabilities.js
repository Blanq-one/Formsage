/**
 * Agent Capabilities - Tier Enforcement
 * Defines and enforces autonomy boundaries for constrained agents
 */

/**
 * Capability tier definitions
 * Tier 0: Observe & analyze (autonomous)
 * Tier 1: Suggest & rank (autonomous)
 * Tier 2: Modify DOM (user-triggered only)
 * Tier 3: Submit/navigate (DISALLOWED)
 */
export const CapabilityTiers = {
    OBSERVE: 0,
    SUGGEST: 1,
    EXECUTE: 2,
    SUBMIT: 3  // Always disallowed
};

/**
 * Action definitions with their required capability tier
 */
const ActionCapabilities = {
    // Tier 0 - Autonomous observation
    'scan_dom': CapabilityTiers.OBSERVE,
    'identify_fields': CapabilityTiers.OBSERVE,
    'extract_labels': CapabilityTiers.OBSERVE,
    'detect_sections': CapabilityTiers.OBSERVE,
    'compute_confidence': CapabilityTiers.OBSERVE,

    // Tier 1 - Autonomous suggestions
    'match_profile': CapabilityTiers.SUGGEST,
    'rank_suggestions': CapabilityTiers.SUGGEST,
    'flag_ambiguity': CapabilityTiers.SUGGEST,
    'recommend_ai': CapabilityTiers.SUGGEST,

    // Tier 2 - User-gated only
    'fill_field': CapabilityTiers.EXECUTE,
    'highlight_field': CapabilityTiers.EXECUTE,
    'clear_field': CapabilityTiers.EXECUTE,
    'revert_field': CapabilityTiers.EXECUTE,

    // Tier 3 - NEVER allowed
    'submit_form': CapabilityTiers.SUBMIT,
    'click_button': CapabilityTiers.SUBMIT,
    'navigate_page': CapabilityTiers.SUBMIT
};

/**
 * Current execution context
 */
let currentContext = {
    userTriggered: false,
    maxAllowedTier: CapabilityTiers.SUGGEST
};

/**
 * Set execution context (called when user triggers an action)
 * @param {Object} context - Context object
 */
export function setExecutionContext(context) {
    currentContext = {
        userTriggered: !!context.userTriggered,
        maxAllowedTier: context.userTriggered ? CapabilityTiers.EXECUTE : CapabilityTiers.SUGGEST
    };
}

/**
 * Reset to autonomous-only context
 */
export function resetToAutonomous() {
    currentContext = {
        userTriggered: false,
        maxAllowedTier: CapabilityTiers.SUGGEST
    };
}

/**
 * Check if an action is allowed in current context
 * @param {string} action - Action name
 * @returns {{allowed: boolean, reason?: string}}
 */
export function checkActionAllowed(action) {
    const requiredTier = ActionCapabilities[action];

    if (requiredTier === undefined) {
        return { allowed: false, reason: `Unknown action: ${action}` };
    }

    // Tier 3 actions are NEVER allowed
    if (requiredTier === CapabilityTiers.SUBMIT) {
        return {
            allowed: false,
            reason: 'Form submission and navigation are explicitly disallowed for security'
        };
    }

    // Check if action tier exceeds current context
    if (requiredTier > currentContext.maxAllowedTier) {
        if (!currentContext.userTriggered) {
            return {
                allowed: false,
                reason: `Action '${action}' requires explicit user confirmation`
            };
        }
        return {
            allowed: false,
            reason: `Action '${action}' exceeds current privilege level`
        };
    }

    return { allowed: true };
}

/**
 * Guard wrapper for executing actions with capability checks
 * @param {string} action - Action name
 * @param {Function} executor - Function to execute if allowed
 * @returns {any} Result of executor or throws error
 */
export async function executeWithGuard(action, executor) {
    const check = checkActionAllowed(action);

    if (!check.allowed) {
        console.warn(`[FormSage] Action blocked: ${action} - ${check.reason}`);
        throw new Error(check.reason);
    }

    console.log(`[FormSage] Executing action: ${action} (Tier ${ActionCapabilities[action]})`);
    return await executor();
}

/**
 * Get human-readable capability tier name
 * @param {number} tier - Tier number
 * @returns {string}
 */
export function getTierName(tier) {
    const names = {
        [CapabilityTiers.OBSERVE]: 'Observe (Autonomous)',
        [CapabilityTiers.SUGGEST]: 'Suggest (Autonomous)',
        [CapabilityTiers.EXECUTE]: 'Execute (User-Gated)',
        [CapabilityTiers.SUBMIT]: 'Submit (Disallowed)'
    };
    return names[tier] || 'Unknown';
}

/**
 * Chrome Web Store Policy Compliance Documentation
 * 
 * This agent system complies with Chrome Web Store policies by:
 * 
 * 1. TRANSPARENCY: All agent capabilities are clearly defined and bounded
 * 2. USER CONTROL: Tier 2+ actions require explicit user confirmation
 * 3. NO HIDDEN BEHAVIOR: Agents cannot perform background automation
 * 4. NO FORM SUBMISSION: Auto-submit is explicitly blocked (Tier 3)
 * 5. LEAST PRIVILEGE: Agents operate at minimum required tier
 * 6. FAIL-SAFE: Unknown actions are blocked by default
 * 
 * Security Model:
 * - Tier 0-1: Safe for autonomous execution (read-only + suggestions)
 * - Tier 2: Requires user click/confirmation
 * - Tier 3: Permanently disabled for security
 */
