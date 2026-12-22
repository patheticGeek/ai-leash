import BoardView from "./BoardView";

// A project's board, as its board thread's primary tab (titled Board in the
// strip — `TabStrip`). It can sit in the centre or the side panel; its own
// toolbar (`BoardView`) fits its controls to whichever width it gets.
export default function BoardTab({ projectRoot }: { projectRoot: string }) {
  return <BoardView projectRoot={projectRoot} />;
}
