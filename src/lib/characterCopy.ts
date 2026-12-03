import { useCharacterId } from "./character";

export interface CharacterCopy {
  composer: string;
  workingFor: string;
  workedFor: string;
  worked: string;
  waiting: string;
}

const DEFAULT_COPY: CharacterCopy = {
  composer: "Ask the agent",
  workingFor: "Working for",
  workedFor: "Worked for",
  worked: "Worked",
  waiting: "Waiting",
};

const CHARACTER_COPY = new Map<string, CharacterCopy>(
  Object.entries({
    "hello-kitty": {
      composer: "Ask the agent together",
      workingFor: "Working together for",
      workedFor: "Worked together for",
      worked: "Worked together",
      waiting: "Waiting for our agent",
    },
    "my-melody": {
      composer: "Ask the agent something",
      workingFor: "Working gently for",
      workedFor: "Worked gently for",
      worked: "Worked gently",
      waiting: "Waiting for the agent, one moment",
    },
    kuromi: {
      composer: "Give the agent a challenge",
      workingFor: "Working with a spark for",
      workedFor: "Worked with a spark for",
      worked: "Worked with a spark",
      waiting: "Waiting for the agent to jump in",
    },
    cinnamoroll: {
      composer: "Tell the agent your idea",
      workingFor: "Working on your idea for",
      workedFor: "Worked on your idea for",
      worked: "Worked on your idea",
      waiting: "Waiting for the agent to reply",
    },
    pompompurin: {
      composer: "Share a task with the agent",
      workingFor: "Working steadily for",
      workedFor: "Worked steadily for",
      worked: "Worked steadily",
      waiting: "Waiting for the agent, get comfy",
    },
    pochacco: {
      composer: "Set the agent a task",
      workingFor: "Working on the task for",
      workedFor: "Worked on the task for",
      worked: "Worked on the task",
      waiting: "Waiting for the agent to get started",
    },
    keroppi: {
      composer: "Tell the agent what to explore",
      workingFor: "Working through the task for",
      workedFor: "Worked through the task for",
      worked: "Worked through the task",
      waiting: "Waiting for the agent to hop in",
    },
  }),
);

export function characterCopy(id: string): CharacterCopy {
  return CHARACTER_COPY.get(id) ?? DEFAULT_COPY;
}

export function useCharacterCopy(): CharacterCopy {
  return characterCopy(useCharacterId());
}
