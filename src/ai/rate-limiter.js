/**
 * AI Rate Limiter
 * Prevents API abuse and ensures compliance with free tier limits
 */

/**
 * Rate limiter configuration
 */
const CONFIG = {
    // Minimum milliseconds between requests
    minInterval: 2000,

    // Maximum requests per minute
    maxPerMinute: 10,

    // Maximum requests per hour
    maxPerHour: 60,

    // Maximum requests per day
    maxPerDay: 200
};

/**
 * Rate limiter state
 */
let state = {
    lastRequest: 0,
    minuteRequests: [],
    hourRequests: [],
    dayRequests: []
};

/**
 * Clean old timestamps from array
 * @param {number[]} timestamps - Array of timestamps
 * @param {number} maxAge - Maximum age in milliseconds
 * @returns {number[]}
 */
function cleanTimestamps(timestamps, maxAge) {
    const now = Date.now();
    return timestamps.filter(ts => now - ts < maxAge);
}

/**
 * Check if a request is allowed
 * @returns {{allowed: boolean, reason?: string, waitMs?: number}}
 */
export function checkRateLimit() {
    const now = Date.now();

    // Clean old timestamps
    state.minuteRequests = cleanTimestamps(state.minuteRequests, 60000);
    state.hourRequests = cleanTimestamps(state.hourRequests, 3600000);
    state.dayRequests = cleanTimestamps(state.dayRequests, 86400000);

    // Check minimum interval
    const timeSinceLastRequest = now - state.lastRequest;
    if (timeSinceLastRequest < CONFIG.minInterval) {
        return {
            allowed: false,
            reason: 'Too many requests',
            waitMs: CONFIG.minInterval - timeSinceLastRequest
        };
    }

    // Check per-minute limit
    if (state.minuteRequests.length >= CONFIG.maxPerMinute) {
        const oldestInMinute = Math.min(...state.minuteRequests);
        const waitMs = 60000 - (now - oldestInMinute);
        return {
            allowed: false,
            reason: 'Per-minute limit reached',
            waitMs
        };
    }

    // Check per-hour limit
    if (state.hourRequests.length >= CONFIG.maxPerHour) {
        const oldestInHour = Math.min(...state.hourRequests);
        const waitMs = 3600000 - (now - oldestInHour);
        return {
            allowed: false,
            reason: 'Per-hour limit reached',
            waitMs
        };
    }

    // Check per-day limit
    if (state.dayRequests.length >= CONFIG.maxPerDay) {
        return {
            allowed: false,
            reason: 'Daily limit reached. Try again tomorrow.',
            waitMs: 86400000
        };
    }

    return { allowed: true };
}

/**
 * Record a request
 */
export function recordRequest() {
    const now = Date.now();
    state.lastRequest = now;
    state.minuteRequests.push(now);
    state.hourRequests.push(now);
    state.dayRequests.push(now);
}

/**
 * Get current usage statistics
 * @returns {Object}
 */
export function getUsageStats() {
    // Clean timestamps first
    const now = Date.now();
    state.minuteRequests = cleanTimestamps(state.minuteRequests, 60000);
    state.hourRequests = cleanTimestamps(state.hourRequests, 3600000);
    state.dayRequests = cleanTimestamps(state.dayRequests, 86400000);

    return {
        minute: {
            used: state.minuteRequests.length,
            limit: CONFIG.maxPerMinute,
            remaining: CONFIG.maxPerMinute - state.minuteRequests.length
        },
        hour: {
            used: state.hourRequests.length,
            limit: CONFIG.maxPerHour,
            remaining: CONFIG.maxPerHour - state.hourRequests.length
        },
        day: {
            used: state.dayRequests.length,
            limit: CONFIG.maxPerDay,
            remaining: CONFIG.maxPerDay - state.dayRequests.length
        }
    };
}

/**
 * Reset rate limiter state (for testing)
 */
export function resetState() {
    state = {
        lastRequest: 0,
        minuteRequests: [],
        hourRequests: [],
        dayRequests: []
    };
}

/**
 * Format wait time for display
 * @param {number} ms - Milliseconds to wait
 * @returns {string}
 */
export function formatWaitTime(ms) {
    if (ms < 1000) return 'less than a second';
    if (ms < 60000) return `${Math.ceil(ms / 1000)} seconds`;
    if (ms < 3600000) return `${Math.ceil(ms / 60000)} minutes`;
    if (ms < 86400000) return `${Math.ceil(ms / 3600000)} hours`;
    return 'tomorrow';
}
