import { createContext } from "react";

/** On where prompts are answered with a finger (the phone's takeover): bigger
 * controls, no key hints. */
export const TouchPromptsContext = createContext(false);

/** Whether the prompt around has been up long enough to take an answer
 * (`PromptCard`'s arming). */
export const PromptArmedContext = createContext(true);
