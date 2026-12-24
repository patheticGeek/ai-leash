// The sample project's files before any scene edits them, by their path in
// the checkout. The Diff tab is these against what the scene's edits make of
// them (`diff.ts`), so an edit's `old_string` has to be in here (the
// scenarios' test checks).

export const FILES: Readonly<Record<string, string>> = {
  "package.json": `{
  "name": "studio",
  "version": "1.2.4",
  "private": true,
  "type": "module"
}
`,
  "src/components/Welcome.tsx": `interface WelcomeProps {
  onSetup: () => void;
  onTour: () => void;
}

export function Welcome({ onSetup, onTour }: WelcomeProps) {
  return (
    <main className="welcome">
      <h2>Welcome to Studio!</h2>
      <button onClick={onSetup}>Set up</button>
      <button onClick={onTour}>Take a tour</button>
    </main>
  );
}
`,
  "src/styles/welcome.css": `.welcome button {
  margin: 4px;
}
`,
  "src/styles/onboarding.css": `.step-hint {
  color: #8a8f98;
  font-size: 0.875rem;
}
`,
  "src/editor/Editor.tsx": `export function Editor({ doc }: EditorProps) {
  const [text, setText] = useState(doc.text);

  return <Canvas value={text} onChange={setText} />;
}
`,
  "src/search/suggest.ts": `import type { Project } from "../projects";

export function suggest(projects: Project[], query: string) {
  return projects.filter((p) => p.name.includes(query));
}
`,
  "src/projects/sort.ts": `import type { Project } from "../projects";

export function sortProjects(projects: Project[]) {
  return projects.toSorted((a, b) => a.name.localeCompare(b.name));
}
`,
  "src/projects/Projects.tsx": `export function Projects({ projects }: ProjectsProps) {
  const create = useCreateProject();

  return <ProjectGrid projects={projects} />;
}
`,
};
