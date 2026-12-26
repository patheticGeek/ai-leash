import { createContext } from "react";

/** On where prompts and the message box are used with a finger (the phone):
 * bigger controls, no key hints. */
export const TouchPromptsContext = createContext(false);

/** Whether the prompt around has been up long enough to take an answer
 * (`PromptCard`'s arming). */
export const PromptArmedContext = createContext(true);
