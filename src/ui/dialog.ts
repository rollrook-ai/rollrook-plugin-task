import { Dom } from "./dom.js";

/** What a confirmation asks. */
export type ConfirmRequest = {
    title: string;
    message: string;
    confirm_label: string;
    is_destructive: boolean;
};

/** What a name prompt asks. */
export type PromptRequest = {
    title: string;
    value: string;
    confirm_label: string;
};

/** A sheet that asks the user to confirm or to name something, over a dimmed page. */
export class Dialog {
    static readonly CLOSE_MS = 160;

    /**
     * @param request - the question and the button's label
     * @returns whether the user confirmed
     */
    static confirm(request: ConfirmRequest): Promise<boolean> {
        return new Promise<boolean>((resolve) => {
            const backdrop = Dom.element("div", "dialog-backdrop");
            const card = Dom.element("div", "dialog");
            card.setAttribute("role", "alertdialog");
            card.setAttribute("aria-modal", "true");
            const title = Dom.element("h2", "dialog-title", request.title);
            const message = Dom.element("p", "dialog-message", request.message);
            const buttons = Dom.element("div", "dialog-buttons");
            const cancel = Dom.element("button", "", "Cancel");
            cancel.type = "button";
            const confirm = Dom.element("button", request.is_destructive ? "rr-primary is-destructive" : "rr-primary", request.confirm_label);
            confirm.type = "button";
            buttons.append(cancel, confirm);
            card.append(title, message, buttons);
            backdrop.append(card);
            document.body.append(backdrop);
            const finish = (is_confirmed: boolean): void => {
                document.removeEventListener("keydown", on_key, true);
                backdrop.classList.remove("is-open");
                backdrop.style.pointerEvents = "none";
                setTimeout(() => backdrop.remove(), Dom.is_reduced_motion() ? 0 : Dialog.CLOSE_MS);
                resolve(is_confirmed);
            };
            const on_key = (event: KeyboardEvent): void => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(false);
                }
            };
            cancel.addEventListener("click", () => finish(false));
            confirm.addEventListener("click", () => finish(true));
            backdrop.addEventListener("pointerdown", (event: PointerEvent) => {
                if (event.target === backdrop) {
                    finish(false);
                }
            });
            document.addEventListener("keydown", on_key, true);
            requestAnimationFrame(() => backdrop.classList.add("is-open"));
            confirm.focus({ preventScroll: true });
        });
    }

    /**
     * @param request - the question, the starting text and the button's label
     * @returns the text, or undefined when the user cancelled or left it empty
     */
    static prompt(request: PromptRequest): Promise<string | undefined> {
        return new Promise<string | undefined>((resolve) => {
            const backdrop = Dom.element("div", "dialog-backdrop");
            const card = Dom.element("form", "dialog");
            card.setAttribute("role", "dialog");
            card.setAttribute("aria-modal", "true");
            const title = Dom.element("h2", "dialog-title", request.title);
            const input = Dom.element("input", "dialog-input");
            input.type = "text";
            input.value = request.value;
            input.setAttribute("aria-label", request.title);
            const buttons = Dom.element("div", "dialog-buttons");
            const cancel = Dom.element("button", "", "Cancel");
            cancel.type = "button";
            const confirm = Dom.element("button", "rr-primary", request.confirm_label);
            confirm.type = "submit";
            buttons.append(cancel, confirm);
            card.append(title, input, buttons);
            backdrop.append(card);
            document.body.append(backdrop);
            const finish = (text: string | undefined): void => {
                document.removeEventListener("keydown", on_key, true);
                backdrop.classList.remove("is-open");
                backdrop.style.pointerEvents = "none";
                setTimeout(() => backdrop.remove(), Dom.is_reduced_motion() ? 0 : Dialog.CLOSE_MS);
                resolve(text === undefined || text.trim() === "" ? undefined : text.trim());
            };
            const on_key = (event: KeyboardEvent): void => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(undefined);
                }
            };
            input.addEventListener("input", () => {
                confirm.disabled = input.value.trim() === "";
            });
            cancel.addEventListener("click", () => finish(undefined));
            card.addEventListener("submit", (event: SubmitEvent) => {
                event.preventDefault();
                finish(input.value);
            });
            backdrop.addEventListener("pointerdown", (event: PointerEvent) => {
                if (event.target === backdrop) {
                    finish(undefined);
                }
            });
            document.addEventListener("keydown", on_key, true);
            requestAnimationFrame(() => backdrop.classList.add("is-open"));
            input.focus();
            input.select();
        });
    }
}
