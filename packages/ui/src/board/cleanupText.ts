// What's said of a thread that has something to clean up, there and on the
// phone.

export const CLEAN_UP_TITLE = "Clean up before it's done?";

export const LEFT_SOMETHING = "This thread left something to clean up.";

// `count`: of the agents that are asked.
export const cleanUpLabel = (count = 1) =>
  count === 1 ? "Have the agent clean up" : "Have the agents clean up";
