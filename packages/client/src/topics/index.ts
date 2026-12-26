// @ai-leash/client/topics: what a host tells of its topics (`createTopicStore`),
// what's kept of each (`THREADS`, `PROJECTS`, …), and the hook that follows one
// (`useTopic`).

export type { Told, TopicStore } from "./topicStore";
export { createTopicStore } from "./topicStore";
export type { KeptTopic } from "./topics";
export {
  AGENTS,
  COMPOSER,
  PROJECTS,
  SUB_AGENTS,
  THREADS,
} from "./topics";
export { useTopic } from "./useTopic";
