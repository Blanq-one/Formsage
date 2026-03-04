/**
 * BaseTask - Abstract base class for all extension tasks
 * Every task plugin must extend this class and implement run()
 */

export class BaseTask {
    /**
     * @param {Object} config - Task configuration
     * @param {string} config.id - Unique task identifier
     * @param {string} config.name - Human-readable name
     * @param {string} config.description - One-line description
     * @param {string} config.version - Semver version string
     */
    constructor({ id, name, description, version }) {
        if (new.target === BaseTask) {
            throw new Error('BaseTask is abstract — extend it instead');
        }
        this._id = id;
        this._name = name;
        this._description = description;
        this._version = version;
        this._status = 'idle';
        this._lastResult = null;
    }

    get id() { return this._id; }
    get name() { return this._name; }
    get description() { return this._description; }
    get version() { return this._version; }

    /**
     * Called once when the task is registered (setup storage keys, etc.)
     * @returns {Promise<void>}
     */
    async initialize() { /* override in subclass */ }

    /**
     * Main execution entry point
     * @param {Object} context - { tab, profile, settings }
     * @returns {Promise<*>}
     */
    async run(context) {
        throw new Error(`${this._name}: run() must be implemented`);
    }

    /**
     * Error handler — logs by default, override for custom behavior
     * @param {Error} error
     */
    async onError(error) {
        console.error(`[${this._name}] Error:`, error);
        this._status = 'error';
    }

    /**
     * Teardown hook called when task is unregistered
     * @returns {Promise<void>}
     */
    async cleanup() { /* override in subclass */ }

    /** @returns {'idle'|'running'|'error'|'done'} */
    getStatus() { return this._status; }

    /** @returns {*} Result of the last run() call */
    getLastResult() { return this._lastResult; }
}
