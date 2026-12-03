/** A change the task model refuses: a missing task or group, a bad time, a move into its own subtasks. */
export class TaskError extends Error {
    /**
     * @param message - what is wrong, in words the assistant and the user can act on
     */
    constructor(message: string) {
        super(message);
        this.name = "TaskError";
    }
}
