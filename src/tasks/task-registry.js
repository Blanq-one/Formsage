/**
 * TaskRegistry - Singleton registry for managing task plugins
 * Register, look up, and run tasks by ID
 */

import { BaseTask } from './base-task.js';

class TaskRegistry {
    constructor() {
        /** @type {Map<string, BaseTask>} */
        this._tasks = new Map();
    }

    /**
     * Register a task instance
     * @param {BaseTask} task - Must be an instance of BaseTask
     * @throws {Error} If task is invalid or ID is already registered
     */
    async register(task) {
        if (!(task instanceof BaseTask)) {
            throw new Error('Task must extend BaseTask');
        }
        if (this._tasks.has(task.id)) {
            throw new Error(`Task "${task.id}" is already registered`);
        }

        await task.initialize();
        this._tasks.set(task.id, task);
        console.log(`[TaskRegistry] Registered: ${task.name} (${task.id} v${task.version})`);
    }

    /**
     * Get a task by ID
     * @param {string} taskId
     * @returns {BaseTask|undefined}
     */
    get(taskId) {
        return this._tasks.get(taskId);
    }

    /**
     * Get all registered tasks
     * @returns {BaseTask[]}
     */
    getAll() {
        return Array.from(this._tasks.values());
    }

    /**
     * Run a task by ID with error handling
     * @param {string} taskId
     * @param {Object} context - { tab, profile, settings }
     * @returns {Promise<*>} Task result
     */
    async runTask(taskId, context) {
        const task = this._tasks.get(taskId);
        if (!task) {
            throw new Error(`Task "${taskId}" not found`);
        }

        try {
            return await task.run(context);
        } catch (error) {
            await task.onError(error);
            throw error;
        }
    }

    /**
     * Unregister a task — calls cleanup() then removes it
     * @param {string} taskId
     */
    async unregister(taskId) {
        const task = this._tasks.get(taskId);
        if (!task) return;

        await task.cleanup();
        this._tasks.delete(taskId);
        console.log(`[TaskRegistry] Unregistered: ${task.name}`);
    }
}

/** Singleton instance */
export const taskRegistry = new TaskRegistry();
