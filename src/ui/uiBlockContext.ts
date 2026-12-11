import { createContext } from "react";

/**
 * Sends a `choices` option's message to the chat as the user's next turn.
 * Provided by the chat panel while a send is possible; with no provider
 * (or `null`, e.g. mid-reply) the options show but are disabled.
 */
export const UiSendContext = createContext<((message: string) => void) | null>(
  null,
);
