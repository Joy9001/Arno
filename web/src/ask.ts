export const ASK_EVENT = "arno:ask";
export const ATTACH_EVENT = "arno:attach";

/** Ask the global assistant from anywhere, without prop-drilling through every page. */
export function askAgent(text: string, options: { send?: boolean } = {}): void {
  window.dispatchEvent(
    new CustomEvent<AskDetail>(ASK_EVENT, { detail: { text, send: Boolean(options.send) } }),
  );
}

export type AskDetail = { text: string; send: boolean };

export type AttachDetail = { files: File[]; send: boolean };

/** Open the assistant with these files in the composer, optionally sending at once. */
export function attachAgent(files: File[], options: { send?: boolean } = {}): void {
  window.dispatchEvent(
    new CustomEvent<AttachDetail>(ATTACH_EVENT, {
      detail: { files, send: Boolean(options.send) },
    }),
  );
}
