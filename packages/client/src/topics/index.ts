// @ai-leash/client/topics: what a host tells of its topics (`createTopicStore`),
// what's kept of each (`THREADS`, `PROJECTS`, …), the hook that follows one
// (`useTopic`), and the threads a host only tells of when asked
// (`createThreadLoader`).

export type { ThreadLoader } from "./threadLoader";
export { createThreadLoader } from "./threadLoader";
export type { Told, TopicStore } from "./topicStore";
export { createTopicStore } from "./topicStore";
export type { KeptTopic } from "./topics";
export {
  AGENTS,
  BOARD,
  BOARDS,
  COMPOSER,
  PROJECTS,
  QUOTAS,
  SUB_AGENTS,
  THREADS,
} from "./topics";
export { useTopic } from "./useTopic";
